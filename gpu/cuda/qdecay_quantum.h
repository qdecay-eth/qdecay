// QDECAY fixed-point quantum-interference evaluator — shared core.
//
// This header is the single source of truth for the native GPU miner and
// the host (g++) reference/test binary: the exact same code compiles for
// CUDA device, CUDA host, and plain C++. It mirrors src/quantum.js
// bit-for-bit:
//
//   * amplitudes are Int32 scaled by 2^24, DIM = 16384 (14 qubits)
//   * seed = SHA-256("qdecay:q2|chainId|tick|amt|miner|anchor|anchorHash|
//     txNonce|subIndex|qnonce"), sfc32 PRNG from the first 128 bits
//   * gate coefficients from integer CORDIC (embedded constants, Q30)
//   * circuit: Ry layer -> CZ ring (q->q+1) -> fused Ry*Rz layer ->
//     CZ ring (q->q+2) -> Ry layer
//   * gate updates trunc((a*x + b*y) / 2^24), truncation toward zero;
//     the fused RyRz matrix entries are Math.round(product / 2^24)
//     (ties toward +infinity) and its two truncating terms are kept
//     separate exactly as in the JS evaluator
//   * score = peak detector probability in ppm, exact integer math
//
// JS semantics reproduced deliberately:
//   * products reach ~2^49 — computed in int64 here (exact in JS doubles)
//   * Math.round(v / 64) and Math.round(p / 2^24): ties toward +infinity
//   * arithmetic right shifts on negative CORDIC values
//   * uint32 wraparound in SHA-256 and sfc32
//   * Int32Array wraparound on amplitude stores (values stay far inside
//     int32 range by construction, so the cast is exact)
//
// Parallel model: one candidate evaluation is cooperative. `tid` /
// `nthreads` stride the amplitude pairs; on device a thread block owns
// one candidate and QD_SYNC() is __syncthreads(). On host tid=0,
// nthreads=1 runs the identical loops sequentially. The 128 KiB state
// (16384 complex Int32) lives in caller-provided scratch — global memory
// on device (bounded batch, sized to stay L2-resident), heap on host.

#pragma once

#include <cstdint>
#include <cstddef>

#if defined(__CUDACC__)
#define QD_HD __host__ __device__
#define QD_SYNC() __syncthreads()
#else
#define QD_HD
#define QD_SYNC() ((void)0)
#endif

namespace qdecay {

constexpr int QUBITS = 14;
constexpr int DIM = 1 << QUBITS;          // 16384 amplitudes
constexpr int32_t AMP_SCALE = 1 << 24;    // fixed-point amplitude scale
constexpr int MAX_PREFIX_LEN = 384;       // preimage prefix bound (bytes)

// ---------------------------------------------------------------- SHA-256
// Standard FIPS 180-4 SHA-256 over a byte string. Original implementation
// for this project; verified against the JS consensus vectors.

QD_HD inline uint32_t rotr32(uint32_t x, int n) {
  return (x >> n) | (x << (32 - n));
}

QD_HD inline void sha256(const uint8_t* msg, size_t len, uint8_t out[32]) {
  static const uint32_t K[64] = {
      0x428a2f98u,0x71374491u,0xb5c0fbcfu,0xe9b5dba5u,0x3956c25bu,0x59f111f1u,0x923f82a4u,0xab1c5ed5u,
      0xd807aa98u,0x12835b01u,0x243185beu,0x550c7dc3u,0x72be5d74u,0x80deb1feu,0x9bdc06a7u,0xc19bf174u,
      0xe49b69c1u,0xefbe4786u,0x0fc19dc6u,0x240ca1ccu,0x2de92c6fu,0x4a7484aau,0x5cb0a9dcu,0x76f988dau,
      0x983e5152u,0xa831c66du,0xb00327c8u,0xbf597fc7u,0xc6e00bf3u,0xd5a79147u,0x06ca6351u,0x14292967u,
      0x27b70a85u,0x2e1b2138u,0x4d2c6dfcu,0x53380d13u,0x650a7354u,0x766a0abbu,0x81c2c92eu,0x92722c85u,
      0xa2bfe8a1u,0xa81a664bu,0xc24b8b70u,0xc76c51a3u,0xd192e819u,0xd6990624u,0xf40e3585u,0x106aa070u,
      0x19a4c116u,0x1e376c08u,0x2748774cu,0x34b0bcb5u,0x391c0cb3u,0x4ed8aa4au,0x5b9cca4fu,0x682e6ff3u,
      0x748f82eeu,0x78a5636fu,0x84c87814u,0x8cc70208u,0x90befffau,0xa4506cebu,0xbef9a3f7u,0xc67178f2u};
  uint32_t h[8] = {0x6a09e667u,0xbb67ae85u,0x3c6ef372u,0xa54ff53au,
                   0x510e527fu,0x9b05688cu,0x1f83d9abu,0x5be0cd19u};
  const uint64_t bitLen = (uint64_t)len * 8u;
  const size_t paddedLen = ((len + 9 + 63) / 64) * 64;
  for (size_t off = 0; off < paddedLen; off += 64) {
    uint32_t w[64];
    for (int i = 0; i < 16; i++) {
      uint32_t v = 0;
      for (int j = 0; j < 4; j++) {
        const size_t idx = off + (size_t)i * 4 + (size_t)j;
        uint8_t byte;
        if (idx < len) byte = msg[idx];
        else if (idx == len) byte = 0x80;
        else if (idx >= paddedLen - 8) {
          const int shift = (int)(paddedLen - 1 - idx) * 8;
          byte = (uint8_t)(bitLen >> shift);
        } else byte = 0;
        v = (v << 8) | byte;
      }
      w[i] = v;
    }
    for (int i = 16; i < 64; i++) {
      const uint32_t s0 = rotr32(w[i-15], 7) ^ rotr32(w[i-15], 18) ^ (w[i-15] >> 3);
      const uint32_t s1 = rotr32(w[i-2], 17) ^ rotr32(w[i-2], 19) ^ (w[i-2] >> 10);
      w[i] = w[i-16] + s0 + w[i-7] + s1;
    }
    uint32_t a=h[0],b=h[1],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],hh=h[7];
    for (int i = 0; i < 64; i++) {
      const uint32_t S1 = rotr32(e,6) ^ rotr32(e,11) ^ rotr32(e,25);
      const uint32_t ch = (e & f) ^ (~e & g);
      const uint32_t t1 = hh + S1 + ch + K[i] + w[i];
      const uint32_t S0 = rotr32(a,2) ^ rotr32(a,13) ^ rotr32(a,22);
      const uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
      const uint32_t t2 = S0 + maj;
      hh=g; g=f; f=e; e=d+t1; d=c; c=b; b=a; a=t1+t2;
    }
    h[0]+=a; h[1]+=b; h[2]+=c; h[3]+=d; h[4]+=e; h[5]+=f; h[6]+=g; h[7]+=hh;
  }
  for (int i = 0; i < 8; i++) {
    out[i*4+0] = (uint8_t)(h[i] >> 24);
    out[i*4+1] = (uint8_t)(h[i] >> 16);
    out[i*4+2] = (uint8_t)(h[i] >> 8);
    out[i*4+3] = (uint8_t)(h[i]);
  }
}

QD_HD inline uint32_t readU32LE(const uint8_t* p) {
  return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) |
         ((uint32_t)p[3] << 24);
}

// ------------------------------------------------------------------- sfc32
struct Sfc32 {
  uint32_t a, b, c, d;
  QD_HD uint32_t next() {
    const uint32_t t = a + b + d;
    d = d + 1;
    a = b ^ (b >> 9);
    b = c + (c << 3);
    c = (c << 21) | (c >> 11);
    c = c + t;
    return t;
  }
};

// ------------------------------------------------------------- CORDIC trig
constexpr int32_t HALF_PI_Q30 = 1686629713;  // pi (Q30) = 3373259426
constexpr int32_t CORDIC_K_Q30 = 652032874;
constexpr int32_t CORDIC_ATAN_Q30[25] = {
    843314857, 497837829, 263043837, 133525159, 67021687, 33543516, 16775851,
    8388437, 4194283, 2097149, 1048576, 524288, 262144, 131072, 65536, 32768,
    16384, 8192, 4096, 2048, 1024, 512, 256, 128, 64};

// JS Math.round(v / 64): ties toward +infinity.
QD_HD inline int32_t roundDiv64(int32_t v) {
  if (v >= 0) return (v + 32) / 64;
  return -((-v + 31) / 64);
}

// JS Math.round(p / 2^24) for exact integer p: floor((p + 2^23) / 2^24),
// arithmetic shift is floor division by a power of two.
QD_HD inline int32_t roundDivPow24(int64_t p) {
  return (int32_t)((p + (1 << 23)) >> 24);
}

// cos/sin of angleQ30 in [0, pi/2], scaled by AMP_SCALE.
QD_HD inline void cosSinQ24(int32_t angleQ30, int32_t* outC, int32_t* outS) {
  int32_t x = CORDIC_K_Q30;
  int32_t y = 0;
  int32_t z = angleQ30;
  for (int i = 0; i < 25; i++) {
    const int32_t xs = x >> i;  // arithmetic shift, as JS >>
    const int32_t ys = y >> i;
    if (z >= 0) {
      x -= ys; y += xs; z -= CORDIC_ATAN_Q30[i];
    } else {
      x += ys; y -= xs; z += CORDIC_ATAN_Q30[i];
    }
  }
  *outC = roundDiv64(x);
  *outS = roundDiv64(y);
}

// Ry(theta), theta uniform in [0, pi]: [cos(theta/2), sin(theta/2)] * 2^24.
QD_HD inline void ryCoeffs(uint32_t rand32, int32_t* c, int32_t* s) {
  const uint32_t halfQ30 =
      (uint32_t)(((uint64_t)rand32 * (uint64_t)HALF_PI_Q30) >> 32);
  cosSinQ24((int32_t)halfQ30, c, s);
}

// Rz(phi), phi uniform in [0, 2pi]: [cos(phi/2), sin(phi/2)] * 2^24.
QD_HD inline void rzCoeffs(uint32_t rand32, int32_t* c, int32_t* s) {
  const uint64_t halfQ30 = ((uint64_t)rand32 * 3373259426ull) >> 32;
  if (halfQ30 <= (uint64_t)HALF_PI_Q30) {
    cosSinQ24((int32_t)halfQ30, c, s);
  } else {
    int32_t cc, ss;
    cosSinQ24((int32_t)(3373259426ull - halfQ30), &cc, &ss);
    *c = -cc;
    *s = ss;
  }
}

// -------------------------------------------------------------- gate coeffs
struct Coeffs {
  int32_t ry0[QUBITS][2];   // first Ry layer: [c, s]
  int32_t ryrz[QUBITS][8];  // fused Ry*Rz matrix: u00r,u00i,u01r,u01i,
                            //                      u10r,u10i,u11r,u11i
  int32_t ry2[QUBITS][2];   // final Ry layer
};

// Build the full preimage (prefix + decimal qnonce), hash it, and derive
// every gate coefficient. `prefix` is the canonical preimage up to and
// including the final '|' before the qnonce:
//   qdecay:q2|chainId|tick|amt|miner|anchor|anchorHash|txNonce|subIndex|
QD_HD inline void computeCoeffs(const char* prefix, int prefixLen,
                                uint64_t qnonce, Coeffs* out) {
  uint8_t buf[MAX_PREFIX_LEN + 24];
  int len = 0;
  for (int i = 0; i < prefixLen; i++) buf[len++] = (uint8_t)prefix[i];
  char digits[24];
  int nd = 0;
  uint64_t v = qnonce;
  if (v == 0) digits[nd++] = '0';
  while (v > 0) {
    digits[nd++] = (char)('0' + (v % 10));
    v /= 10;
  }
  for (int i = nd - 1; i >= 0; i--) buf[len++] = (uint8_t)digits[i];

  uint8_t digest[32];
  sha256(buf, (size_t)len, digest);
  Sfc32 rng{readU32LE(digest), readU32LE(digest + 4), readU32LE(digest + 8),
            readU32LE(digest + 12)};
  for (int i = 0; i < 12; i++) rng.next();  // warm up

  for (int q = 0; q < QUBITS; q++) {
    ryCoeffs(rng.next(), &out->ry0[q][0], &out->ry0[q][1]);
  }
  for (int q = 0; q < QUBITS; q++) {
    int32_t c, s, cp, sp;
    ryCoeffs(rng.next(), &c, &s);
    rzCoeffs(rng.next(), &cp, &sp);
    int32_t* u = out->ryrz[q];
    u[0] = roundDivPow24((int64_t)c * cp);    // u00r
    u[1] = -roundDivPow24((int64_t)c * sp);   // u00i
    u[2] = -roundDivPow24((int64_t)s * cp);   // u01r
    u[3] = -roundDivPow24((int64_t)s * sp);   // u01i
    u[4] = roundDivPow24((int64_t)s * cp);    // u10r
    u[5] = -roundDivPow24((int64_t)s * sp);   // u10i
    u[6] = roundDivPow24((int64_t)c * cp);    // u11r
    u[7] = roundDivPow24((int64_t)c * sp);    // u11i
  }
  for (int q = 0; q < QUBITS; q++) {
    ryCoeffs(rng.next(), &out->ry2[q][0], &out->ry2[q][1]);
  }
}

// ------------------------------------------------------------ gate updates
// trunc((x*a + y*b) / 2^24), truncation toward zero (C++ integer division).
QD_HD inline int32_t macTrunc(int32_t x, int32_t a, int32_t y, int32_t b) {
  return (int32_t)(((int64_t)x * a + (int64_t)y * b) / AMP_SCALE);
}

QD_HD inline void applyRy(int32_t* re, int32_t* im, int q, int32_t c,
                          int32_t s, int tid, int nthreads) {
  const int bit = 1 << q;
  const int mask = bit - 1;
  for (int p = tid; p < DIM / 2; p += nthreads) {
    const int i = ((p >> q) << (q + 1)) | (p & mask);
    const int j = i | bit;
    const int32_t ar = re[i], ai = im[i], br = re[j], bi = im[j];
    re[i] = macTrunc(c, ar, -s, br);
    im[i] = macTrunc(c, ai, -s, bi);
    re[j] = macTrunc(s, ar, c, br);
    im[j] = macTrunc(s, ai, c, bi);
  }
}

QD_HD inline void applyRyRz(int32_t* re, int32_t* im, int q, const int32_t* u,
                            int tid, int nthreads) {
  const int bit = 1 << q;
  const int mask = bit - 1;
  for (int p = tid; p < DIM / 2; p += nthreads) {
    const int i = ((p >> q) << (q + 1)) | (p & mask);
    const int j = i | bit;
    const int32_t ar = re[i], ai = im[i], br = re[j], bi = im[j];
    // Two separate truncating terms, exactly as the JS evaluator.
    re[i] = macTrunc(u[0], ar, u[2], br) - macTrunc(u[1], ai, u[3], bi);
    im[i] = macTrunc(u[0], ai, u[2], bi) + macTrunc(u[1], ar, u[3], br);
    re[j] = macTrunc(u[4], ar, u[6], br) - macTrunc(u[5], ai, u[7], bi);
    im[j] = macTrunc(u[4], ai, u[6], bi) + macTrunc(u[5], ar, u[7], br);
  }
}

// CZ ring sign: -1 when the edge-parity of basis index i is odd.
// offset 0 = edges q->q+1, offset 1 = edges q->q+2 (mod 14).
QD_HD inline void applyRing(int32_t* re, int32_t* im, int offset, int tid,
                            int nthreads) {
  for (int i = tid; i < DIM; i += nthreads) {
    int parity = 0;
    for (int q = 0; q < QUBITS; q++) {
      parity ^= ((i >> q) & 1) & ((i >> ((q + 1 + offset) % QUBITS)) & 1);
    }
    if (parity) {
      re[i] = -re[i];
      im[i] = -im[i];
    }
  }
}

// Run the full circuit into caller scratch (re/im, DIM int32 each).
QD_HD inline void simulate(int32_t* re, int32_t* im, const Coeffs& cf,
                           int tid, int nthreads) {
  for (int i = tid; i < DIM; i += nthreads) {
    re[i] = (i == 0) ? AMP_SCALE : 0;
    im[i] = 0;
  }
  QD_SYNC();
  for (int q = 0; q < QUBITS; q++) {
    applyRy(re, im, q, cf.ry0[q][0], cf.ry0[q][1], tid, nthreads);
    QD_SYNC();
  }
  applyRing(re, im, 0, tid, nthreads);
  QD_SYNC();
  for (int q = 0; q < QUBITS; q++) {
    applyRyRz(re, im, q, cf.ryrz[q], tid, nthreads);
    QD_SYNC();
  }
  applyRing(re, im, 1, tid, nthreads);
  QD_SYNC();
  for (int q = 0; q < QUBITS; q++) {
    applyRy(re, im, q, cf.ry2[q][0], cf.ry2[q][1], tid, nthreads);
    QD_SYNC();
  }
}

// Local peak of re^2+im^2 over this thread's stride (exact, < 2^53).
// Device callers reduce across the block; host uses tid=0, nthreads=1.
QD_HD inline uint64_t peakIntLocal(const int32_t* re, const int32_t* im,
                                   int tid, int nthreads) {
  uint64_t peak = 0;
  for (int i = tid; i < DIM; i += nthreads) {
    const uint64_t p = (uint64_t)((int64_t)re[i] * re[i]) +
                       (uint64_t)((int64_t)im[i] * im[i]);
    if (p > peak) peak = p;
  }
  return peak;
}

// ------------------------------------------------------------ host helpers
// Exact peak ppm from peakInt: floor(peakInt * 1e6 / 2^48).
inline uint32_t peakPpmFromPeakInt(uint64_t peakInt) {
  return (uint32_t)(((unsigned __int128)peakInt * 1000000u) >> 48);
}

// Smallest peakInt whose ppm reaches `ppm`: ceil(ppm * 2^48 / 1e6).
// Device search compares peakInt against this, avoiding 128-bit math
// in the kernel while staying exact.
inline uint64_t thresholdPeakInt(uint32_t ppm) {
  const unsigned __int128 num = (unsigned __int128)ppm << 48;
  return (uint64_t)((num + 999999u) / 1000000u);
}

// Host single-candidate evaluation (reference path / re-verification).
// `scratch` must hold 2*DIM int32 (re then im).
inline uint32_t evaluatePeakPpm(const char* prefix, int prefixLen,
                                uint64_t qnonce, int32_t* scratch) {
  Coeffs cf;
  computeCoeffs(prefix, prefixLen, qnonce, &cf);
  int32_t* re = scratch;
  int32_t* im = scratch + DIM;
  simulate(re, im, cf, 0, 1);
  return peakPpmFromPeakInt(peakIntLocal(re, im, 0, 1));
}

}  // namespace qdecay
