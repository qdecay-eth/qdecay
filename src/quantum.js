// Quantum-interference-style proof of work (original construction).
//
// IMPORTANT: this is a CLASSICAL simulation of quantum interference math on a
// CPU. No quantum hardware is involved and there is no quantum speedup or
// quantum security. The "proof" is that the miner searched nonces until a
// simulated 14-qubit circuit produced a sufficiently concentrated detector
// distribution; anyone can verify by re-running the same simulation.
//
// DETERMINISM (audit QD-05): the evaluator is pure integer fixed-point.
// Amplitudes are Int32 scaled by 2^24; gate coefficients come from an
// integer CORDIC rotation with embedded constants; every rounding rule is
// defined below. No Math.sin/cos or other libm functions are used, so every
// conforming implementation (any Node version / OS / CPU) derives the
// identical peak ppm for the same seed. Consensus test vectors are in
// test/quantum.test.js.
//
// Construction (designed for this project):
//   1. Seed a deterministic PRNG from SHA-256 of the proof preimage, which
//      binds chainId, tick, amount, miner, anchor height+hash, tx nonce,
//      sub-proof index, and qnonce.
//   2. Simulate a 14-qubit state vector (16384 complex amplitudes).
//   3. Apply three seed-derived single-qubit rotation layers interleaved
//      with two entangling CZ rings (edges q->q+1, then q->q+2 mod 14):
//        Ry layer -> CZ ring -> Rz+Ry layer -> CZ ring -> Ry layer
//      Ry angles are uniform in [0, pi], Rz angles uniform in [0, 2pi],
//      quantized through the PRNG's 32-bit outputs.
//   4. Detector probabilities are the basis-state probabilities |amp|^2.
//      Score = peak (maximum) detector probability, in parts per million,
//      floor(peak * 1e6) computed in exact integer arithmetic.
//   5. A sub-proof is valid when peakPpm >= thresholdPpm. A mint requires
//      `subs` sub-proofs (default 128), one per sub-proof index, distinct
//      qnonces — mirroring the SHA-256 proof structure.

import { createHash } from 'node:crypto';

export const QUBITS = 14;
export const DIM = 1 << QUBITS; // 16384 amplitudes
export const AMP_SCALE = 1 << 24; // fixed-point amplitude scale (2^24)

/** Canonical quantum sub-proof preimage (same binding fields as SHA-256). */
export function quantumPreimage(ctx, subIndex, qnonce) {
  return [
    'qdecay:q2',
    String(ctx.chainId),
    ctx.tick,
    String(ctx.amt),
    String(ctx.miner).toLowerCase(),
    String(ctx.anchor),
    String(ctx.anchorHash).toLowerCase(),
    String(ctx.txNonce),
    String(subIndex),
    String(qnonce),
  ].join('|');
}

// sfc32 PRNG seeded from the first 128 bits of SHA-256(seed).
// Returns unsigned 32-bit integers (no floating point anywhere).
function prngFromSeed(seedString) {
  const h = createHash('sha256').update(seedString, 'utf8').digest();
  let a = h.readUInt32LE(0);
  let b = h.readUInt32LE(4);
  let c = h.readUInt32LE(8);
  let d = h.readUInt32LE(12);
  const next = () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (a + b + d) >>> 0;
    d = (d + 1) >>> 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) >>> 0;
    c = ((c << 21) | (c >>> 11)) >>> 0;
    c = (c + t) >>> 0;
    return t;
  };
  for (let i = 0; i < 12; i++) next(); // warm up
  return next;
}

// ---- deterministic fixed-point sin/cos via integer CORDIC ----
// Angles are Q30 radians (value / 2^30). Constants are embedded integers,
// not computed at runtime, so results cannot vary with the host libm.
const PI_Q30 = 3373259426;
const HALF_PI_Q30 = 1686629713;
const CORDIC_K_Q30 = 652032874; // prod cos(atan(2^-i)), i=0..24, Q30
const CORDIC_ATAN_Q30 = [
  843314857, 497837829, 263043837, 133525159, 67021687, 33543516, 16775851,
  8388437, 4194283, 2097149, 1048576, 524288, 262144, 131072, 65536, 32768,
  16384, 8192, 4096, 2048, 1024, 512, 256, 128, 64,
];

// cos/sin of angleQ30 in [0, pi/2], returned scaled by AMP_SCALE (2^24),
// rounded to nearest (ties away from zero via Math.round on exact values).
function cosSinQ24(angleQ30) {
  let x = CORDIC_K_Q30;
  let y = 0;
  let z = angleQ30;
  for (let i = 0; i < CORDIC_ATAN_Q30.length; i++) {
    const xs = x >> i;
    const ys = y >> i;
    if (z >= 0) {
      x -= ys;
      y += xs;
      z -= CORDIC_ATAN_Q30[i];
    } else {
      x += ys;
      y -= xs;
      z += CORDIC_ATAN_Q30[i];
    }
  }
  // Q30 -> Q24 with round-to-nearest.
  return [Math.round(x / 64), Math.round(y / 64)];
}

// Half-angle coefficients for Ry(theta), theta uniform in [0, pi]:
// returns [cos(theta/2), sin(theta/2)] scaled by AMP_SCALE.
function ryCoeffs(rand32) {
  const halfQ30 = Number((BigInt(rand32) * BigInt(HALF_PI_Q30)) >> 32n);
  return cosSinQ24(halfQ30);
}

// Half-angle coefficients for Rz(phi), phi uniform in [0, 2pi]:
// returns [cos(phi/2), sin(phi/2)] scaled by AMP_SCALE, phi/2 in [0, pi].
function rzCoeffs(rand32) {
  const halfQ30 = Number((BigInt(rand32) * BigInt(PI_Q30)) >> 32n);
  if (halfQ30 <= HALF_PI_Q30) return cosSinQ24(halfQ30);
  const [c, s] = cosSinQ24(PI_Q30 - halfQ30);
  return [-c, s];
}

// Precomputed CZ-ring sign tables: applying a whole ring of CZ gates is a
// single pass flipping the sign of amplitudes whose edge-parity is odd.
function ringSigns(offset) {
  const signs = new Int8Array(DIM).fill(1);
  for (let i = 0; i < DIM; i++) {
    let parity = 0;
    for (let q = 0; q < QUBITS; q++) {
      parity ^= ((i >> q) & 1) & ((i >> ((q + 1 + offset) % QUBITS)) & 1);
    }
    if (parity) signs[i] = -1;
  }
  return signs;
}
const SIGNS_RING_A = ringSigns(0); // edges q -> q+1
const SIGNS_RING_B = ringSigns(1); // edges q -> q+2

// Gate updates inline the fixed-point multiply-accumulate
// trunc((a*x + b*y) / AMP_SCALE): truncation toward zero is the
// defined rounding rule. Products are exact integers below 2^49
// in double precision and division by 2^24 is exact, so the
// truncated result is identical on every conforming engine.
export class QuantumEvaluator {
  constructor() {
    this.re = new Int32Array(DIM);
    this.im = new Int32Array(DIM);
  }

  #applySigns(signs) {
    const { re, im } = this;
    for (let i = 0; i < DIM; i++) {
      if (signs[i] < 0) {
        re[i] = -re[i];
        im[i] = -im[i];
      }
    }
  }

  // Ry(theta) on qubit q with precomputed half-angle coefficients.
  #ry(q, c, s) {
    const { re, im } = this;
    const bit = 1 << q;
    const step = bit << 1;
    for (let base = 0; base < DIM; base += step) {
      for (let i = base; i < base + bit; i++) {
        const j = i | bit;
        const ar = re[i], ai = im[i], br = re[j], bi = im[j];
        re[i] = (((c*ar+-s*br)/AMP_SCALE)|0);
        im[i] = (((c*ai+-s*bi)/AMP_SCALE)|0);
        re[j] = (((s*ar+c*br)/AMP_SCALE)|0);
        im[j] = (((s*ai+c*bi)/AMP_SCALE)|0);
      }
    }
  }

  // Fused U = Ry(theta) * Rz(phi) on qubit q, one pass instead of two.
  // Matrix entries are products of Q24 coefficients, rounded back to Q24.
  #ryRz(q, c, s, cp, sp) {
    const { re, im } = this;
    const u00r = Math.round((c * cp) / AMP_SCALE), u00i = -Math.round((c * sp) / AMP_SCALE);
    const u01r = -Math.round((s * cp) / AMP_SCALE), u01i = -Math.round((s * sp) / AMP_SCALE);
    const u10r = Math.round((s * cp) / AMP_SCALE), u10i = -Math.round((s * sp) / AMP_SCALE);
    const u11r = Math.round((c * cp) / AMP_SCALE), u11i = Math.round((c * sp) / AMP_SCALE);
    const bit = 1 << q;
    const step = bit << 1;
    for (let base = 0; base < DIM; base += step) {
      for (let i = base; i < base + bit; i++) {
        const j = i | bit;
        const ar = re[i], ai = im[i], br = re[j], bi = im[j];
        re[i] = (((u00r*ar+u01r*br)/AMP_SCALE)|0) - (((u00i*ai+u01i*bi)/AMP_SCALE)|0);
        im[i] = (((u00r*ai+u01r*bi)/AMP_SCALE)|0) + (((u00i*ar+u01i*br)/AMP_SCALE)|0);
        re[j] = (((u10r*ar+u11r*br)/AMP_SCALE)|0) - (((u10i*ai+u11i*bi)/AMP_SCALE)|0);
        im[j] = (((u10r*ai+u11r*bi)/AMP_SCALE)|0) + (((u10i*ar+u11i*br)/AMP_SCALE)|0);
      }
    }
  }

  /**
   * Run the seeded circuit. Returns { peakPpm, peakIndex, norm }.
   * peakPpm is exact integer arithmetic; norm is informational only.
   * The internal buffers hold the final state until the next call.
   */
  simulate(seedString) {
    const { re, im } = this;
    re.fill(0);
    im.fill(0);
    re[0] = AMP_SCALE;
    const rnd = prngFromSeed(seedString);

    for (let q = 0; q < QUBITS; q++) {
      const [c, s] = ryCoeffs(rnd());
      this.#ry(q, c, s);
    }
    this.#applySigns(SIGNS_RING_A);
    for (let q = 0; q < QUBITS; q++) {
      const [c, s] = ryCoeffs(rnd());
      const [cp, sp] = rzCoeffs(rnd());
      this.#ryRz(q, c, s, cp, sp);
    }
    this.#applySigns(SIGNS_RING_B);
    for (let q = 0; q < QUBITS; q++) {
      const [c, s] = ryCoeffs(rnd());
      this.#ry(q, c, s);
    }

    let peakInt = 0; // max re^2+im^2, exact integer < 2^49
    let peakIndex = 0;
    let norm = 0; // informational only; not part of the consensus score
    const invScale2 = 1 / (AMP_SCALE * AMP_SCALE);
    for (let i = 0; i < DIM; i++) {
      const p = re[i] * re[i] + im[i] * im[i];
      norm += p * invScale2;
      if (p > peakInt) {
        peakInt = p;
        peakIndex = i;
      }
    }
    const peakPpm = Number(
      (BigInt(peakInt) * 1000000n) / (BigInt(AMP_SCALE) * BigInt(AMP_SCALE))
    );
    return { peakPpm, peakIndex, norm };
  }

  peakPpm(seedString) {
    return this.simulate(seedString).peakPpm;
  }
}

// Shared evaluator for single-threaded verification paths. Mining workers
// each construct their own so buffers are never shared across threads.
const sharedEvaluator = new QuantumEvaluator();

export function quantumPeakPpm(seedString, evaluator = sharedEvaluator) {
  return evaluator.peakPpm(seedString);
}

export function checkQuantumSubProof(ctx, subIndex, qnonce, thresholdPpm, evaluator = sharedEvaluator) {
  return evaluator.peakPpm(quantumPreimage(ctx, subIndex, qnonce)) >= thresholdPpm;
}

/**
 * Verify a full quantum mint proof: exactly `subs` distinct qnonces, each
 * sub-proof's peak detector probability at or above the threshold.
 * Returns { valid, peaks } so callers can log the achieved ppm values.
 */
export function verifyQuantumMintProof(ctx, qnonces, thresholdPpm, subs, evaluator = sharedEvaluator) {
  if (!Array.isArray(qnonces) || qnonces.length !== subs) return { valid: false, peaks: [] };
  if (new Set(qnonces).size !== qnonces.length) return { valid: false, peaks: [] };
  const peaks = qnonces.map((qnonce, i) => evaluator.peakPpm(quantumPreimage(ctx, i, qnonce)));
  return { valid: peaks.every((p) => p >= thresholdPpm), peaks };
}

// Empirical expected tries per sub-proof, measured on this implementation
// (300,000-sample distribution, 2026-12-08: mean peak ~10,970 ppm, max
// observed 176,442 ppm). Log-log interpolation between measured points;
// above the last point, exponential-tail extrapolation with slope
// 5.9e-5 ln-tries/ppm (weighted fit over thresholds >= 65,000 ppm).
// Tail points carry counting uncertainty (17 events at 120,000 ppm,
// 5 at 150,000 ppm), so treat high-ppm values as estimates within
// roughly a factor of two, not guarantees.
const EXPECTED_TRIES_TABLE = [
  [15000, 5],
  [20000, 9],
  [25000, 17],
  [30000, 30],
  [35000, 51],
  [39000, 76],
  [45000, 136],
  [50000, 212],
  [55000, 322],
  [57000, 380],
  [60000, 486],
  [65000, 694],
  [70000, 949],
  [75000, 1333],
  [80000, 1807],
  [85000, 2419],
  [90000, 3158],
  [95000, 4348],
  [100000, 5172],
  [110000, 10000],
  [120000, 17647],
  [130000, 30000],
  [150000, 60000],
];
const TAIL_SLOPE_PER_PPM = 5.9e-5;

export function expectedQuantumTriesPerSubProof(thresholdPpm) {
  const table = EXPECTED_TRIES_TABLE;
  if (thresholdPpm <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (thresholdPpm <= table[i][0]) {
      const [x0, y0] = table[i - 1];
      const [x1, y1] = table[i];
      const t = (Math.log(thresholdPpm) - Math.log(x0)) / (Math.log(x1) - Math.log(x0));
      return Math.exp(Math.log(y0) + t * (Math.log(y1) - Math.log(y0)));
    }
  }
  const [x1, y1] = table[table.length - 1];
  return y1 * Math.exp(TAIL_SLOPE_PER_PPM * (thresholdPpm - x1));
}
