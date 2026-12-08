// Original minimal secp256k1 + RLP + EIP-1559 signing using only node:crypto.
// No external dependencies. Intended for dedicated hot wallets / testnets.

import { createHmac, randomBytes } from 'node:crypto';
import { keccak256 } from './keccak.js';

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = {
  x: 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  y: 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
};

function mod(a, m = P) {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function modInv(a, m = P) {
  let [oldR, r] = [mod(a, m), m];
  let [oldS, s] = [1n, 0n];
  while (r !== 0n) {
    const q = oldR / r;
    [oldR, r] = [r, oldR - q * r];
    [oldS, s] = [s, oldS - q * s];
  }
  if (oldR !== 1n) throw new Error('not invertible');
  return mod(oldS, m);
}

function modPow(base, exp, m = P) {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}

function pointAdd(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.x === b.x && mod(a.y + b.y) === 0n) return null;
  let slope;
  if (a.x === b.x && a.y === b.y) {
    slope = mod(3n * a.x * a.x * modInv(2n * a.y));
  } else {
    slope = mod((b.y - a.y) * modInv(b.x - a.x));
  }
  const x = mod(slope * slope - a.x - b.x);
  const y = mod(slope * (a.x - x) - a.y);
  return { x, y };
}

function pointMul(k, point = G) {
  let scalar = mod(k, N);
  let result = null;
  let addend = point;
  while (scalar > 0n) {
    if (scalar & 1n) result = pointAdd(result, addend);
    addend = pointAdd(addend, addend);
    scalar >>= 1n;
  }
  return result;
}

export function normalizePrivateKey(key) {
  const hex = String(key).trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error('private key must be 32 bytes hex');
  const value = BigInt('0x' + hex);
  if (value === 0n || value >= N) throw new Error('private key out of range');
  return '0x' + hex.toLowerCase();
}

export function generatePrivateKey() {
  for (;;) {
    const candidate = '0x' + randomBytes(32).toString('hex');
    try {
      return normalizePrivateKey(candidate);
    } catch {
      // retry on the astronomically unlikely out-of-range value
    }
  }
}

function bigintTo32(value) {
  return Buffer.from(value.toString(16).padStart(64, '0'), 'hex');
}

export function privateKeyToAddress(privateKey) {
  const key = BigInt(normalizePrivateKey(privateKey));
  const pub = pointMul(key);
  const hash = keccak256(Buffer.concat([bigintTo32(pub.x), bigintTo32(pub.y)]));
  return toChecksumAddress('0x' + hash.subarray(12).toString('hex'));
}

export function toChecksumAddress(address) {
  const lower = String(address).toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{40}$/.test(lower)) throw new Error('invalid address');
  const hash = keccak256(Buffer.from(lower, 'ascii')).toString('hex');
  let out = '0x';
  for (let i = 0; i < 40; i++) {
    out += parseInt(hash[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  }
  return out;
}

export function isAddress(value) {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value);
}

// RFC 6979 deterministic nonce generation with HMAC-SHA256.
function deterministicK(privateKeyInt, messageHash) {
  const x = bigintTo32(privateKeyInt);
  let h1 = Buffer.from(messageHash);
  const z = mod(BigInt('0x' + h1.toString('hex')), N);
  h1 = bigintTo32(z);
  let v = Buffer.alloc(32, 0x01);
  let k = Buffer.alloc(32, 0x00);
  const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
  k = hmac(k, Buffer.concat([v, Buffer.from([0x00]), x, h1]));
  v = hmac(k, v);
  k = hmac(k, Buffer.concat([v, Buffer.from([0x01]), x, h1]));
  v = hmac(k, v);
  for (;;) {
    v = hmac(k, v);
    const candidate = BigInt('0x' + v.toString('hex'));
    if (candidate >= 1n && candidate < N) return candidate;
    k = hmac(k, Buffer.concat([v, Buffer.from([0x00])]));
    v = hmac(k, v);
  }
}

export function signHash(messageHash, privateKey) {
  const key = BigInt(normalizePrivateKey(privateKey));
  const z = mod(BigInt('0x' + Buffer.from(messageHash).toString('hex')), N);
  const k = deterministicK(key, messageHash);
  const point = pointMul(k);
  const r = mod(point.x, N);
  let recovery = Number(point.y & 1n) | (point.x >= N ? 2 : 0);
  let s = mod(modInv(k, N) * (z + r * key), N);
  if (s > N / 2n) {
    s = N - s;
    recovery ^= 1;
  }
  return { r, s, yParity: recovery & 1, recovery };
}

export function recoverAddress(messageHash, signature) {
  const { r, s } = signature;
  const recovery = signature.recovery ?? signature.yParity;
  const x = r + BigInt(recovery >> 1) * N;
  if (x >= P) throw new Error('invalid recovery x');
  const alpha = mod(modPow(x, 3n) + 7n);
  let y = modPow(alpha, (P + 1n) / 4n);
  if (mod(y * y) !== alpha) throw new Error('invalid recovery point');
  if (Number(y & 1n) !== (recovery & 1)) y = P - y;
  const pointR = { x, y };
  const z = mod(BigInt('0x' + Buffer.from(messageHash).toString('hex')), N);
  const rInv = modInv(r, N);
  // Q = r^-1 (sR - zG)
  const sR = pointMul(s, pointR);
  const zG = pointMul(z);
  const negZG = zG ? { x: zG.x, y: mod(-zG.y) } : null;
  const q = pointMul(rInv, pointAdd(sR, negZG));
  const hash = keccak256(Buffer.concat([bigintTo32(q.x), bigintTo32(q.y)]));
  return toChecksumAddress('0x' + hash.subarray(12).toString('hex'));
}

// ---- RLP ----
export function rlpEncode(value) {
  if (Array.isArray(value)) {
    const payload = Buffer.concat(value.map(rlpEncode));
    return Buffer.concat([encodeLength(payload.length, 0xc0), payload]);
  }
  let bytes;
  if (typeof value === 'bigint') {
    if (value === 0n) bytes = Buffer.alloc(0);
    else {
      let hex = value.toString(16);
      if (hex.length % 2) hex = '0' + hex;
      bytes = Buffer.from(hex, 'hex');
    }
  } else if (typeof value === 'number') {
    return rlpEncode(BigInt(value));
  } else if (Buffer.isBuffer(value)) {
    bytes = value;
  } else if (typeof value === 'string') {
    bytes = value.startsWith('0x')
      ? Buffer.from(value.slice(2).padStart(value.length % 2 ? value.length - 1 : value.length - 2, '0'), 'hex')
      : Buffer.from(value, 'utf8');
    if (value === '0x') bytes = Buffer.alloc(0);
  } else {
    throw new Error('unsupported RLP value');
  }
  if (bytes.length === 1 && bytes[0] < 0x80) return bytes;
  return Buffer.concat([encodeLength(bytes.length, 0x80), bytes]);
}

function encodeLength(length, offset) {
  if (length < 56) return Buffer.from([offset + length]);
  let hex = length.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  const lenBytes = Buffer.from(hex, 'hex');
  return Buffer.concat([Buffer.from([offset + 55 + lenBytes.length]), lenBytes]);
}

export function signEip1559Transaction(tx, privateKey) {
  const fields = [
    BigInt(tx.chainId),
    BigInt(tx.nonce),
    BigInt(tx.maxPriorityFeePerGas),
    BigInt(tx.maxFeePerGas),
    BigInt(tx.gasLimit),
    tx.to,
    BigInt(tx.value ?? 0n),
    tx.dataHex ?? '0x',
    [],
  ];
  const unsigned = Buffer.concat([Buffer.from([0x02]), rlpEncode(fields)]);
  const hash = keccak256(unsigned);
  const sig = signHash(hash, privateKey);
  const signed = Buffer.concat([
    Buffer.from([0x02]),
    rlpEncode([...fields, BigInt(sig.yParity), sig.r, sig.s]),
  ]);
  return {
    rawTransactionHex: '0x' + signed.toString('hex'),
    txHash: '0x' + keccak256(signed).toString('hex'),
    signingHash: '0x' + hash.toString('hex'),
    signature: sig,
  };
}
