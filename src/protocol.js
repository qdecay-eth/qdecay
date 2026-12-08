// QDECAY inscription protocol: encoding, parsing, difficulty, proof checks.
// Two proof types: 'quantum' (default; classical simulation of a 14-qubit
// interference circuit, peak detector probability in ppm — see quantum.js)
// and 'sha256' (leading-zero-bits sub-proofs).

import { hash as cryptoHash } from 'node:crypto';
import { isAddress } from './evm.js';
import { checkQuantumSubProof, verifyQuantumMintProof } from './quantum.js';

export { checkQuantumSubProof, verifyQuantumMintProof };

export const PROTOCOL_ID = 'qdecay';
export const PROOF_TYPES = Object.freeze(['sha256', 'quantum']);

export const DEFAULT_TOKEN = Object.freeze({
  tick: 'QDCY',
  max: '21000000000', // 210亿
  lim: '100000', // per-mint limit (one lot)
  proof: 'quantum', // proof type: 'quantum' | 'sha256'
  // Quantum difficulty calibrated so one lot takes ~30s on an RTX 4070-class
  // GPU miner (~150,000 eval/s): 128 sub-proofs at 135,000 ppm is an expected
  // ~4.6M evaluations per mint (300k-sample tail calibration, see README).
  ppm: 135000, // quantum: base peak-probability threshold per sub-proof (ppm)
  ppmCurve: 65000, // quantum: extra ppm added by steep supply curve at 100% (=> 200,000)
  bits: 16, // sha256: base difficulty, leading zero bits per sub-proof
  curve: 4, // sha256: extra bits added by the supply curve at 100% minted
  drift: 32, // anchor block stays valid for this many blocks
  delay: 5, // anchor must be at least this many blocks old
  subs: 128, // sub-proofs required per mint
  decayPerHour: '21000000', // unminted quota destroyed per hour
  decayDelay: 7200, // seconds after deploy before time decay starts (2h)
  mintDelay: 3600, // seconds after deploy before minting opens (1h)
  epochBlocks: 30, // dynamic-difficulty epoch length (~6 min on Ethereum)
  targetLotsPerEpoch: 20, // dynamic-difficulty target mint rate (200 lots/hour)
  windowEpochs: 10, // rolling window of epochs compared against target (1h)
  ppmMin: 135000, // dynamic-difficulty lower bound (= base; never eases below)
  ppmMax: 225000, // dynamic-difficulty upper bound (base + curve + max adj)
  // FOMO-accelerated decay: at or below this rolling mint rate only the
  // time decay above applies. Above it, each mint also burns alpha * amt
  // of quota, alpha = clamp(0.4 * log2(rate / fomoRate)^2, 0, cap):
  // 400/h -> 0.4, 800 -> 1.6, 1600 -> 3.6, 3200 -> 6.4, 6400 -> 10 (cap).
  fomoRate: 200, // lots/hour threshold for activity decay
  fomoAlphaCapMilli: 800, // tiered alpha cap x1000 (0.8)
  // Extreme-FOMO epoch quota burn: when the rolling rate exceeds
  // fomoBurnRate, the first block of each epoch burns p% of the remaining
  // quota, pBps = min(cap, base + slope * log2(rate / fomoBurnRate)).
  // Calibrated by simulation so 100/300/500 RTX4070-class machines land
  // final minted supply inside 600M-1.2B (see README simulation table).
  fomoBurnRate: 1600, // lots/hour threshold for epoch burn
  fomoBurnBaseBps: 500, // 5% of remaining quota at the threshold rate
  fomoBurnSlopeBps: 1700, // +17% per doubling of the rate
  fomoBurnCapBps: 6000, // 60% of remaining quota per epoch cap
});

// Official QDCY genesis pinning (audit QD-01): indexers/clients accept a
// QDCY deploy only from this deployer carrying exactly the genesis
// parameters below, so the ticker cannot be squatted or re-parameterized
// (e.g. zero difficulty) by a front-runner. Configurable for testing via
// IndexerState({ genesisPins }) / QDECAY_OFFICIAL_DEPLOYER /
// QDECAY_DISABLE_GENESIS_PINNING=1 (test only, never mainnet).
export const OFFICIAL_DEPLOYER = '0xdAc3322Ad33dc5C6573005644A938041aa557dc2';

export function officialGenesisInscription() {
  return buildDeployInscription(DEFAULT_TOKEN);
}

export function defaultGenesisPins(deployer = OFFICIAL_DEPLOYER) {
  return {
    [DEFAULT_TOKEN.tick]: {
      deployer: String(deployer).toLowerCase(),
      inscription: officialGenesisInscription(),
    },
  };
}

/**
 * Validate a deploy inscription against genesis pins. Returns a rejection
 * reason string, or null when acceptable. Unpinned tickers are permissionless
 * (still subject to strict parameter bounds in the parser); pinned tickers
 * require the exact deployer and exact genesis inscription, field for field.
 */
export function genesisPinViolation(inscription, from, pins) {
  const pin = pins?.[inscription?.tick];
  if (!pin) return null;
  if (String(from).toLowerCase() !== String(pin.deployer).toLowerCase()) {
    return 'genesis pinning: deployer is not the official deployer';
  }
  const expected = pin.inscription;
  const actualKeys = Object.keys(inscription).sort();
  const expectedKeys = Object.keys(expected).sort();
  if (actualKeys.join(',') !== expectedKeys.join(',')) {
    return 'genesis pinning: deploy fields differ from official genesis';
  }
  for (const key of expectedKeys) {
    if (String(inscription[key]) !== String(expected[key])) {
      return `genesis pinning: ${key} differs from official genesis`;
    }
  }
  return null;
}

export function encodeInscription(obj) {
  return 'data:,' + JSON.stringify(obj);
}

export function inscriptionToCalldataHex(obj) {
  return '0x' + Buffer.from(encodeInscription(obj), 'utf8').toString('hex');
}

export function calldataHexToText(hex) {
  if (typeof hex !== 'string' || !hex.startsWith('0x')) return null;
  const body = hex.slice(2);
  if (body.length % 2 !== 0 || /[^0-9a-fA-F]/.test(body)) return null;
  return Buffer.from(body, 'hex').toString('utf8');
}

const TICK_RE = /^[A-Z0-9]{2,12}$/;
const UINT_RE = /^(0|[1-9][0-9]*)$/;
export const TRANCHE_ID_RE = /^tr_[0-9a-f]{64}$/;
export const LISTING_ID_RE = /^lst_[0-9a-f]{64}$/;
export const DEPOSIT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function isUintString(v) {
  return typeof v === 'string' && UINT_RE.test(v);
}

function isNonNegativeInt(v) {
  return Number.isSafeInteger(v) && v >= 0;
}

/**
 * Parse and shape-validate an inscription from calldata text.
 * Returns the object, or null when it is not a well-formed QDECAY inscription.
 * Semantic rules (supply, balances, proof, drift) are enforced by the indexer.
 */
export function parseInscriptionText(text) {
  if (typeof text !== 'string' || !text.startsWith('data:,')) return null;
  let obj;
  try {
    obj = JSON.parse(text.slice('data:,'.length));
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  if (obj.p !== PROTOCOL_ID) return null;
  if (typeof obj.tick !== 'string' || !TICK_RE.test(obj.tick)) return null;

  if (obj.op === 'deploy') {
    // Strict parameter bounds (audit QD-01): no zero/degenerate difficulty,
    // no unknown fields, every issuance parameter range-checked.
    const DEPLOY_FIELDS = new Set([
      'p', 'op', 'tick', 'max', 'lim', 'proof', 'drift', 'delay', 'subs',
      'ppm', 'ppmCurve', 'bits', 'curve', 'decay', 'epoch', 'target',
      'window', 'ppmMin', 'ppmMax', 'fomoRate', 'fomoCap', 'burnRate', 'decayDelay', 'mintDelay',
      'burnBase', 'burnSlope', 'burnCap',
    ]);
    if (Object.keys(obj).some((k) => !DEPLOY_FIELDS.has(k))) return null;
    if (!isUintString(obj.max) || BigInt(obj.max) === 0n) return null;
    if (BigInt(obj.max) > 10n ** 15n) return null;
    if (!isUintString(obj.lim) || BigInt(obj.lim) === 0n) return null;
    if (BigInt(obj.lim) > BigInt(obj.max)) return null;
    // Proof type defaults to sha256 for pre-quantum deploy inscriptions.
    const proof = obj.proof ?? 'sha256';
    if (!PROOF_TYPES.includes(proof)) return null;
    for (const field of ['drift', 'delay', 'subs']) {
      if (!isNonNegativeInt(obj[field])) return null;
    }
    if (obj.subs < 1 || obj.subs > 512) return null;
    if (obj.drift < 1 || obj.drift > 1000 || obj.delay > obj.drift) return null;
    if (proof === 'quantum') {
      if (!isNonNegativeInt(obj.ppm) || obj.ppm < 1 || obj.ppm > 1000000) return null;
      if (!isNonNegativeInt(obj.ppmCurve) || obj.ppmCurve > 1000000) return null;
      if (obj.ppm + obj.ppmCurve > 1000000) return null;
      if (obj.bits !== undefined || obj.curve !== undefined) return null;
    } else {
      if (!isNonNegativeInt(obj.bits) || obj.bits < 1 || obj.bits > 64) return null;
      if (!isNonNegativeInt(obj.curve) || obj.curve > 32) return null;
      if (obj.bits + obj.curve > 64) return null;
      if (obj.ppm !== undefined || obj.ppmCurve !== undefined) return null;
    }
    // Optional decay + dynamic-difficulty parameters. Absent on legacy
    // deploys, which then have no decay and no dynamic adjustment.
    if (obj.decay !== undefined && (!isUintString(obj.decay) || BigInt(obj.decay) > 10n ** 15n)) return null;
    if (obj.decayDelay !== undefined && (!isNonNegativeInt(obj.decayDelay) || obj.decayDelay > 2592000)) return null;
    if (obj.mintDelay !== undefined && (!isNonNegativeInt(obj.mintDelay) || obj.mintDelay > 2592000)) return null;
    if (obj.epoch !== undefined && (!isNonNegativeInt(obj.epoch) || obj.epoch < 1 || obj.epoch > 10000)) return null;
    if (obj.target !== undefined && (!isNonNegativeInt(obj.target) || obj.target < 1 || obj.target > 100000)) return null;
    if (obj.window !== undefined && (!isNonNegativeInt(obj.window) || obj.window < 1 || obj.window > 100)) return null;
    if (obj.ppmMin !== undefined && (!isNonNegativeInt(obj.ppmMin) || obj.ppmMin < 1 || obj.ppmMin > 1000000)) return null;
    if (obj.ppmMax !== undefined && (!isNonNegativeInt(obj.ppmMax) || obj.ppmMax < 1 || obj.ppmMax > 1000000)) return null;
    if (obj.ppmMin !== undefined && obj.ppmMax !== undefined && obj.ppmMin > obj.ppmMax) return null;
    if (proof === 'quantum') {
      // Base difficulty must sit inside the dynamic bounds, and the supply
      // curve must not be clamped away by ppmMax.
      if (obj.ppmMin !== undefined && obj.ppm < obj.ppmMin) return null;
      if (obj.ppmMax !== undefined && obj.ppm + obj.ppmCurve > obj.ppmMax) return null;
    }
    // Optional FOMO-decay parameters. Absent on legacy deploys, which then
    // have time decay only and never burn activity decay.
    if (obj.fomoRate !== undefined && (!isNonNegativeInt(obj.fomoRate) || obj.fomoRate < 1 || obj.fomoRate > 1000000)) return null;
    if (obj.fomoCap !== undefined && (!isNonNegativeInt(obj.fomoCap) || obj.fomoCap < 1 || obj.fomoCap > 20000)) return null;
    if (obj.burnRate !== undefined && (!isNonNegativeInt(obj.burnRate) || obj.burnRate < 1 || obj.burnRate > 1000000)) return null;
    for (const field of ['burnBase', 'burnSlope', 'burnCap']) {
      if (obj[field] !== undefined && (!isNonNegativeInt(obj[field]) || obj[field] > 10000)) return null;
    }
    if (obj.burnBase !== undefined && obj.burnCap !== undefined && obj.burnBase > obj.burnCap) return null;
    return obj;
  }

  if (obj.op === 'mint') {
    if (!isUintString(obj.amt) || BigInt(obj.amt) === 0n) return null;
    if (!isNonNegativeInt(obj.anchor)) return null;
    if (typeof obj.ah !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(obj.ah)) return null;
    if (!Array.isArray(obj.qn) || obj.qn.length < 1 || obj.qn.length > 512) return null;
    if (!obj.qn.every(isNonNegativeInt)) return null;
    if (new Set(obj.qn).size !== obj.qn.length) return null;
    // Optional declared proof type; indexer checks it matches the token.
    if (obj.pf !== undefined && !PROOF_TYPES.includes(obj.pf)) return null;
    return obj;
  }

  if (obj.op === 'transfer') {
    if (!isUintString(obj.amt) || BigInt(obj.amt) === 0n) return null;
    if (!isAddress(obj.to)) return null;
    return obj;
  }

  if (obj.op === 'checkpoint') {
    if (!isNonNegativeInt(obj.height)) return null;
    if (typeof obj.root !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(obj.root)) return null;
    return obj;
  }

  if (obj.op === 'split') {
    if (!Array.isArray(obj.amts) || obj.amts.length < 1 || obj.amts.length > 100) return null;
    if (!obj.amts.every((amt) => isUintString(amt) && BigInt(amt) > 0n)) return null;
    return obj;
  }

  if (obj.op === 'merge') {
    if (!Array.isArray(obj.ids) || obj.ids.length < 1 || obj.ids.length > 100) return null;
    if (!obj.ids.every((id) => typeof id === 'string' && TRANCHE_ID_RE.test(id))) return null;
    if (new Set(obj.ids).size !== obj.ids.length) return null;
    return obj;
  }

  if (obj.op === 'transfer-tranche') {
    if (typeof obj.id !== 'string' || !TRANCHE_ID_RE.test(obj.id)) return null;
    if (!isAddress(obj.to)) return null;
    return obj;
  }

  if (obj.op === 'deposit') {
    if (typeof obj.dep !== 'string' || !DEPOSIT_ID_RE.test(obj.dep)) return null;
    if (!isAddress(obj.to)) return null;
    const hasAmt = obj.amt !== undefined;
    const hasTranche = obj.tranche !== undefined;
    if (hasAmt === hasTranche) return null; // exactly one funding source
    if (hasAmt && (!isUintString(obj.amt) || BigInt(obj.amt) === 0n)) return null;
    if (hasTranche && (typeof obj.tranche !== 'string' || !TRANCHE_ID_RE.test(obj.tranche))) return null;
    return obj;
  }

  if (obj.op === 'redeem-release') {
    // Custody releases a locked bridge deposit to a recipient. `dep` is the
    // original deposit id; `rid` is a unique redeem id (replay protection,
    // e.g. derived from the wrapper burn event nonce).
    if (typeof obj.dep !== 'string' || !DEPOSIT_ID_RE.test(obj.dep)) return null;
    if (typeof obj.rid !== 'string' || !DEPOSIT_ID_RE.test(obj.rid)) return null;
    if (!isAddress(obj.to)) return null;
    return obj;
  }

  if (obj.op === 'list') {
    // Custodial market listing: lock fungible amount or one tranche to the
    // market custody address at a total ETH price (wei). Listing id is
    // derived from the list tx hash (see listingIdFor).
    if (!isAddress(obj.to)) return null;
    if (!isUintString(obj.price) || BigInt(obj.price) === 0n) return null;
    const hasAmt = obj.amt !== undefined;
    const hasTranche = obj.tranche !== undefined;
    if (hasAmt === hasTranche) return null;
    if (hasAmt && (!isUintString(obj.amt) || BigInt(obj.amt) === 0n)) return null;
    if (hasTranche && (typeof obj.tranche !== 'string' || !TRANCHE_ID_RE.test(obj.tranche))) return null;
    if (obj.exp !== undefined && !isNonNegativeInt(obj.exp)) return null;
    return obj;
  }

  if (obj.op === 'cancel-list') {
    if (typeof obj.listing !== 'string' || !LISTING_ID_RE.test(obj.listing)) return null;
    return obj;
  }

  if (obj.op === 'buy') {
    if (typeof obj.listing !== 'string' || !LISTING_ID_RE.test(obj.listing)) return null;
    if (typeof obj.pay !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(obj.pay)) return null;
    return obj;
  }

  return null;
}

export function parseInscriptionCalldata(hex) {
  const text = calldataHexToText(hex);
  return text === null ? null : parseInscriptionText(text);
}

/**
 * Difficulty in leading-zero-bits for the next mint, given supply minted so far.
 * bits = base + floor(curve * frac^2), frac = minted / max.
 * Quadratic curve: gentle early, steep near exhaustion.
 */
export function difficultyBits(minted, token) {
  const max = BigInt(token.max);
  const done = BigInt(minted);
  if (max === 0n) return token.bits + token.curve;
  const frac = Number(done) / Number(max);
  const extra = Math.floor(token.curve * frac * frac);
  return token.bits + Math.min(token.curve, extra);
}

/** Expected hashes to find one sub-proof at the given difficulty. */
export function expectedTriesPerSubProof(bits) {
  return 2 ** bits;
}

/**
 * Quantum difficulty: peak-probability threshold (ppm) for the next mint.
 * Piecewise-steep in minted fraction. Defaults: 135,000 ppm at 0% minted,
 * ~160,000 at 10%, ~178,000 at 50%, ~194,000 at 90%, 200,000 at 100%
 * (before dynamic adjustment).
 */
// Steep progress curve (user-set 2026-12-09): share of ppmCurve reached at
// each minted fraction. With defaults (135k base + 65k curve) expected time
// per lot on a ~150k eval/s GPU: start ~30s, 10% ~1.5m, 30% ~3m, 50% ~4.5m,
// 80% ~7m, 90% ~11m, 100% ~16m (tail-calibration estimates).
const PPM_CURVE_POINTS = [
  [0, 0], [0.1, 0.385], [0.3, 0.554], [0.5, 0.662],
  [0.8, 0.785], [0.9, 0.908], [1, 1],
];
export function difficultyPpm(minted, token) {
  const max = BigInt(token.max);
  const done = BigInt(minted);
  const base = token.ppm ?? DEFAULT_TOKEN.ppm;
  const curve = token.ppmCurve ?? DEFAULT_TOKEN.ppmCurve;
  if (max === 0n) return base + curve;
  const frac = Math.min(1, Math.max(0, Number(done) / Number(max)));
  for (let i = 1; i < PPM_CURVE_POINTS.length; i++) {
    const [x1, y1] = PPM_CURVE_POINTS[i];
    if (frac <= x1) {
      const [x0, y0] = PPM_CURVE_POINTS[i - 1];
      const share = y0 + ((y1 - y0) * (frac - x0)) / (x1 - x0);
      return base + Math.min(curve, Math.floor(curve * share));
    }
  }
  return base + curve;
}

/** Effective proof type of a token record (legacy records are sha256). */
export function tokenProofType(token) {
  return token?.proof ?? 'sha256';
}

/**
 * Raw decayed unminted quota at a block timestamp (seconds), before capping
 * against what is still unminted. Linear from the deploy block timestamp,
 * no grace period, integer math:
 *   rawDecayed = floor(max(0, atTs - deployTs) * decayPerHour / 3600)
 * Legacy tokens without decay parameters (or without a deploy timestamp)
 * decay nothing.
 */
export function rawDecayedQuota(token, atTimestamp) {
  const perHour = BigInt(token?.decayPerHour ?? token?.decay ?? 0);
  const deployTs = token?.deployTimestamp;
  if (perHour === 0n || deployTs === null || deployTs === undefined) return 0n;
  if (atTimestamp === null || atTimestamp === undefined) return 0n;
  const delay = token?.decayDelay ?? 0;
  const elapsed = BigInt(Math.max(0, Math.floor(atTimestamp) - Math.floor(deployTs) - delay));
  return (elapsed * perHour) / 3600n;
}

function activityDecayedOf(token) {
  const value = token?.activityDecayed ?? 0n;
  return typeof value === 'bigint' ? value : BigInt(value);
}

/**
 * Rolling mint-rate window shared by dynamic difficulty and FOMO decay.
 * For a mint in block B, only *completed* previous epochs count:
 *   epoch         = floor((B - deployBlock) / epochBlocks)
 *   epochsElapsed = min(windowEpochs, epoch)
 *   windowLots    = lots minted in epochs [epoch-epochsElapsed, epoch-1]
 *   windowTarget  = targetLotsPerEpoch * epochsElapsed
 *   R (lots/hour) = windowLots * 300 / (epochBlocks * windowEpochs)
 * (300 blocks/hour nominal Ethereum pace; the denominator is the full
 * window length even in early epochs, so a first-epoch burst is measured
 * as lots minted in the trailing hour, not annualized from 6 minutes.)
 * Epoch 0 and legacy tokens
 * without epoch parameters have no window (R = 0). The current epoch's
 * mints never count toward its own rate, so every indexer that has applied
 * the same previous epochs derives the identical R and alpha.
 */
export function windowMintStats(token, blockNumber) {
  const hasEpochParams =
    token?.epochBlocks !== undefined && token?.epochBlocks !== null ||
    token?.epoch !== undefined && token?.epoch !== null;
  if (!hasEpochParams || blockNumber === null || blockNumber === undefined) {
    return {
      epoch: 0, prevEpochLots: null, windowLots: null, windowTarget: null,
      epochsElapsed: 0, rateNumerator: 0, rateDenominator: 1,
      rollingRateMilli: 0,
    };
  }
  const epoch = epochIndex(token, blockNumber);
  if (epoch === 0) {
    return {
      epoch, prevEpochLots: null, windowLots: null, windowTarget: null,
      epochsElapsed: 0, rateNumerator: 0, rateDenominator: 1,
      rollingRateMilli: 0,
    };
  }
  const epochBlocks = token.epochBlocks ?? token.epoch;
  const target = token.targetLotsPerEpoch ?? token.target ?? DEFAULT_TOKEN.targetLotsPerEpoch;
  const window = token.windowEpochs ?? token.window ?? 1;
  const epochsElapsed = Math.min(window, epoch);
  // Metering is in milli-lots (fixed point): a half-lot mint (lim/2)
  // counts 500, a full lot 1000. epochMintMilliLots is authoritative;
  // legacy epochMints lot counts fall back at x1000.
  const milliOf = (e) => {
    const m = token.epochMintMilliLots?.[e] ?? token.epochMintMilliLots?.[String(e)];
    if (m !== undefined && m !== null) return Number(m);
    return Number(token.epochMints?.[e] ?? token.epochMints?.[String(e)] ?? 0) * 1000;
  };
  const prevEpochMilliLots = milliOf(epoch - 1);
  let windowMilliLots = 0;
  for (let e = epoch - epochsElapsed; e < epoch; e++) windowMilliLots += milliOf(e);
  const rateNumerator = windowMilliLots * 300;
  const rateDenominator = epochBlocks * window * 1000;
  return {
    epoch,
    prevEpochLots: prevEpochMilliLots / 1000,
    prevEpochMilliLots,
    windowMilliLots,
    windowLots: windowMilliLots / 1000,
    windowTarget: target * epochsElapsed,
    epochsElapsed,
    rateNumerator,
    rateDenominator,
    rollingRateMilli: Math.floor((rateNumerator * 1000) / rateDenominator),
  };
}

/**
 * FOMO activity-decay multiplier alpha x1000, tiered by rolling rate R
 * (lots/hour over previous window; dynamic: tier rises/falls with R):
 *   R <= 200: 0 | R > 200: 0.2 (burn 20k per 100k lot)
 *   R > 300: 0.3 (30k) | R > 400: 0.5 (50k) | R > 500: 0.8 (80k)
 * Legacy deploys without fomoRate/fomoCap fields have alpha = 0 forever.
 */
export function fomoAlpha(token, blockNumber) {
  const fomoRate = token?.fomoRate;
  const capMilli = token?.fomoAlphaCapMilli ?? token?.fomoCap;
  const stats = windowMintStats(token, blockNumber);
  if (
    fomoRate === null || fomoRate === undefined ||
    capMilli === null || capMilli === undefined ||
    stats.windowLots === null || stats.windowLots === 0
  ) {
    return { alphaMilli: 0, ...stats };
  }
  const r = stats.rollingRateMilli; // lots/hour x1000
  let alphaMilli = 0;
  if (r > 500000) alphaMilli = 800;
  else if (r > 400000) alphaMilli = 500;
  else if (r > 300000) alphaMilli = 300;
  else if (r > 200000) alphaMilli = 200;
  return { alphaMilli: Math.min(capMilli, alphaMilli), ...stats };
}

/** Activity quota burned by one mint: floor(amt * alphaMilli / 1000). */
export function activityDecayForMint(token, amt, blockNumber) {
  const { alphaMilli } = fomoAlpha(token, blockNumber);
  return (BigInt(amt) * BigInt(alphaMilli)) / 1000n;
}

/**
 * Extreme-FOMO epoch quota burn rate in basis points of remaining quota,
 * for the epoch containing `blockNumber`, from the same rolling window:
 *   R <= burnRate: 0
 *   R >  burnRate: min(burnCapBps,
 *                      burnBaseBps + floor(burnSlopeBps * log2(R / burnRate)))
 * Defaults: 5% at 1600 lots/hour, 22% at 3200, 39% at 6400, 56% at 12800,
 * 60% cap from ~15,000 lots/hour. Fixed-point log2 as in fomoAlpha.
 * Legacy deploys without burn fields never epoch-burn.
 */
export function epochBurnBps(token, blockNumber) {
  const burnRate = token?.fomoBurnRate ?? token?.burnRate;
  const baseBps = token?.fomoBurnBaseBps ?? token?.burnBase;
  const slopeBps = token?.fomoBurnSlopeBps ?? token?.burnSlope;
  const capBps = token?.fomoBurnCapBps ?? token?.burnCap;
  const stats = windowMintStats(token, blockNumber);
  if (
    burnRate === null || burnRate === undefined ||
    baseBps === null || baseBps === undefined ||
    slopeBps === null || slopeBps === undefined ||
    capBps === null || capBps === undefined ||
    stats.windowLots === null || stats.windowLots === 0
  ) {
    return { burnBps: 0, ...stats };
  }
  const diffFixed =
    log2Fixed(stats.rateNumerator) -
    log2Fixed(stats.rateDenominator * burnRate);
  if (diffFixed <= 0) return { burnBps: 0, ...stats };
  const raw = baseBps + Math.floor((slopeBps * diffFixed) / 65536);
  return { burnBps: Math.max(0, Math.min(capBps, raw)), ...stats };
}

/**
 * Decay accounting breakdown at a block timestamp. Activity decay is
 * historical (already burned by past mints) so it is capped first; time
 * decay fills only what is left:
 *   activityDecayed = min(cumulativeActivityDecayed, max - minted)
 *   epochBurned     = min(cumulativeEpochBurned, max - minted - activityDecayed)
 *   timeDecayed     = min(rawTimeDecayed,
 *                         max - minted - activityDecayed - epochBurned)
 *   totalDecayed    = activityDecayed + epochBurned + timeDecayed
 *   remaining       = max - minted - totalDecayed
 * so minted + totalDecayed + remaining == max at all times.
 */
export function decayBreakdown(token, minted, atTimestamp) {
  const max = BigInt(token.max);
  const done = BigInt(minted);
  const unminted = max > done ? max - done : 0n;
  const cumulativeActivity = activityDecayedOf(token);
  const activityDecayed = cumulativeActivity > unminted ? unminted : cumulativeActivity;
  const cumulativeEpochBurned =
    typeof token?.epochBurned === 'bigint'
      ? token.epochBurned
      : BigInt(token?.epochBurned ?? 0);
  const epochRoom = unminted - activityDecayed;
  const epochBurned = cumulativeEpochBurned > epochRoom ? epochRoom : cumulativeEpochBurned;
  const rawTimeDecayed = rawDecayedQuota(token, atTimestamp);
  const timeRoom = epochRoom - epochBurned;
  const timeDecayed = rawTimeDecayed > timeRoom ? timeRoom : rawTimeDecayed;
  const totalDecayed = activityDecayed + epochBurned + timeDecayed;
  return {
    timeDecayed,
    activityDecayed,
    epochBurned,
    totalDecayed,
    rawTimeDecayed,
    cumulativeActivityDecayed: cumulativeActivity,
    cumulativeEpochBurned,
    remaining: unminted - totalDecayed,
  };
}

/** Total decayed quota (time + activity), capped for accounting. */
export function decayedQuota(token, minted, atTimestamp) {
  return decayBreakdown(token, minted, atTimestamp).totalDecayed;
}

/** Remaining mintable quota at a block timestamp. Never negative. */
export function remainingMintable(token, minted, atTimestamp) {
  return decayBreakdown(token, minted, atTimestamp).remaining;
}

/**
 * Largest mint amount (<= lim) whose amount plus its own activity decay
 * fits the remaining quota:
 *   amt + floor(amt * alphaMilli / 1000) <= remaining
 * Near exhaustion this is the final partial mint; because amounts are
 * integers, at most a couple of units can be stranded (e.g. alpha = 10
 * consumes 11 units of quota per unit minted, stranding < 11 units).
 */
export function maxMintAmount(token, minted, atTimestamp, blockNumber) {
  const remaining = remainingMintable(token, minted, atTimestamp);
  const lim = BigInt(token.lim);
  if (remaining === 0n) return 0n;
  const { alphaMilli } = fomoAlpha(token, blockNumber);
  if (alphaMilli === 0) return remaining < lim ? remaining : lim;
  let amt = (remaining * 1000n) / BigInt(1000 + alphaMilli);
  if (amt > lim) amt = lim;
  const fits = (a) => a + (a * BigInt(alphaMilli)) / 1000n <= remaining;
  while (amt < lim && fits(amt + 1n)) amt += 1n;
  while (amt > 0n && !fits(amt)) amt -= 1n;
  return amt;
}

/**
 * Allowed mint amounts: half-lot (lim/2) or full lot (lim) only.
 * The final partial mint below half-lot is allowed when the remaining
 * quota (net of its own activity decay) is below half a lot.
 */
export function allowedMintAmounts(token) {
  const lim = BigInt(token.lim);
  const half = lim / 2n;
  return half > 0n && half < lim ? [half, lim] : [lim];
}
export function isAllowedMintAmount(token, amt, minted, atTimestamp, blockNumber) {
  const amount = BigInt(amt);
  const allowed = allowedMintAmounts(token);
  if (allowed.includes(amount)) return true;
  const half = allowed[0];
  const maxAmt = maxMintAmount(token, minted, atTimestamp, blockNumber);
  return maxAmt > 0n && maxAmt < half && amount === maxAmt;
}
/** Milli-lots metered by a mint amount (full lot = 1000, half = 500). */
export function mintMilliLots(token, amt) {
  const lim = BigInt(token.lim);
  if (lim === 0n) return 0;
  return Number((BigInt(amt) * 1000n) / lim);
}

/**
 * Effective final-supply estimate assuming minting continues at the target
 * pace racing the decay. At target pace R == fomoRate, so alpha = 0 and
 * this is the normal-regime estimate:
 *   additional = remaining * mintRate / (mintRate + decayRate)
 * With defaults (200 lots/hour = 20,000,000/h mint pace vs 21,000,000/h
 * decay) about 48.8% of the remaining quota is expected to be minted.
 * When a block number in the FOMO regime is supplied, the current alpha
 * adds alpha * mintRate to the burn rate. Integer math.
 */
export function effectiveFinalSupplyEstimate(token, minted, atTimestamp, blockNumber = null) {
  const done = BigInt(minted);
  const remaining = remainingMintable(token, done, atTimestamp);
  const decayRate = BigInt(token?.decayPerHour ?? token?.decay ?? 0);
  const { alphaMilli } = fomoAlpha(token, blockNumber);
  if (remaining === 0n || (decayRate === 0n && alphaMilli === 0)) return done + remaining;
  const epochBlocks = BigInt(
    token.epochBlocks ?? token.epoch ?? DEFAULT_TOKEN.epochBlocks
  );
  const mintRate =
    (BigInt(token.targetLotsPerEpoch ?? token.target ?? DEFAULT_TOKEN.targetLotsPerEpoch) *
      BigInt(token.lim) *
      300n) /
    epochBlocks;
  if (mintRate === 0n) return done;
  const burnRate = decayRate + (mintRate * BigInt(alphaMilli)) / 1000n;
  return done + (remaining * mintRate) / (mintRate + burnRate);
}

/** Epoch index of a block height, relative to the deploy block. */
export function epochIndex(token, blockNumber) {
  const epochBlocks = token?.epochBlocks ?? token?.epoch ?? DEFAULT_TOKEN.epochBlocks;
  const deployBlock = token?.deployBlock ?? 0;
  if (!epochBlocks || blockNumber === null || blockNumber === undefined) return 0;
  return Math.max(0, Math.floor((blockNumber - deployBlock) / epochBlocks));
}

/**
 * Deterministic integer floor(log2(n) * 65536) for n >= 1, using only
 * integer arithmetic so every indexer computes the identical value.
 */
export function log2Fixed(n) {
  // BigInt-safe (audit QD-07): accepts safe-integer numbers and BigInts of
  // any size; exponent from bit length, fraction by integer squaring.
  let value;
  if (typeof n === 'bigint') value = n;
  else if (Number.isSafeInteger(n)) value = BigInt(n);
  else throw new Error('log2Fixed needs a positive integer');
  if (value < 1n) throw new Error('log2Fixed needs a positive integer');
  if (value === 1n) return 0;
  const e = value.toString(2).length - 1; // floor(log2(value))
  // x = (value / 2^e) * 2^32, in [2^32, 2^33)
  let x = (value << 32n) >> BigInt(e);
  let frac = 0;
  for (let i = 0; i < 16; i++) {
    x = (x * x) >> 32n; // square, still scaled by 2^32
    frac <<= 1;
    if (x >= 1n << 33n) {
      x >>= 1n;
      frac |= 1;
    }
  }
  return e * 65536 + frac;
}

export const DYNAMIC_ADJUSTMENT_MIN = 0;
export const DYNAMIC_ADJUSTMENT_CAP = 24000;
export const DYNAMIC_ADJUSTMENT_SCALE = 8000;

/**
 * Dynamic-difficulty adjustment (ppm) for a mint in `blockNumber`, based on
 * how many lots were minted in the rolling window of previous epochs vs the
 * window target (defaults: last 10 epochs of 30 blocks ≈ 1 hour vs 200 lots):
 *   windowLots   = sum of epochMints[epoch-window .. epoch-1]
 *   windowTarget = targetLotsPerEpoch * min(window, epoch)
 *   adj = clamp(floor(8000 * log2((windowLots+1) / (windowTarget+1))),
 *               0, +24000)
 * The adjustment never eases difficulty below the supply curve (floor 0);
 * at the calibrated tail slope (~5.9e-5 ln-tries per ppm) the +24,000 cap
 * multiplies expected work by roughly 4x, i.e. ~30s/lot at base becomes
 * ~2 minutes/lot for an RTX 4070-class miner when crowded, before the
 * supply curve adds more late in the mint. Short 30-block epochs mean a
 * first-epoch burst is corrected within ~6 minutes instead of an hour.
 * Epoch 0 and legacy tokens without epoch parameters get no adjustment;
 * legacy tokens with epoch parameters but no window use window = 1
 * (previous epoch only). `token.epochMints` maps epoch index -> lot count.
 */
export function dynamicAdjustmentPpm(token, blockNumber) {
  const stats = windowMintStats(token, blockNumber);
  if (stats.windowLots === null) {
    return { adjustment: 0, epoch: stats.epoch, prevEpochLots: null, windowLots: null, windowTarget: null, rollingRateMilli: 0 };
  }
  const diff = log2Fixed((stats.windowMilliLots ?? stats.windowLots * 1000) + 1000)
    - log2Fixed((stats.windowTarget + 1) * 1000);
  const raw = Math.floor((DYNAMIC_ADJUSTMENT_SCALE * diff) / 65536);
  const adjustment = Math.max(
    DYNAMIC_ADJUSTMENT_MIN,
    Math.min(DYNAMIC_ADJUSTMENT_CAP, raw)
  );
  return {
    adjustment,
    epoch: stats.epoch,
    prevEpochLots: stats.prevEpochLots,
    windowLots: stats.windowLots,
    windowTarget: stats.windowTarget,
    rollingRateMilli: stats.rollingRateMilli,
  };
}

/**
 * Required quantum ppm for a mint: supply curve + dynamic adjustment,
 * clamped to [ppmMin, ppmMax] when the token carries those bounds.
 */
export function requiredPpm(minted, token, blockNumber) {
  const curvePpm = difficultyPpm(minted, token);
  const { adjustment, epoch, prevEpochLots, windowLots, windowTarget, rollingRateMilli } =
    dynamicAdjustmentPpm(token, blockNumber);
  let ppm = curvePpm + adjustment;
  const ppmMin = token?.ppmMin;
  const ppmMax = token?.ppmMax;
  if (ppmMin !== null && ppmMin !== undefined) ppm = Math.max(ppmMin, ppm);
  if (ppmMax !== null && ppmMax !== undefined) ppm = Math.min(ppmMax, ppm);
  ppm = Math.max(1, ppm); // difficulty can never clamp to zero (QD-01)
  return { ppm, curvePpm, adjustment, epoch, prevEpochLots, windowLots, windowTarget, rollingRateMilli };
}

export function leadingZeroBits(buffer) {
  let count = 0;
  for (const byte of buffer) {
    if (byte === 0) {
      count += 8;
      continue;
    }
    count += Math.clz32(byte) - 24;
    break;
  }
  return count;
}

/**
 * Canonical sub-proof preimage. Binds the proof to chain, token, amount,
 * miner address, anchor block (height + hash), transaction nonce, and the
 * sub-proof index, so a proof cannot be replayed by another miner, on
 * another anchor, or for a different amount.
 */
export function subProofPreimage(ctx, subIndex, qnonce) {
  return [
    'qdecay:v1',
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

export function subProofHash(ctx, subIndex, qnonce) {
  return cryptoHash('sha256', subProofPreimage(ctx, subIndex, qnonce), 'buffer');
}

export function checkSubProof(ctx, subIndex, qnonce, bits) {
  return leadingZeroBits(subProofHash(ctx, subIndex, qnonce)) >= bits;
}

/**
 * Verify a full mint proof: exactly `subs` distinct qnonces, each meeting the
 * difficulty for its sub-proof index.
 */
export function verifyMintProof(ctx, qnonces, bits, subs) {
  if (!Array.isArray(qnonces) || qnonces.length !== subs) return false;
  if (new Set(qnonces).size !== qnonces.length) return false;
  for (let i = 0; i < subs; i++) {
    if (!checkSubProof(ctx, i, qnonces[i], bits)) return false;
  }
  return true;
}

/**
 * Verify a mint proof against a token's proof type and current difficulty.
 * Returns { valid, proof, bits?, ppm?, peaks? }.
 */
export function verifyMintProofForToken(ctx, qnonces, token, mintedBefore, { blockNumber } = {}) {
  const proof = tokenProofType(token);
  if (proof === 'quantum') {
    const { ppm, curvePpm, adjustment, epoch, prevEpochLots, windowLots, windowTarget, rollingRateMilli } =
      requiredPpm(mintedBefore, token, blockNumber);
    const { valid, peaks } = verifyQuantumMintProof(ctx, qnonces, ppm, token.subs);
    return {
      valid, proof, ppm, curvePpm, adjustment, epoch, prevEpochLots,
      windowLots, windowTarget, rollingRateMilli, peaks,
    };
  }
  const bits = difficultyBits(mintedBefore, token);
  return { valid: verifyMintProof(ctx, qnonces, bits, token.subs), proof, bits };
}

export function buildDeployInscription(token = DEFAULT_TOKEN) {
  const proof = token.proof ?? (token.ppm !== undefined ? 'quantum' : 'sha256');
  const base = {
    p: PROTOCOL_ID,
    op: 'deploy',
    tick: token.tick,
    max: String(token.max),
    lim: String(token.lim),
    proof,
    drift: token.drift,
    delay: token.delay,
    subs: token.subs,
  };
  if (proof === 'quantum') {
    base.ppm = token.ppm ?? DEFAULT_TOKEN.ppm;
    base.ppmCurve = token.ppmCurve ?? DEFAULT_TOKEN.ppmCurve;
  } else {
    base.bits = token.bits;
    base.curve = token.curve;
  }
  // Decay + dynamic-difficulty parameters, included when present on the
  // token config (defaults carry them; legacy configs may omit them).
  const decay = token.decayPerHour ?? token.decay;
  if (decay !== undefined && decay !== null) base.decay = String(decay);
  if (token.decayDelay !== undefined && token.decayDelay !== null) base.decayDelay = token.decayDelay;
  if (token.mintDelay !== undefined && token.mintDelay !== null) base.mintDelay = token.mintDelay;
  const epoch = token.epochBlocks ?? token.epoch;
  if (epoch !== undefined && epoch !== null) base.epoch = epoch;
  const target = token.targetLotsPerEpoch ?? token.target;
  if (target !== undefined && target !== null) base.target = target;
  const window = token.windowEpochs ?? token.window;
  if (window !== undefined && window !== null) base.window = window;
  if (token.ppmMin !== undefined && token.ppmMin !== null) base.ppmMin = token.ppmMin;
  if (token.ppmMax !== undefined && token.ppmMax !== null) base.ppmMax = token.ppmMax;
  if (token.fomoRate !== undefined && token.fomoRate !== null) base.fomoRate = token.fomoRate;
  const fomoCap = token.fomoAlphaCapMilli ?? token.fomoCap;
  if (fomoCap !== undefined && fomoCap !== null) base.fomoCap = fomoCap;
  const burnRate = token.fomoBurnRate ?? token.burnRate;
  if (burnRate !== undefined && burnRate !== null) base.burnRate = burnRate;
  const burnBase = token.fomoBurnBaseBps ?? token.burnBase;
  if (burnBase !== undefined && burnBase !== null) base.burnBase = burnBase;
  const burnSlope = token.fomoBurnSlopeBps ?? token.burnSlope;
  if (burnSlope !== undefined && burnSlope !== null) base.burnSlope = burnSlope;
  const burnCap = token.fomoBurnCapBps ?? token.burnCap;
  if (burnCap !== undefined && burnCap !== null) base.burnCap = burnCap;
  return base;
}

export function buildMintInscription({ tick, amt, anchor, anchorHash, qnonces, proof }) {
  const inscription = {
    p: PROTOCOL_ID,
    op: 'mint',
    tick,
    amt: String(amt),
    anchor,
    ah: String(anchorHash).toLowerCase(),
    qn: qnonces,
  };
  if (proof !== undefined) inscription.pf = proof;
  return inscription;
}

export function buildTransferInscription({ tick, amt, to }) {
  return { p: PROTOCOL_ID, op: 'transfer', tick, amt: String(amt), to };
}

export function buildCheckpointInscription({ tick, height, root }) {
  return {
    p: PROTOCOL_ID,
    op: 'checkpoint',
    tick,
    height,
    root: String(root).toLowerCase(),
  };
}

export function buildSplitInscription({ tick, amts }) {
  return { p: PROTOCOL_ID, op: 'split', tick, amts: amts.map(String) };
}

export function buildMergeInscription({ tick, ids }) {
  return { p: PROTOCOL_ID, op: 'merge', tick, ids: [...ids] };
}

export function buildTransferTrancheInscription({ tick, id, to }) {
  return { p: PROTOCOL_ID, op: 'transfer-tranche', tick, id, to };
}

export function buildDepositInscription({ tick, amt, tranche, to, dep }) {
  const inscription = { p: PROTOCOL_ID, op: 'deposit', tick, to, dep };
  if (tranche !== undefined && tranche !== null) inscription.tranche = tranche;
  else inscription.amt = String(amt);
  return inscription;
}

export function buildRedeemReleaseInscription({ tick, dep, rid, to }) {
  return { p: PROTOCOL_ID, op: 'redeem-release', tick, dep, rid, to };
}

/**
 * Deterministic tranche id for the `index`-th tranche created by a split
 * transaction: tr_ + sha256("qdecay:tranche|<chainId>|<tick>|<txHash
 * lowercase>|<index>"). Anyone who knows the split tx hash can recompute
 * the ids; a reorg that removes the split removes the tranches with it.
 */
export function trancheIdFor(chainId, tick, txHash, index) {
  const preimage = [
    'qdecay:tranche',
    String(chainId),
    tick,
    String(txHash).toLowerCase(),
    String(index),
  ].join('|');
  return 'tr_' + cryptoHash('sha256', preimage, 'hex');
}

export function buildListInscription({ tick, amt, tranche, priceWei, to, expiresBlock }) {
  const inscription = { p: PROTOCOL_ID, op: 'list', tick, price: String(priceWei), to };
  if (tranche !== undefined && tranche !== null) inscription.tranche = tranche;
  else inscription.amt = String(amt);
  if (expiresBlock !== undefined && expiresBlock !== null) inscription.exp = expiresBlock;
  return inscription;
}

export function buildCancelListInscription({ tick, listing }) {
  return { p: PROTOCOL_ID, op: 'cancel-list', tick, listing };
}

export function buildBuyInscription({ tick, listing, paymentTxHash }) {
  return {
    p: PROTOCOL_ID, op: 'buy', tick, listing,
    pay: String(paymentTxHash).toLowerCase(),
  };
}

/**
 * Deterministic listing id for a list transaction:
 * lst_ + sha256("qdecay:listing|<chainId>|<tick>|<txHash lowercase>").
 */
export function listingIdFor(chainId, tick, txHash) {
  const preimage = [
    'qdecay:listing',
    String(chainId),
    tick,
    String(txHash).toLowerCase(),
  ].join('|');
  return 'lst_' + cryptoHash('sha256', preimage, 'hex');
}

/**
 * Market ETH payment reference: the buyer sends ETH to the market custody
 * address with calldata = utf8("qdecay-market:<listingId>"), binding the
 * payment to exactly one listing so it cannot be replayed across listings
 * and a pending payment blocks cancellation.
 */
export function marketPaymentDataHex(listingId) {
  return '0x' + Buffer.from(`qdecay-market:${listingId}`, 'utf8').toString('hex');
}

export function parseMarketPaymentData(hex) {
  const text = calldataHexToText(hex);
  if (text === null) return null;
  const match = text.match(/^qdecay-market:(lst_[0-9a-f]{64})$/);
  return match ? match[1] : null;
}
