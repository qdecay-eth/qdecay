// Original Keccak-256 implementation (Keccak-f[1600], rate 1088, suffix 0x01).
// Written from the Keccak specification; no external dependencies.

const MASK64 = (1n << 64n) - 1n;

const ROUND_CONSTANTS = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an,
  0x8000000080008000n, 0x000000000000808bn, 0x0000000080000001n,
  0x8000000080008081n, 0x8000000000008009n, 0x000000000000008an,
  0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n,
  0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n,
  0x000000000000800an, 0x800000008000000an, 0x8000000080008081n,
  0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

// Rotation offsets r[x][y], flattened by index x + 5*y.
const ROTATION = [
  0, 1, 62, 28, 27,
  36, 44, 6, 55, 20,
  3, 10, 43, 25, 39,
  41, 45, 15, 21, 8,
  18, 2, 61, 56, 14,
];

// Pi permutation target positions, flattened by index x + 5*y.
const PI = [
  0, 10, 20, 5, 15,
  16, 1, 11, 21, 6,
  7, 17, 2, 12, 22,
  23, 8, 18, 3, 13,
  14, 24, 9, 19, 4,
];

function rotl(x, n) {
  if (n === 0) return x & MASK64;
  const b = BigInt(n);
  return ((x << b) | (x >> (64n - b))) & MASK64;
}

function keccakF(state) {
  for (let round = 0; round < 24; round++) {
    // Theta
    const c = new Array(5);
    for (let x = 0; x < 5; x++) {
      c[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
    }
    const d = new Array(5);
    for (let x = 0; x < 5; x++) {
      d[x] = c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1);
    }
    for (let i = 0; i < 25; i++) state[i] = (state[i] ^ d[i % 5]) & MASK64;

    // Rho and Pi
    const b = new Array(25);
    for (let i = 0; i < 25; i++) {
      b[PI[i]] = rotl(state[i], ROTATION[i]);
    }

    // Chi
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) {
        const i = x + 5 * y;
        state[i] = (b[i] ^ (~b[((x + 1) % 5) + 5 * y] & b[((x + 2) % 5) + 5 * y])) & MASK64;
      }
    }

    // Iota
    state[0] = (state[0] ^ ROUND_CONSTANTS[round]) & MASK64;
  }
}

export function keccak256(input) {
  const data = typeof input === 'string' ? Buffer.from(input, 'utf8') : Buffer.from(input);
  const rate = 136; // bytes, for 256-bit output
  const state = new Array(25).fill(0n);

  // Absorb full blocks, then final padded block (pad10*1 with 0x01 suffix).
  let offset = 0;
  while (offset + rate <= data.length) {
    absorbBlock(state, data.subarray(offset, offset + rate));
    keccakF(state);
    offset += rate;
  }
  const finalBlock = Buffer.alloc(rate, 0);
  data.copy(finalBlock, 0, offset);
  finalBlock[data.length - offset] ^= 0x01;
  finalBlock[rate - 1] ^= 0x80;
  absorbBlock(state, finalBlock);
  keccakF(state);

  // Squeeze 32 bytes.
  const out = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) {
    const lane = state[Math.floor(i / 8)];
    out[i] = Number((lane >> BigInt(8 * (i % 8))) & 0xffn);
  }
  return out;
}

function absorbBlock(state, block) {
  for (let i = 0; i < block.length; i++) {
    const laneIndex = Math.floor(i / 8);
    state[laneIndex] = (state[laneIndex] ^ (BigInt(block[i]) << BigInt(8 * (i % 8)))) & MASK64;
  }
}

export function keccak256Hex(input) {
  return '0x' + keccak256(input).toString('hex');
}
