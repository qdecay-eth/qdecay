// Redeem watcher / relayer state machine (QD-11).
//
// TRUST MODEL — read before operating. WrappedQDCY is a same-chain
// custodial wrapper, not a trustless bridge:
//   * The wrapper contract trusts ONE attester address to mint against
//     inscription deposits. That address MUST be a multisig (see
//     QDECAY_ATTESTER_ADDRESS in .env.example); the contract cannot enforce
//     it. A compromised attester can mint unbacked wrapped tokens.
//   * Inscription value sits at a custody address. Only the custody key
//     (also multisig-controlled operationally) can submit the
//     redeem-release inscription that frees a locked deposit.
//   * burnToRedeem() only burns ERC-20 and emits Redeem(...). Nothing
//     on-chain releases the inscription automatically; this watcher is the
//     off-chain state machine that turns a confirmed Redeem event into
//     exactly one idempotent release plan for the custody operator.
// This module never holds keys and never broadcasts. It ingests Redeem
// events, deduplicates them, gates on confirmation depth, persists its
// state atomically, and plans the redeem-release inscription params. A
// human/multisig custody operator submits the planned inscription and
// then marks the record released. If the operator never acts, redeemers
// cannot recover inscription value — that liveness trust is inherent to
// the custodial design and must be disclosed as such.
//
// Deposit mapping: the Redeem event carries burner, recipient, amount and
// nonce, but NOT the original deposit id that redeem-release requires.
// The operator must supply the mapping via options.depositResolver(event)
// (returning a dep id string or a deposit record) or per-plan
// planRelease(key, { dep }). A plan without a mapped deposit is refused,
// never guessed.

import { existsSync, readFileSync } from 'node:fs';
import { buildRedeemReleaseInscription } from './protocol.js';
import { keccak256Hex } from './keccak.js';
import { writeJsonAtomic } from './atomic-file.js';

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const lower = (a) => String(a).toLowerCase();

export const REDEEM_EVENT_SIGNATURE =
  'Redeem(address,address,uint256,uint256,uint256)';

export function redeemEventTopic() {
  return keccak256Hex(REDEEM_EVENT_SIGNATURE);
}

/**
 * Deterministic redeem-release id. Derived from chain + wrapper nonce
 * only (not tx hash), so a reorg that re-includes the same burn under a
 * different tx hash still maps to the same rid, and the indexer's
 * consumed-rid set blocks any second release. One watcher instance /
 * persistence file per wrapper contract.
 */
export function deterministicRedeemId({ chainId, nonce }) {
  return `redeem-${chainId}-${nonce}`;
}

function validateEvent(event) {
  if (!event || typeof event !== 'object') throw new Error('redeem event required');
  const nonce = Number(event.nonce);
  if (!Number.isSafeInteger(nonce) || nonce < 0) {
    throw new Error(`redeem event nonce must be an integer >= 0, got ${event.nonce}`);
  }
  if (!ADDRESS_RE.test(event.burner ?? '')) {
    throw new Error(`redeem event burner invalid: ${event.burner}`);
  }
  if (!ADDRESS_RE.test(event.inscriptionRecipient ?? '')) {
    throw new Error(
      `redeem event inscriptionRecipient invalid: ${event.inscriptionRecipient}`
    );
  }
  let amount;
  try {
    amount = BigInt(event.inscriptionAmount);
  } catch {
    throw new Error(
      `redeem event inscriptionAmount invalid: ${event.inscriptionAmount}`
    );
  }
  if (amount <= 0n) throw new Error('redeem event inscriptionAmount must be > 0');
  if (!TX_HASH_RE.test(event.txHash ?? '')) {
    throw new Error(`redeem event txHash invalid: ${event.txHash}`);
  }
  const blockNumber = Number(event.blockNumber);
  if (!Number.isSafeInteger(blockNumber) || blockNumber < 0) {
    throw new Error(
      `redeem event blockNumber must be an integer >= 0, got ${event.blockNumber}`
    );
  }
  return {
    nonce,
    burner: lower(event.burner),
    inscriptionRecipient: lower(event.inscriptionRecipient),
    inscriptionAmount: amount.toString(),
    txHash: lower(event.txHash),
    blockNumber,
    dep: event.dep ?? event.depositId ?? null,
  };
}

export class RedeemWatcher {
  constructor({
    tick = 'QDCY',
    chainId = 1,
    confirmations = 12,
    file = null,
    wrapperAddress = null,
    custodyAddress = null,
    attesterAddress = null,
    depositResolver = null,
  } = {}) {
    if (!Number.isSafeInteger(chainId) || chainId <= 0) {
      throw new Error(`chainId must be a positive integer, got ${chainId}`);
    }
    if (!Number.isSafeInteger(confirmations) || confirmations < 0) {
      throw new Error(`confirmations must be an integer >= 0, got ${confirmations}`);
    }
    for (const [name, value] of [
      ['wrapperAddress', wrapperAddress],
      ['custodyAddress', custodyAddress],
      ['attesterAddress', attesterAddress],
    ]) {
      if (value !== null && !ADDRESS_RE.test(value)) {
        throw new Error(`${name} invalid: ${value}`);
      }
    }
    this.tick = String(tick).toUpperCase();
    this.chainId = chainId;
    this.confirmations = confirmations;
    this.file = file;
    this.wrapperAddress = wrapperAddress ? lower(wrapperAddress) : null;
    this.custodyAddress = custodyAddress ? lower(custodyAddress) : null;
    this.attesterAddress = attesterAddress ? lower(attesterAddress) : null;
    this.depositResolver = depositResolver;
    this.records = new Map(); // `${nonce}:${txHash}` -> record
    this.lastKnownBlock = null;
  }

  keyFor(nonce, txHash) {
    return `${nonce}:${lower(txHash)}`;
  }

  #persist() {
    if (this.file) this.saveToFile(this.file);
  }

  /**
   * Ingest one Redeem event {nonce,burner,inscriptionRecipient,
   * inscriptionAmount,txHash,blockNumber[,dep]}. Deduplicated by
   * nonce+txHash: re-ingesting the identical event returns
   * {duplicate:true} and changes nothing; the same key with different
   * fields is a conflict and throws (fail closed). New records start
   * 'pending' and advance to 'release-ready' once confirmation depth is
   * met (currentBlock - blockNumber >= confirmations, matching the
   * indexer's tip-confirmations target).
   */
  ingest(event, { currentBlock } = {}) {
    const normalized = validateEvent(event);
    const key = this.keyFor(normalized.nonce, normalized.txHash);
    const existing = this.records.get(key);
    if (existing) {
      const same =
        existing.burner === normalized.burner &&
        existing.inscriptionRecipient === normalized.inscriptionRecipient &&
        existing.inscriptionAmount === normalized.inscriptionAmount &&
        existing.blockNumber === normalized.blockNumber;
      if (!same) {
        throw new Error(`conflicting redeem event for ${key}; refusing to overwrite`);
      }
      if (currentBlock !== undefined) this.evaluate(currentBlock);
      return { record: { ...existing }, duplicate: true };
    }
    const record = {
      key,
      ...normalized,
      status: 'pending',
      rid: deterministicRedeemId({ chainId: this.chainId, nonce: normalized.nonce }),
      plan: null,
      releaseTxHash: null,
      releaseBlock: null,
      failureReason: null,
    };
    this.records.set(key, record);
    if (currentBlock !== undefined) this.evaluate(currentBlock);
    this.#persist();
    return { record: { ...record }, duplicate: false };
  }

  ingestMany(events, { currentBlock } = {}) {
    return events.map((event) => this.ingest(event, { currentBlock }));
  }

  /** Advance pending records whose confirmation depth is now met. */
  evaluate(currentBlock) {
    const tip = Number(currentBlock);
    if (!Number.isSafeInteger(tip) || tip < 0) {
      throw new Error(`currentBlock must be an integer >= 0, got ${currentBlock}`);
    }
    const previousTip = this.lastKnownBlock;
    this.lastKnownBlock = Math.max(this.lastKnownBlock ?? tip, tip);
    let changed = this.lastKnownBlock !== previousTip;
    for (const record of this.records.values()) {
      if (
        record.status === 'pending' &&
        tip - record.blockNumber >= this.confirmations
      ) {
        record.status = 'release-ready';
        changed = true;
      }
    }
    if (changed) this.#persist();
    return this.list();
  }

  get(key) {
    const record = this.records.get(key);
    return record ? { ...record } : null;
  }

  list(status = null) {
    return [...this.records.values()]
      .filter((record) => status === null || record.status === status)
      .sort((a, b) => a.nonce - b.nonce || a.blockNumber - b.blockNumber)
      .map((record) => ({ ...record }));
  }

  #resolveDeposit(record, depOverride) {
    let dep = depOverride ?? record.dep ?? null;
    let depositRecord = null;
    if (!dep && this.depositResolver) {
      const resolved = this.depositResolver({ ...record });
      if (typeof resolved === 'string') dep = resolved;
      else if (resolved && typeof resolved === 'object') {
        depositRecord = resolved;
        dep = resolved.dep ?? resolved.depositId ?? null;
      }
    }
    if (dep && depositRecord?.amt !== undefined &&
        BigInt(depositRecord.amt) !== BigInt(record.inscriptionAmount)) {
      throw new Error(
        `deposit ${dep} amount ${depositRecord.amt} != redeem amount ` +
          `${record.inscriptionAmount}; refusing to plan release`
      );
    }
    return dep;
  }

  /**
   * Idempotent release planning. Repeated calls return the same plan
   * (same dep, same deterministic rid, same inscription) — including
   * after a restart, because the plan is persisted. Returns
   * {ready:false, status, reason, inscription:null} while pending
   * (confirmations unmet) or when no deposit is mapped; a released
   * record returns its original plan with status 'released' and must
   * not be submitted again.
   */
  planRelease(key, { currentBlock, dep } = {}) {
    const record = this.records.get(key);
    if (!record) throw new Error(`unknown redeem record: ${key}`);
    if (currentBlock !== undefined) this.evaluate(currentBlock);
    if (record.status === 'failed') {
      return {
        ready: false,
        status: 'failed',
        key,
        rid: record.rid,
        dep: null,
        inscription: null,
        reason: record.failureReason ?? 'record failed',
      };
    }
    if (record.plan) {
      return {
        ready: record.status === 'release-ready',
        status: record.status,
        key,
        rid: record.rid,
        dep: record.plan.dep,
        inscription: { ...record.plan.inscription },
        amt: record.inscriptionAmount,
        to: record.inscriptionRecipient,
      };
    }
    if (record.status !== 'release-ready') {
      const tip = this.lastKnownBlock;
      return {
        ready: false,
        status: record.status,
        key,
        rid: record.rid,
        dep: null,
        inscription: null,
        reason:
          tip === null
            ? 'confirmation depth unknown (no currentBlock seen)'
            : `awaiting confirmations: ${Math.max(0, tip - record.blockNumber)}/` +
              `${this.confirmations}`,
      };
    }
    const resolvedDep = this.#resolveDeposit(record, dep);
    if (!resolvedDep) {
      return {
        ready: false,
        status: record.status,
        key,
        rid: record.rid,
        dep: null,
        inscription: null,
        reason: 'deposit mapping required (depositResolver or {dep})',
      };
    }
    const inscription = buildRedeemReleaseInscription({
      tick: this.tick,
      dep: resolvedDep,
      rid: record.rid,
      to: record.inscriptionRecipient,
    });
    record.dep = resolvedDep;
    record.plan = { dep: resolvedDep, rid: record.rid, inscription };
    this.#persist();
    return {
      ready: true,
      status: record.status,
      key,
      rid: record.rid,
      dep: resolvedDep,
      inscription: { ...inscription },
      amt: record.inscriptionAmount,
      to: record.inscriptionRecipient,
    };
  }

  /** Mark a release-ready record released. Idempotent once released. */
  markReleased(key, { releaseTxHash = null, blockNumber = null } = {}) {
    const record = this.records.get(key);
    if (!record) throw new Error(`unknown redeem record: ${key}`);
    if (record.status === 'released') return { ...record };
    if (record.status !== 'release-ready' || !record.plan) {
      throw new Error(
        `redeem ${key} is ${record.status} without a release plan; cannot mark released`
      );
    }
    if (releaseTxHash !== null && !TX_HASH_RE.test(releaseTxHash)) {
      throw new Error(`releaseTxHash invalid: ${releaseTxHash}`);
    }
    record.status = 'released';
    record.releaseTxHash = releaseTxHash ? lower(releaseTxHash) : null;
    record.releaseBlock = blockNumber;
    this.#persist();
    return { ...record };
  }

  /** Mark a pending/release-ready record failed. Released cannot fail. */
  markFailed(key, reason) {
    const record = this.records.get(key);
    if (!record) throw new Error(`unknown redeem record: ${key}`);
    if (record.status === 'released') {
      throw new Error(`redeem ${key} already released; cannot mark failed`);
    }
    if (record.status === 'failed') return { ...record };
    record.status = 'failed';
    record.failureReason = String(reason ?? 'failed');
    this.#persist();
    return { ...record };
  }

  toJSON() {
    return {
      version: 1,
      tick: this.tick,
      chainId: this.chainId,
      confirmations: this.confirmations,
      wrapperAddress: this.wrapperAddress,
      custodyAddress: this.custodyAddress,
      attesterAddress: this.attesterAddress,
      lastKnownBlock: this.lastKnownBlock,
      records: [...this.records.values()].map((record) => ({
        ...record,
        plan: record.plan
          ? { ...record.plan, inscription: { ...record.plan.inscription } }
          : null,
      })),
    };
  }

  static fromJSON(json, options = {}) {
    if (options.chainId !== undefined && json.chainId !== undefined &&
        Number(options.chainId) !== Number(json.chainId)) {
      throw new Error(
        `relayer state chainId ${json.chainId} != configured ${options.chainId}`
      );
    }
    const watcher = new RedeemWatcher({
      tick: options.tick ?? json.tick ?? 'QDCY',
      chainId: options.chainId ?? json.chainId ?? 1,
      confirmations: options.confirmations ?? json.confirmations ?? 12,
      file: options.file ?? null,
      wrapperAddress: options.wrapperAddress ?? json.wrapperAddress ?? null,
      custodyAddress: options.custodyAddress ?? json.custodyAddress ?? null,
      attesterAddress: options.attesterAddress ?? json.attesterAddress ?? null,
      depositResolver: options.depositResolver ?? null,
    });
    watcher.lastKnownBlock = json.lastKnownBlock ?? null;
    for (const record of json.records ?? []) {
      watcher.records.set(record.key, { ...record });
    }
    return watcher;
  }

  saveToFile(file = this.file) {
    if (!file) throw new Error('relayer persistence file not configured');
    writeJsonAtomic(file, this.toJSON());
  }

  /** Load persisted state, or start fresh when the file does not exist. */
  static loadFromFile(file, options = {}) {
    if (file && existsSync(file)) {
      return RedeemWatcher.fromJSON(JSON.parse(readFileSync(file, 'utf8')), {
        ...options,
        file,
      });
    }
    return new RedeemWatcher({ ...options, file });
  }
}

export function createRedeemWatcher(options) {
  return new RedeemWatcher(options);
}

/** Decode a WrappedQDCY Redeem log (no indexed params; 5 data words). */
export function decodeRedeemLog(log) {
  const topic = log?.topics?.[0];
  if (!topic || lower(topic) !== redeemEventTopic()) {
    throw new Error('log is not a WrappedQDCY Redeem event');
  }
  const body = String(log.data ?? '').replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{320}$/.test(body)) {
    throw new Error('Redeem log data must be 5 uint256 words');
  }
  const word = (i) => body.slice(i * 64, (i + 1) * 64);
  const address = (i) => '0x' + word(i).slice(24).toLowerCase();
  return {
    burner: address(0),
    inscriptionRecipient: address(1),
    inscriptionAmount: BigInt('0x' + word(2)).toString(),
    tokenAmount: BigInt('0x' + word(3)).toString(),
    nonce: Number(BigInt('0x' + word(4))),
    txHash: lower(log.transactionHash ?? ''),
    blockNumber:
      typeof log.blockNumber === 'string'
        ? Number(BigInt(log.blockNumber))
        : Number(log.blockNumber),
  };
}

/** Fetch Redeem events for a wrapper via eth_getLogs (mockable rpc). */
export async function fetchRedeemEvents({ rpc, wrapperAddress, fromBlock, toBlock }) {
  if (typeof rpc !== 'function') throw new Error('rpc function required');
  if (!ADDRESS_RE.test(wrapperAddress ?? '')) {
    throw new Error(`invalid wrapper address: ${wrapperAddress}`);
  }
  const toHexBlock = (n) => '0x' + BigInt(n).toString(16);
  const logs = await rpc('eth_getLogs', [
    {
      address: lower(wrapperAddress),
      topics: [redeemEventTopic()],
      fromBlock: toHexBlock(fromBlock),
      toBlock: toHexBlock(toBlock),
    },
  ]);
  return (logs ?? []).map((log) => decodeRedeemLog(log));
}
