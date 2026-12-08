// Experimental WebGPU miner for QDECAY (browser GPU proof search).
//
// Same mining flow as the CPU worker miner: search qnonces until every
// sub-proof index locks a peak >= threshold ppm, qnonce =
// candidate*subs + subIndex (distinct by construction), then one
// anchor-bound inscription tx is sent by the page and indexers verify.
//
// Exactness: the WGSL shader mirrors src/quantum.js bit-for-bit —
// fixed-point Int32 amplitudes (scale 2^24), integer CORDIC, truncating
// gate updates with the fused RyRz terms kept separate. WGSL has no
// 64-bit integers, so 2^49-scale products are emulated exactly by
// splitting operands into 13-bit halves and carrying a (quotient,
// remainder) pair relative to 2^24. Every GPU-found sub-proof is
// re-verified on the CPU with the reference evaluator before it is
// accepted. CPU mining remains the default; this path is opt-in and
// falls back to the CPU worker when WebGPU is unavailable.
//
// Layout: one workgroup (256 threads) cooperatively evaluates one
// candidate; the 128 KiB state lives in a storage buffer batch
// (default 64 candidates = 8 MiB). Candidate/qnonce values are u32 in
// the shader, so the host keeps candidates below 2^31/subs.

import { QuantumEvaluator, quantumPreimage } from './quantum.js';

const WGSL = /* wgsl */ `
const DIM: u32 = 16384u;
const AMP_SCALE: i32 = 16777216;
const HALF_PI_Q30: i32 = 1686629713;

struct Params {
  prefixLen: u32,
  subs: u32,
  subIndex: u32,
  startCandidate: u32,
  pad0: u32, pad1: u32, pad2: u32, pad3: u32,
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> prefixBytes: array<u32>;
@group(0) @binding(2) var<storage, read_write> state: array<i32>;
@group(0) @binding(3) var<storage, read_write> peaks: array<vec2<u32>>;

var<workgroup> cfRy0: array<vec2<i32>, 14>;
var<workgroup> cfU: array<array<i32, 8>, 14>;
var<workgroup> cfRy2: array<vec2<i32>, 14>;
var<workgroup> reducePeak: array<vec2<u32>, 256>;

fn rotr(x: u32, n: u32) -> u32 { return (x >> n) | (x << (32u - n)); }

// Exact product x*y as (q, r) with value q*2^24 + r, |r| < 2^24,
// r carrying the product's sign. Operands are amplitude/coefficient
// scale (|v| <= ~2^26), split into 13-bit halves so every partial
// product fits u32.
fn mulProd(x: i32, y: i32) -> vec2<i32> {
  let ax = u32(abs(x));
  let ay = u32(abs(y));
  let ah = ax >> 13u; let al = ax & 8191u;
  let bh = ay >> 13u; let bl = ay & 8191u;
  let cross = ah * bl + al * bh;
  let lower = ((cross & 2047u) << 13u) + al * bl;
  var q = i32(ah * bh * 4u + (cross >> 11u) + (lower >> 24u));
  var r = i32(lower & 16777215u);
  if ((x < 0) != (y < 0)) { q = -q; r = -r; }
  return vec2<i32>(q, r);
}

// trunc((x*a + y*b) / 2^24), truncation toward zero.
fn macTrunc(x: i32, a: i32, y: i32, b: i32) -> i32 {
  let p1 = mulProd(x, a);
  let p2 = mulProd(y, b);
  var q = p1.x + p2.x;
  var r = p1.y + p2.y;
  if (r >= AMP_SCALE) { q += 1; r -= AMP_SCALE; }
  if (r <= -AMP_SCALE) { q -= 1; r += AMP_SCALE; }
  if (q > 0 && r < 0) { return q - 1; }
  if (q < 0 && r > 0) { return q + 1; }
  return q;
}

// JS Math.round(x*y / 2^24): ties toward +infinity.
fn roundProd(x: i32, y: i32) -> i32 {
  let p = mulProd(x, y);
  if (p.x > 0 || (p.x == 0 && p.y > 0)) {
    return p.x + select(0, 1, p.y >= 8388608);
  }
  if (p.x < 0 || p.y < 0) {
    let qmag = -p.x;
    let rmag = -p.y;
    return select(-qmag, -(qmag + 1), rmag > 8388608);
  }
  return 0;
}

fn roundDiv64(v: i32) -> i32 {
  if (v >= 0) { return (v + 32) / 64; }
  return -((-v + 31) / 64);
}

fn cordicAtan(i: u32) -> i32 {
  var table = array<i32, 25>(
    843314857, 497837829, 263043837, 133525159, 67021687, 33543516, 16775851,
    8388437, 4194283, 2097149, 1048576, 524288, 262144, 131072, 65536, 32768,
    16384, 8192, 4096, 2048, 1024, 512, 256, 128, 64);
  return table[i];
}

fn cosSinQ24(angleQ30: i32) -> vec2<i32> {
  var x: i32 = 652032874;
  var y: i32 = 0;
  var z: i32 = angleQ30;
  for (var i: u32 = 0u; i < 25u; i += 1u) {
    let xs = x >> i;
    let ys = y >> i;
    if (z >= 0) { x -= ys; y += xs; z -= cordicAtan(i); }
    else { x += ys; y -= xs; z += cordicAtan(i); }
  }
  return vec2<i32>(roundDiv64(x), roundDiv64(y));
}

// (rand32 * k) >> 32 for k up to pi Q30, exact via 16-bit split.
fn mulHi32(rand32: u32, k: u32) -> u32 {
  let rh = rand32 >> 16u; let rl = rand32 & 65535u;
  let kh = k >> 16u; let kl = k & 65535u;
  // product = rh*kh*2^32 + (rh*kl + rl*kh)*2^16 + rl*kl; the middle
  // sum can exceed u32, so carry its hi/lo halves separately.
  let t1 = rh * kl;
  let t2 = rl * kh;
  let xLoSum = (t1 & 65535u) + (t2 & 65535u);
  let xHi = (t1 >> 16u) + (t2 >> 16u) + (xLoSum >> 16u);
  let xLo = xLoSum & 65535u;
  return rh * kh + xHi + ((xLo + ((rl * kl) >> 16u)) >> 16u);
}

fn ryCoeffs(rand32: u32) -> vec2<i32> {
  let halfQ30 = mulHi32(rand32, u32(HALF_PI_Q30));
  return cosSinQ24(i32(halfQ30));
}

fn rzCoeffs(rand32: u32) -> vec2<i32> {
  let halfQ30 = mulHi32(rand32, 3373259426u);
  if (halfQ30 <= u32(HALF_PI_Q30)) { return cosSinQ24(i32(halfQ30)); }
  let cs = cosSinQ24(i32(3373259426u - halfQ30));
  return vec2<i32>(-cs.x, cs.y);
}

fn sha256K(i: u32) -> u32 {
  var table = array<u32, 64>(
    0x428a2f98u,0x71374491u,0xb5c0fbcfu,0xe9b5dba5u,0x3956c25bu,0x59f111f1u,0x923f82a4u,0xab1c5ed5u,
    0xd807aa98u,0x12835b01u,0x243185beu,0x550c7dc3u,0x72be5d74u,0x80deb1feu,0x9bdc06a7u,0xc19bf174u,
    0xe49b69c1u,0xefbe4786u,0x0fc19dc6u,0x240ca1ccu,0x2de92c6fu,0x4a7484aau,0x5cb0a9dcu,0x76f988dau,
    0x983e5152u,0xa831c66du,0xb00327c8u,0xbf597fc7u,0xc6e00bf3u,0xd5a79147u,0x06ca6351u,0x14292967u,
    0x27b70a85u,0x2e1b2138u,0x4d2c6dfcu,0x53380d13u,0x650a7354u,0x766a0abbu,0x81c2c92eu,0x92722c85u,
    0xa2bfe8a1u,0xa81a664bu,0xc24b8b70u,0xc76c51a3u,0xd192e819u,0xd6990624u,0xf40e3585u,0x106aa070u,
    0x19a4c116u,0x1e376c08u,0x2748774cu,0x34b0bcb5u,0x391c0cb3u,0x4ed8aa4au,0x5b9cca4fu,0x682e6ff3u,
    0x748f82eeu,0x78a5636fu,0x84c87814u,0x8cc70208u,0x90befffau,0xa4506cebu,0xbef9a3f7u,0xc67178f2u);
  return table[i];
}

// Derive all gate coefficients for one qnonce into workgroup memory.
// Called by thread 0 only. Preimage = prefix bytes + decimal qnonce.
fn computeCoeffs(qnonce: u32) {
  var buf: array<u32, 448>;
  var len: u32 = 0u;
  for (var i: u32 = 0u; i < params.prefixLen; i += 1u) {
    buf[len] = prefixBytes[i];
    len += 1u;
  }
  var digits: array<u32, 10>;
  var nd: u32 = 0u;
  var v = qnonce;
  if (v == 0u) { digits[nd] = 48u; nd += 1u; }
  while (v > 0u) {
    digits[nd] = 48u + (v % 10u);
    nd += 1u;
    v = v / 10u;
  }
  for (var i: u32 = 0u; i < nd; i += 1u) {
    buf[len] = digits[nd - 1u - i];
    len += 1u;
  }
  // SHA-256
  var h = array<u32, 8>(0x6a09e667u,0xbb67ae85u,0x3c6ef372u,0xa54ff53au,
                        0x510e527fu,0x9b05688cu,0x1f83d9abu,0x5be0cd19u);
  let bitLen = len * 8u;
  let paddedLen = ((len + 9u + 63u) / 64u) * 64u;
  for (var off: u32 = 0u; off < paddedLen; off += 64u) {
    var w: array<u32, 64>;
    for (var i: u32 = 0u; i < 16u; i += 1u) {
      var word: u32 = 0u;
      for (var j: u32 = 0u; j < 4u; j += 1u) {
        let idx = off + i * 4u + j;
        var byte: u32 = 0u;
        if (idx < len) { byte = buf[idx]; }
        else if (idx == len) { byte = 128u; }
        else if (idx >= paddedLen - 8u) {
          let shift = (paddedLen - 1u - idx) * 8u;
          byte = select(0u, (bitLen >> min(shift, 31u)) & 255u, shift < 32u);
        }
        word = (word << 8u) | byte;
      }
      w[i] = word;
    }
    for (var i: u32 = 16u; i < 64u; i += 1u) {
      let s0 = rotr(w[i-15u], 7u) ^ rotr(w[i-15u], 18u) ^ (w[i-15u] >> 3u);
      let s1 = rotr(w[i-2u], 17u) ^ rotr(w[i-2u], 19u) ^ (w[i-2u] >> 10u);
      w[i] = w[i-16u] + s0 + w[i-7u] + s1;
    }
    var a = h[0]; var b = h[1]; var c = h[2]; var d = h[3];
    var e = h[4]; var f = h[5]; var g = h[6]; var hh = h[7];
    for (var i: u32 = 0u; i < 64u; i += 1u) {
      let S1 = rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u);
      let ch = (e & f) ^ (~e & g);
      let t1 = hh + S1 + ch + sha256K(i) + w[i];
      let S0 = rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u);
      let maj = (a & b) ^ (a & c) ^ (b & c);
      let t2 = S0 + maj;
      hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d;
    h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  // sfc32 from first 128 bits, little-endian words.
  var sa = (h[0] >> 24u) | ((h[0] >> 8u) & 65280u) | ((h[0] << 8u) & 16711680u) | (h[0] << 24u);
  var sb = (h[1] >> 24u) | ((h[1] >> 8u) & 65280u) | ((h[1] << 8u) & 16711680u) | (h[1] << 24u);
  var sc = (h[2] >> 24u) | ((h[2] >> 8u) & 65280u) | ((h[2] << 8u) & 16711680u) | (h[2] << 24u);
  var sd = (h[3] >> 24u) | ((h[3] >> 8u) & 65280u) | ((h[3] << 8u) & 16711680u) | (h[3] << 24u);
  // PRNG outputs are consumed through a small ring buffer: generate all
  // 56 draws up front (12 warm-up + 14 + 28 + 14 = 68 total).
  var draws: array<u32, 56>;
  for (var i: u32 = 0u; i < 68u; i += 1u) {
    let t = sa + sb + sd;
    sd = sd + 1u;
    sa = sb ^ (sb >> 9u);
    sb = sc + (sc << 3u);
    sc = (sc << 21u) | (sc >> 11u);
    sc = sc + t;
    if (i >= 12u) { draws[i - 12u] = t; }
  }
  for (var q: u32 = 0u; q < 14u; q += 1u) {
    cfRy0[q] = ryCoeffs(draws[q]);
  }
  for (var q: u32 = 0u; q < 14u; q += 1u) {
    let cs = ryCoeffs(draws[14u + q * 2u]);
    let cp = rzCoeffs(draws[15u + q * 2u]);
    cfU[q][0] = roundProd(cs.x, cp.x);
    cfU[q][1] = -roundProd(cs.x, cp.y);
    cfU[q][2] = -roundProd(cs.y, cp.x);
    cfU[q][3] = -roundProd(cs.y, cp.y);
    cfU[q][4] = roundProd(cs.y, cp.x);
    cfU[q][5] = -roundProd(cs.y, cp.y);
    cfU[q][6] = roundProd(cs.x, cp.x);
    cfU[q][7] = roundProd(cs.x, cp.y);
  }
  for (var q: u32 = 0u; q < 14u; q += 1u) {
    cfRy2[q] = ryCoeffs(draws[42u + q]);
  }
}

fn applyRy(base: u32, q: u32, cs: vec2<i32>, tid: u32, nthreads: u32) {
  let bit = 1u << q;
  let mask = bit - 1u;
  for (var p = tid; p < DIM / 2u; p += nthreads) {
    let i = ((p >> q) << (q + 1u)) | (p & mask);
    let j = i | bit;
    let ar = state[base + i]; let ai = state[base + DIM + i];
    let br = state[base + j]; let bi = state[base + DIM + j];
    state[base + i] = macTrunc(cs.x, ar, -cs.y, br);
    state[base + DIM + i] = macTrunc(cs.x, ai, -cs.y, bi);
    state[base + j] = macTrunc(cs.y, ar, cs.x, br);
    state[base + DIM + j] = macTrunc(cs.y, ai, cs.x, bi);
  }
}

fn applyRyRz(base: u32, q: u32, tid: u32, nthreads: u32) {
  let bit = 1u << q;
  let mask = bit - 1u;
  let u = cfU[q];
  for (var p = tid; p < DIM / 2u; p += nthreads) {
    let i = ((p >> q) << (q + 1u)) | (p & mask);
    let j = i | bit;
    let ar = state[base + i]; let ai = state[base + DIM + i];
    let br = state[base + j]; let bi = state[base + DIM + j];
    state[base + i] = macTrunc(u[0], ar, u[2], br) - macTrunc(u[1], ai, u[3], bi);
    state[base + DIM + i] = macTrunc(u[0], ai, u[2], bi) + macTrunc(u[1], ar, u[3], br);
    state[base + j] = macTrunc(u[4], ar, u[6], br) - macTrunc(u[5], ai, u[7], bi);
    state[base + DIM + j] = macTrunc(u[4], ai, u[6], bi) + macTrunc(u[5], ar, u[7], br);
  }
}

fn applyRing(base: u32, offset: u32, tid: u32, nthreads: u32) {
  for (var i = tid; i < DIM; i += nthreads) {
    var parity: u32 = 0u;
    for (var q: u32 = 0u; q < 14u; q += 1u) {
      parity = parity ^ (((i >> q) & 1u) & ((i >> ((q + 1u + offset) % 14u)) & 1u));
    }
    if (parity == 1u) {
      state[base + i] = -state[base + i];
      state[base + DIM + i] = -state[base + DIM + i];
    }
  }
}

fn barrierAll() {
  storageBarrier();
  workgroupBarrier();
}

@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3<u32>,
        @builtin(local_invocation_id) local: vec3<u32>) {
  let tid = local.x;
  let nthreads = 256u;
  let candidate = params.startCandidate + wg.x;
  let qnonce = candidate * params.subs + params.subIndex;
  if (tid == 0u) { computeCoeffs(qnonce); }
  workgroupBarrier();

  let base = wg.x * 2u * DIM;
  for (var i = tid; i < DIM; i += nthreads) {
    state[base + i] = select(0, AMP_SCALE, i == 0u);
    state[base + DIM + i] = 0;
  }
  barrierAll();
  for (var q: u32 = 0u; q < 14u; q += 1u) {
    applyRy(base, q, cfRy0[q], tid, nthreads);
    barrierAll();
  }
  applyRing(base, 0u, tid, nthreads);
  barrierAll();
  for (var q: u32 = 0u; q < 14u; q += 1u) {
    applyRyRz(base, q, tid, nthreads);
    barrierAll();
  }
  applyRing(base, 1u, tid, nthreads);
  barrierAll();
  for (var q: u32 = 0u; q < 14u; q += 1u) {
    applyRy(base, q, cfRy2[q], tid, nthreads);
    barrierAll();
  }

  // Peak as (q, r) pair: peakInt = q*2^24 + r.
  var best = vec2<u32>(0u, 0u);
  for (var i = tid; i < DIM; i += nthreads) {
    let pr = mulProd(state[base + i], state[base + i]);
    let pi = mulProd(state[base + DIM + i], state[base + DIM + i]);
    var q = u32(pr.x + pi.x);
    var r = u32(pr.y + pi.y);
    if (r >= 16777216u) { q += 1u; r -= 16777216u; }
    if (q > best.x || (q == best.x && r > best.y)) { best = vec2<u32>(q, r); }
  }
  reducePeak[tid] = best;
  workgroupBarrier();
  for (var stride: u32 = 128u; stride > 0u; stride = stride >> 1u) {
    if (tid < stride) {
      let other = reducePeak[tid + stride];
      let mine = reducePeak[tid];
      if (other.x > mine.x || (other.x == mine.x && other.y > mine.y)) {
        reducePeak[tid] = other;
      }
    }
    workgroupBarrier();
  }
  if (tid == 0u) { peaks[wg.x] = reducePeak[0]; }
}
`;

export function webgpuAvailable() {
  return typeof navigator !== 'undefined' && !!navigator.gpu;
}

// peakInt pair (q, r) -> exact ppm.
function peakPpmFromPair(q, r) {
  const peakInt = (BigInt(q) << 24n) + BigInt(r);
  return Number((peakInt * 1000000n) >> 48n);
}

export class WebGpuMiner {
  constructor({ batch = 64 } = {}) {
    this.batch = batch;
    this.device = null;
    this.evaluator = new QuantumEvaluator();
  }

  async init() {
    if (!webgpuAvailable()) throw new Error('WebGPU unavailable');
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('WebGPU adapter unavailable');
    this.device = await adapter.requestDevice();
    const module = this.device.createShaderModule({ code: WGSL });
    this.pipeline = await this.device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint: 'main' },
    });
    const dev = this.device;
    this.paramsBuf = dev.createBuffer({
      size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.prefixBuf = dev.createBuffer({
      size: 384 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.stateBuf = dev.createBuffer({
      size: this.batch * 2 * 16384 * 4,
      usage: GPUBufferUsage.STORAGE,
    });
    this.peaksBuf = dev.createBuffer({
      size: this.batch * 8,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    this.stagingBuf = dev.createBuffer({
      size: this.batch * 8,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    this.bindGroup = dev.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.paramsBuf } },
        { binding: 1, resource: { buffer: this.prefixBuf } },
        { binding: 2, resource: { buffer: this.stateBuf } },
        { binding: 3, resource: { buffer: this.peaksBuf } },
      ],
    });
    return this;
  }

  // Evaluate one batch; returns array of peak ppm per candidate.
  async evaluateBatch(prefix, startCandidate, subs, subIndex, count) {
    const dev = this.device;
    const prefixData = new Uint32Array(384);
    for (let i = 0; i < prefix.length; i++) prefixData[i] = prefix.charCodeAt(i);
    dev.queue.writeBuffer(this.prefixBuf, 0, prefixData);
    dev.queue.writeBuffer(this.paramsBuf, 0, new Uint32Array([
      prefix.length, subs, subIndex, startCandidate, 0, 0, 0, 0,
    ]));
    const encoder = dev.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.dispatchWorkgroups(count);
    pass.end();
    encoder.copyBufferToBuffer(this.peaksBuf, 0, this.stagingBuf, 0, count * 8);
    dev.queue.submit([encoder.finish()]);
    await this.stagingBuf.mapAsync(GPUMapMode.READ, 0, count * 8);
    const data = new Uint32Array(this.stagingBuf.getMappedRange(0, count * 8).slice(0));
    this.stagingBuf.unmap();
    const peaks = [];
    for (let i = 0; i < count; i++) peaks.push(peakPpmFromPair(data[i * 2], data[i * 2 + 1]));
    return peaks;
  }

  /**
   * Search a full proof. onProgress({tries, found, bestPpm}).
   * Throws AbortError when signal aborts (checked between batches).
   * Every accepted sub-proof is CPU re-verified.
   */
  async searchProof({ ctx, ppm, subs, signal, onProgress }) {
    if (!this.device) await this.init();
    const qnonces = new Array(subs).fill(null);
    const peaks = new Array(subs).fill(null);
    let tries = 0;
    let bestPpm = 0;
    const startedAt = Date.now();
    for (let s = 0; s < subs; s++) {
      const full = quantumPreimage(ctx, s, 0);
      const prefix = full.slice(0, full.lastIndexOf('|') + 1);
      let candidate = Math.floor(Math.random() * 1e6);
      for (;;) {
        if (signal?.aborted) {
          const err = new Error('mining aborted');
          err.name = 'AbortError';
          throw err;
        }
        const batchPeaks = await this.evaluateBatch(prefix, candidate, subs, s, this.batch);
        tries += this.batch;
        let foundAt = -1;
        for (let i = 0; i < batchPeaks.length; i++) {
          if (batchPeaks[i] > bestPpm) bestPpm = batchPeaks[i];
          if (foundAt < 0 && batchPeaks[i] >= ppm) foundAt = i;
        }
        if (onProgress) {
          onProgress({
            tries,
            found: qnonces.filter((q) => q !== null).length,
            bestPpm,
            elapsedSec: (Date.now() - startedAt) / 1000,
          });
        }
        if (foundAt >= 0) {
          const qnonce = (candidate + foundAt) * subs + s;
          // CPU re-verification before accepting the GPU result.
          const cpuPeak = this.evaluator.peakPpm(quantumPreimage(ctx, s, qnonce));
          if (cpuPeak >= ppm) {
            qnonces[s] = qnonce;
            peaks[s] = cpuPeak;
            break;
          }
          // GPU/CPU mismatch: do not trust this candidate; keep searching.
        }
        candidate += this.batch;
        if (candidate > 2 ** 31 / subs) candidate = 0;
      }
    }
    const elapsedSec = Math.max(0.001, (Date.now() - startedAt) / 1000);
    return {
      qnonces, peaks, tries, elapsedSec,
      evalPerSec: Math.round(tries / elapsedSec),
      backend: 'webgpu',
    };
  }
}

export { WGSL as QDECAY_WGSL };
