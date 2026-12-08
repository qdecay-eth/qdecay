// QDECAY indexer: scans chain transactions, validates inscriptions,
// tracks balances, and serves a small HTTP API + dashboard.
// Storage is in-memory with optional JSON file persistence (zero deps).
//
// Credibility features:
// - Block journal with pre-block snapshots: chain reorganizations roll back
//   to the common ancestor and re-apply canonical blocks (default journal
//   depth 128 blocks, so reorgs up to that depth are handled).
// - Canonical state root (SHA-256) per token per applied block height, so
//   checkpoint inscriptions can be verified against the root at the height
//   they reference, and independent indexers can compare roots.
// - Replay verification: re-apply the journal from its oldest snapshot and
//   compare the resulting root with the live state (empty journal is
//   'unverified', never a match; coverage range is always reported), plus
//   rebuildFromChain() for a from-deploy-block rebuild (QD-09).
// - Reserve: official figures come only from the server's own on-chain
//   wrapper totalSupply() read; caller-supplied supply is a labeled manual
//   calculation (QD-08). Persistence is atomic, checkpoint roots are
//   sparse-retained, and the API has pagination, CORS allowlist and
//   per-IP rate limiting (QD-10/QD-12).

import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { hash as cryptoHash } from 'node:crypto';
import {
  PROTOCOL_ID,
  defaultGenesisPins,
  genesisPinViolation,
  parseInscriptionCalldata,
  difficultyBits,
  requiredPpm,
  decayBreakdown,
  epochBurnBps,
  epochIndex as protocolEpochIndex,
  fomoAlpha,
  maxMintAmount,
  allowedMintAmounts,
  isAllowedMintAmount,
  mintMilliLots,
  remainingMintable,
  trancheIdFor,
  listingIdFor,
  parseMarketPaymentData,
  effectiveFinalSupplyEstimate,
  epochIndex,
  tokenProofType,
  verifyMintProofForToken,
} from './protocol.js';
import { assertRpcChainId, hexToBigInt, toHex } from './rpc.js';
import { writeJsonAtomic } from './atomic-file.js';
import {
  decodeUint256,
  encodeTotalSupplyCall,
  wrappedToInscription,
} from './wrapper.js';

const lower = (a) => String(a).toLowerCase();
export const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/**
 * QD-10 sparse checkpoint-root retention: keep every `every`-th height
 * forever plus a `recent` window of the newest heights; older non-sparse
 * roots are pruned, so checkpoint(tick, height) returns null for them.
 * Checkpoint roots are not part of the canonical state root, so pruning
 * them cannot change roots. The retained `checkpoints` inscription list is
 * different: it IS in the canonical state, so `checkpointsLimit` is
 * consensus-relevant — independent indexers comparing roots must use the
 * same limit. Remaining growth (documented, not solved without a DB):
 * each journal entry still carries a full pre-block snapshot, so memory /
 * file size is O(journalLimit x state size); balances, tranches, deposits
 * and seenProofs are consensus state and cannot be pruned safely. The
 * mitigations here bound checkpointRoots, the checkpoints list, and the
 * block hash/time window copied into snapshots.
 */
export function normalizeCheckpointRetention(retention) {
  if (retention === null || retention === false) return null; // keep all roots
  const every = retention?.every ?? 100;
  const recent = retention?.recent ?? 512;
  if (!Number.isSafeInteger(every) || every < 1) {
    throw new Error(`checkpointRetention.every must be an integer >= 1, got ${every}`);
  }
  if (!Number.isSafeInteger(recent) || recent < 0) {
    throw new Error(`checkpointRetention.recent must be an integer >= 0, got ${recent}`);
  }
  return { every, recent };
}

function validateNonNegativeInt(value, name) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error(`${name} must be an integer >= 0, got ${value}`);
  }
  return n;
}

/**
 * QD-12 production scan configuration. Confirmations default to 12.
 * On mainnet (chainId 1) zero confirmations and a zero/genesis start block
 * are refused unless the operator passes the explicit override flags:
 * scanning from genesis is almost always a misconfiguration (the verified
 * deploy block should be configured), and zero-confirmation indexing
 * exposes balances to reorgs.
 */
export function resolveScanConfig({
  chainId,
  startBlock = 0,
  confirmations,
  allowZeroConfirmations = false,
  allowZeroStartBlock = false,
} = {}) {
  const chain = Number(chainId);
  if (!Number.isSafeInteger(chain) || chain <= 0) {
    throw new Error(`chainId must be a positive integer, got ${chainId}`);
  }
  const start = validateNonNegativeInt(startBlock, 'startBlock');
  const conf =
    confirmations === undefined || confirmations === null || confirmations === ''
      ? 12
      : validateNonNegativeInt(confirmations, 'confirmations');
  if (chain === 1 && start === 0 && !allowZeroStartBlock) {
    throw new Error(
      'startBlock must be > 0 for chainId 1 (set QDECAY_START_BLOCK to the verified ' +
        'deploy block, or pass --allow-zero-start-block to scan from genesis)'
    );
  }
  if (chain === 1 && conf === 0 && !allowZeroConfirmations) {
    throw new Error(
      'confirmations=0 refused for chainId 1 (use >= 1, default 12, or pass ' +
        '--allow-zero-confirmations to override explicitly)'
    );
  }
  return { chainId: chain, startBlock: start, confirmations: conf };
}

function blockTimestampOf(block) {
  if (block?.timestamp === undefined || block?.timestamp === null) return null;
  return typeof block.timestamp === 'string'
    ? Number(hexToBigInt(block.timestamp))
    : Number(block.timestamp);
}

export class IndexerState {
  constructor({
    chainId = 1,
    journalLimit = 128,
    genesisPins,
    checkpointRetention,
    checkpointsLimit = 1000,
    marketCustody = null,
    bridgeOpen = false,
  } = {}) {
    if (marketCustody !== null && !ADDRESS_RE.test(marketCustody)) {
      throw new Error(`invalid marketCustody: ${marketCustody}`);
    }
    // Custodial market escrow address (separate from bridge custody).
    // Null = market disabled; list inscriptions are rejected.
    this.marketCustody = marketCustody ? lower(marketCustody) : null;
    // Wrapping/bridge is closed at launch. Only an explicit operator
    // opt-in (QDECAY_BRIDGE_OPEN=1 in the CLI) accepts deposit
    // inscriptions; transfers and the built-in market are unaffected.
    this.bridgeOpen = bridgeOpen === true;
    this.chainId = chainId;
    this.journalLimit = journalLimit;
    this.checkpointRetention = normalizeCheckpointRetention(checkpointRetention);
    if (!Number.isSafeInteger(checkpointsLimit) || checkpointsLimit < 1) {
      throw new Error(`checkpointsLimit must be an integer >= 1, got ${checkpointsLimit}`);
    }
    this.checkpointsLimit = checkpointsLimit;
    // Official genesis pinning (QD-01). Pass genesisPins: {} only in tests.
    this.genesisPins = genesisPins ?? defaultGenesisPins();
    this.tokens = new Map(); // tick -> token record (minted/activityDecayed: BigInt)
    this.balances = new Map(); // tick -> Map(address -> BigInt) fungible balance
    this.tranches = new Map(); // tick -> Map(trancheId -> tranche record, amt: BigInt)
    this.deposits = []; // bridge deposit records (amt: decimal string)
    this.lockedBalances = new Map(); // tick -> Map(custody -> BigInt) locked by active deposits
    this.redeemIds = new Set(); // consumed redeem-release ids (replay protection)
    this.wrappedSupply = {}; // tick -> decimal string, set by reserve attestation
    this.seenProofs = new Set();
    this.blockHashes = new Map(); // number -> hash (lowercase)
    this.blockTimes = new Map(); // number -> timestamp (seconds)
    this.lastBlock = -1;
    this.lastTimestamp = null;
    this.stats = { applied: 0, rejected: 0 };
    this.journal = []; // { number, hash, parentHash, timestamp, txs, snapshot, roots }
    this.checkpoints = []; // recorded checkpoint inscriptions + verdicts
    this.checkpointRoots = new Map(); // `${tick}:${height}` -> checkpoint record
    this.listings = new Map(); // tick -> Map(listingId -> listing record)
    this.marketPayments = new Map(); // payment tx hash -> payment record
    this.marketActivity = []; // listed/cancelled/sale events, in apply order
  }

  recordBlock(number, hash, timestamp = null) {
    this.blockHashes.set(number, lower(hash));
    if (timestamp !== null && timestamp !== undefined) {
      this.blockTimes.set(number, Number(timestamp));
      if (number >= this.lastBlock) this.lastTimestamp = Number(timestamp);
    }
    if (number > this.lastBlock) this.lastBlock = number;
    // Keep a bounded window of anchor hashes (drift is at most a few hundred).
    if (this.blockHashes.size > 10000) {
      const cutoff = number - 5000;
      for (const n of this.blockHashes.keys()) if (n < cutoff) this.blockHashes.delete(n);
      for (const n of this.blockTimes.keys()) if (n < cutoff) this.blockTimes.delete(n);
    }
  }

  balanceOf(tick, address) {
    return this.balances.get(tick)?.get(lower(address)) ?? 0n;
  }

  lockedBalanceOf(tick, address) {
    return this.lockedBalances.get(tick)?.get(lower(address)) ?? 0n;
  }

  /** Spendable fungible balance: total minus deposit-locked custody funds. */
  availableBalanceOf(tick, address) {
    return this.balanceOf(tick, address) - this.lockedBalanceOf(tick, address);
  }

  lockBalance(tick, address, amt) {
    if (!this.lockedBalances.has(tick)) this.lockedBalances.set(tick, new Map());
    const map = this.lockedBalances.get(tick);
    map.set(lower(address), (map.get(lower(address)) ?? 0n) + amt);
  }

  unlockBalance(tick, address, amt) {
    const map = this.lockedBalances.get(tick);
    map.set(lower(address), map.get(lower(address)) - amt);
  }

  credit(tick, address, amt) {
    if (!this.balances.has(tick)) this.balances.set(tick, new Map());
    const map = this.balances.get(tick);
    map.set(lower(address), (map.get(lower(address)) ?? 0n) + amt);
  }

  debit(tick, address, amt) {
    const map = this.balances.get(tick);
    map.set(lower(address), map.get(lower(address)) - amt);
  }

  trancheBalanceOf(tick, address) {
    let total = 0n;
    for (const tr of this.tranches.get(tick)?.values() ?? []) {
      if (tr.owner === lower(address)) total += tr.amt;
    }
    return total;
  }

  totalBalanceOf(tick, address) {
    return this.balanceOf(tick, address) + this.trancheBalanceOf(tick, address);
  }

  listTranches(tick, address = null) {
    return [...(this.tranches.get(tick)?.values() ?? [])]
      .filter((tr) => address === null || tr.owner === lower(address))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((tr) => ({ ...tr, amt: tr.amt.toString() }));
  }

  listDeposits(tick = null, address = null) {
    return this.deposits
      .filter((d) => tick === null || d.tick === tick)
      .filter(
        (d) =>
          address === null || d.from === lower(address) || d.custody === lower(address)
      )
      .map((d) => ({ ...d }));
  }

  setWrappedSupply(tick, amount) {
    const value = BigInt(amount);
    if (value < 0n) throw new Error('wrappedSupply must be >= 0');
    this.wrappedSupply[tick] = value.toString();
    return this.wrappedSupply[tick];
  }

  /**
   * Bridge reserve calculation: inscription value held by the custody
   * address (fungible balance + owned tranches) versus wrapped ERC20
   * supply (inscription units; the wrapper scales by 10^decimals).
   *
   * QD-08 source discipline: a caller-supplied `wrappedSupply` is a manual,
   * unverified input — the result is labeled source:'manual',
   * official:false and must never be presented as the official reserve.
   * Only a supply read on-chain by the server itself (see
   * fetchOnchainWrappedSupply / GET /api/reserve with rpc+wrapperAddress
   * configured) may carry source:'onchain', official:true. With no supply
   * at all the result is source:'unverified', fullyBacked:null. Passing
   * options.source suppresses the stored-supply fallback so an official
   * read can never silently degrade to a stored manual number.
   */
  reserve(tick, custody, wrappedSupply = null, options = {}) {
    const custodyBalance = this.balanceOf(tick, custody);
    const custodyTrancheTotal = this.trancheBalanceOf(tick, custody);
    const custodyTotal = custodyBalance + custodyTrancheTotal;
    const hasExplicit = wrappedSupply !== null && wrappedSupply !== undefined;
    const wrapped = hasExplicit
      ? BigInt(wrappedSupply)
      : options.source === undefined && this.wrappedSupply[tick] !== undefined
        ? BigInt(this.wrappedSupply[tick])
        : null;
    if (wrapped !== null && wrapped < 0n) throw new Error('wrappedSupply must be >= 0');
    const source =
      wrapped === null ? 'unverified' : (options.source ?? 'manual');
    const official = wrapped !== null && (options.official ?? source === 'onchain');
    const fullyBacked = wrapped === null ? null : custodyTotal >= wrapped;
    const surplus = wrapped === null ? null : (custodyTotal - wrapped).toString();
    const result = {
      tick,
      custody: lower(custody),
      custodyBalance: custodyBalance.toString(),
      custodyTrancheTotal: custodyTrancheTotal.toString(),
      custodyTotal: custodyTotal.toString(),
      wrappedSupply: wrapped === null ? null : wrapped.toString(),
      fullyBacked,
      surplus,
      source,
      official,
      chainId: options.chainId ?? this.chainId,
      wrapper: options.wrapper ? lower(options.wrapper) : null,
      blockHeight: options.blockHeight ?? null,
      deposits: this.listDeposits(tick).filter((d) => d.custody === lower(custody)),
      height: this.lastBlock,
      root: this.stateRoot(tick),
    };
    if (source === 'manual') {
      result.manual = {
        source: 'manual',
        official: false,
        wrappedSupply: result.wrappedSupply,
        fullyBacked,
        surplus,
      };
    }
    return result;
  }


  // ---- custodial market ----
  // Trust model: the market custody address holds listed inscription
  // value and buyer ETH payments; the indexer state machine releases the
  // asset to the buyer on a verified payment, and the custody operator
  // owes the seller the ETH proceeds (minus any off-protocol fee). This
  // is a custodial market, not an atomic on-chain swap: custody/operator
  // honesty is required for proceeds payout and for not censoring sales.

  /**
   * Market opens only once minting is fully complete (remaining quota
   * = 0, i.e. minted + decayed reached the cap). Transfers, split and
   * merge are unaffected and work immediately after minting; cancelling
   * a pre-existing listing also stays allowed while closed.
   */
  marketStatus(tick, timestamp = this.lastTimestamp) {
    const token = this.tokens.get(tick);
    if (!token) {
      return { marketOpen: false, marketClosedReason: 'genesis-not-deployed', remaining: null };
    }
    const remaining = decayBreakdown(token, token.minted, timestamp).remaining;
    const marketOpen = remaining === 0n;
    return {
      marketOpen,
      marketClosedReason: marketOpen ? null : 'minting-in-progress',
      remaining: remaining.toString(),
    };
  }

  recordMarketPayment({ hash, from, to, valueWei, listingId, blockNumber = null }) {
    const payHash = lower(hash ?? '');
    if (!/^0x[0-9a-f]{64}$/.test(payHash)) return this.reject('invalid payment tx hash');
    if (!ADDRESS_RE.test(from ?? '') || !ADDRESS_RE.test(to ?? '')) {
      return this.reject('invalid payment address');
    }
    const value = BigInt(valueWei);
    if (value <= 0n) return this.reject('payment value must be > 0');
    const existing = this.marketPayments.get(payHash);
    if (existing) {
      const same =
        existing.from === lower(from) && existing.to === lower(to) &&
        existing.valueWei === value.toString() && existing.listingId === listingId;
      return same
        ? { applied: true, op: 'market-payment', duplicate: true, ...existing }
        : this.reject('payment tx hash already recorded with different fields');
    }
    const record = {
      hash: payHash,
      from: lower(from),
      to: lower(to),
      valueWei: value.toString(),
      listingId,
      blockNumber,
      usedBy: null,
    };
    this.marketPayments.set(payHash, record);
    this.stats.applied++;
    return { applied: true, op: 'market-payment', ...record };
  }

  listListings(tick, { status = 'active', seller = null, sort = 'price-asc', offset = 0, limit = 100 } = {}) {
    let listings = [...(this.listings.get(tick)?.values() ?? [])]
      .filter((l) => status === null || l.status === status)
      .filter((l) => seller === null || l.seller === lower(seller));
    const unitCmp = (a, b) => {
      const lhs = BigInt(a.priceWei) * BigInt(b.amt);
      const rhs = BigInt(b.priceWei) * BigInt(a.amt);
      return lhs < rhs ? -1 : lhs > rhs ? 1 : a.createdBlock - b.createdBlock;
    };
    if (sort === 'price-desc') listings.sort((a, b) => unitCmp(b, a));
    else if (sort === 'recent') listings.sort((a, b) => b.createdBlock - a.createdBlock);
    else listings.sort(unitCmp);
    return {
      listings: listings.slice(offset, offset + limit).map((l) => ({ ...l })),
      total: listings.length,
      offset,
      limit,
    };
  }

  marketStats(tick) {
    const active = [...(this.listings.get(tick)?.values() ?? [])]
      .filter((l) => l.status === 'active');
    const sales = this.marketActivity.filter((e) => e.tick === tick && e.type === 'sale');
    const volumeWei = sales.reduce((sum, e) => sum + BigInt(e.priceWei), 0n);
    let floor = null;
    for (const l of active) {
      if (
        floor === null ||
        BigInt(l.priceWei) * BigInt(floor.amt) < BigInt(floor.priceWei) * BigInt(l.amt)
      ) floor = l;
    }
    return {
      tick,
      ...this.marketStatus(tick),
      marketCustody: this.marketCustody,
      floorPriceWei: floor ? floor.priceWei : null,
      floorPer100000Wei: floor
        ? ((BigInt(floor.priceWei) * 100000n) / BigInt(floor.amt)).toString()
        : null,
      volumeWei: volumeWei.toString(),
      listed: active.length,
      sales: sales.length,
    };
  }

  listMarketActivity(tick = null, offset = 0, limit = 100) {
    const all = this.marketActivity
      .filter((e) => tick === null || e.tick === tick)
      .slice()
      .reverse();
    return { activity: all.slice(offset, offset + limit).map((e) => ({ ...e })), total: all.length, offset, limit };
  }

  /**
   * Settle a listing against a recorded ETH payment. Idempotent: the same
   * (listing, payment) pair returns the existing sale without releasing
   * twice; a different payment for a sold listing is rejected (double-sell
   * protection), as is reusing one payment for two listings.
   */
  settleMarketListing({ tick, listingId, buyer, paymentTxHash, blockNumber = null, txHash = null, timestamp = null }) {
    const listing = this.listings.get(tick)?.get(listingId);
    if (!listing) return this.reject('listing not found');
    const payHash = lower(paymentTxHash ?? '');
    if (listing.status === 'sold') {
      return listing.paymentTx === payHash && listing.buyer === lower(buyer)
        ? { applied: true, op: 'buy', duplicate: true, ...listing }
        : this.reject('listing already sold');
    }
    if (listing.status !== 'active') return this.reject(`listing is ${listing.status}`);
    if (!this.marketStatus(tick, timestamp ?? this.lastTimestamp).marketOpen) {
      return this.reject('market closed until minting complete');
    }
    if (listing.expiresBlock !== null && blockNumber !== null && blockNumber > listing.expiresBlock) {
      return this.reject('listing expired');
    }
    if (lower(buyer) === listing.seller) return this.reject('seller cannot buy own listing');
    const payment = this.marketPayments.get(payHash);
    if (!payment) return this.reject('payment not recorded');
    if (payment.usedBy) return this.reject('payment already used');
    if (payment.listingId !== listingId) return this.reject('payment not bound to this listing');
    if (payment.from !== lower(buyer)) return this.reject('payment sender is not buyer');
    if (payment.to !== listing.custody) return this.reject('payment recipient is not market custody');
    if (BigInt(payment.valueWei) < BigInt(listing.priceWei)) {
      return this.reject('payment below listing price');
    }
    const amt = BigInt(listing.amt);
    if (listing.tranche) {
      const tranche = this.tranches.get(tick)?.get(listing.tranche);
      if (!tranche || tranche.lockedByListing !== listingId || tranche.owner !== listing.custody) {
        return this.reject('listed tranche not locked in custody');
      }
      tranche.owner = lower(buyer);
      tranche.lockedByListing = null;
    } else {
      if (this.lockedBalanceOf(tick, listing.custody) < amt) {
        return this.reject('locked custody balance insufficient');
      }
      this.unlockBalance(tick, listing.custody, amt);
      this.debit(tick, listing.custody, amt);
      this.credit(tick, buyer, amt);
    }
    payment.usedBy = listingId;
    listing.status = 'sold';
    listing.buyer = lower(buyer);
    listing.paymentTx = payHash;
    listing.soldBlock = blockNumber;
    listing.soldTx = txHash ? lower(txHash) : null;
    this.marketActivity.push({
      type: 'sale', tick, listingId, seller: listing.seller, buyer: lower(buyer),
      amt: listing.amt, priceWei: listing.priceWei, blockNumber,
      txHash: txHash ? lower(txHash) : payHash,
    });
    this.stats.applied++;
    return { applied: true, op: 'buy', ...listing };
  }

  reject(reason) {
    this.stats.rejected++;
    return { applied: false, reason };
  }

  // ---- snapshots (for journal rollback / replay) ----

  /** QD-10: is a checkpoint root at `height` retained at `currentHeight`? */
  retainsCheckpointHeight(height, currentHeight = this.lastBlock) {
    if (!this.checkpointRetention) return true;
    const { every, recent } = this.checkpointRetention;
    return height > currentHeight - recent || height % every === 0;
  }

  pruneCheckpointRoots(currentHeight = this.lastBlock) {
    if (!this.checkpointRetention) return 0;
    let pruned = 0;
    for (const [key, record] of this.checkpointRoots) {
      const height = record?.height ?? Number(key.split(':').pop());
      if (!this.retainsCheckpointHeight(height, currentHeight)) {
        this.checkpointRoots.delete(key);
        pruned++;
      }
    }
    return pruned;
  }

  snapshotJSON() {
    // QD-10: strip block hashes/times older than anything that can still
    // be consulted — the canonical state root reads the last 1000 heights,
    // anchor validation reads at most `drift` heights back, and journal
    // rollback/replay spans journalLimit blocks. Keeping that window
    // (instead of the whole history) bounds every journal snapshot.
    const maxDrift = Math.max(0, ...[...this.tokens.values()].map((t) => t.drift ?? 0));
    const hashWindow = Math.max(1000, this.journalLimit, maxDrift + 1);
    const hashCutoff = this.lastBlock - hashWindow;
    const recentHashes = [...this.blockHashes.entries()].filter(([n]) => n > hashCutoff);
    const recentTimes = [...this.blockTimes.entries()].filter(([n]) => n > hashCutoff);
    return {
      chainId: this.chainId,
      journalLimit: this.journalLimit,
      checkpointRetention: this.checkpointRetention,
      checkpointsLimit: this.checkpointsLimit,
      lastBlock: this.lastBlock,
      lastTimestamp: this.lastTimestamp,
      stats: { ...this.stats },
      tokens: [...this.tokens.values()].map((t) => ({
        ...t,
        epochMints: { ...(t.epochMints ?? {}) },
        epochMintMilliLots: { ...(t.epochMintMilliLots ?? {}) },
        minted: t.minted.toString(),
        activityDecayed: (t.activityDecayed ?? 0n).toString(),
        epochBurned: (t.epochBurned ?? 0n).toString(),
        lastEpochBurnAmount: (t.lastEpochBurnAmount ?? 0n).toString(),
      })),
      balances: Object.fromEntries(
        [...this.balances.entries()].map(([tick, map]) => [
          tick,
          Object.fromEntries([...map.entries()].map(([a, v]) => [a, v.toString()])),
        ])
      ),
      tranches: Object.fromEntries(
        [...this.tranches.entries()].map(([tick, map]) => [
          tick,
          [...map.values()].map((tr) => ({ ...tr, amt: tr.amt.toString() })),
        ])
      ),
      deposits: this.deposits.map((d) => ({ ...d })),
      lockedBalances: Object.fromEntries(
        [...this.lockedBalances.entries()].map(([tick, map]) => [
          tick,
          Object.fromEntries([...map.entries()].map(([a, v]) => [a, v.toString()])),
        ])
      ),
      redeemIds: [...this.redeemIds],
      bridgeOpen: this.bridgeOpen,
      marketCustody: this.marketCustody,
      listings: Object.fromEntries(
        [...this.listings.entries()].map(([tick, map]) => [
          tick,
          [...map.values()].map((l) => ({ ...l })),
        ])
      ),
      marketPayments: [...this.marketPayments.values()].map((pay) => ({ ...pay })),
      marketActivity: this.marketActivity.map((e) => ({ ...e })),
      genesisPins: this.genesisPins,
      wrappedSupply: { ...this.wrappedSupply },
      seenProofs: [...this.seenProofs],
      blockHashes: Object.fromEntries(recentHashes),
      blockTimes: Object.fromEntries(recentTimes),
      checkpoints: this.checkpoints.slice(-this.checkpointsLimit).map((c) => ({ ...c })),
      checkpointRoots: Object.fromEntries(
        [...this.checkpointRoots.entries()]
          .filter(([, v]) => this.retainsCheckpointHeight(v.height))
          .map(([k, v]) => [k, { ...v }])
      ),
    };
  }

  restoreSnapshot(json) {
    this.chainId = json.chainId ?? this.chainId;
    this.journalLimit = json.journalLimit ?? this.journalLimit;
    if (json.checkpointRetention !== undefined) {
      this.checkpointRetention = normalizeCheckpointRetention(json.checkpointRetention);
    }
    if (json.checkpointsLimit !== undefined) this.checkpointsLimit = json.checkpointsLimit;
    this.lastBlock = json.lastBlock ?? -1;
    this.lastTimestamp = json.lastTimestamp ?? null;
    this.stats = json.stats ?? { applied: 0, rejected: 0 };
    this.tokens = new Map(
      (json.tokens ?? []).map((t) => [
        t.tick,
        {
          ...t,
          minted: BigInt(t.minted),
          activityDecayed: BigInt(t.activityDecayed ?? 0),
          epochBurned: BigInt(t.epochBurned ?? 0),
          lastEpochBurnAmount: BigInt(t.lastEpochBurnAmount ?? 0),
        },
      ])
    );
    this.balances = new Map(
      Object.entries(json.balances ?? {}).map(([tick, map]) => [
        tick,
        new Map(Object.entries(map).map(([a, v]) => [a, BigInt(v)])),
      ])
    );
    this.tranches = new Map(
      Object.entries(json.tranches ?? {}).map(([tick, list]) => [
        tick,
        new Map(list.map((tr) => [tr.id, { ...tr, amt: BigInt(tr.amt) }])),
      ])
    );
    this.deposits = (json.deposits ?? []).map((d) => ({ ...d }));
    this.lockedBalances = new Map(
      Object.entries(json.lockedBalances ?? {}).map(([tick, map]) => [
        tick,
        new Map(Object.entries(map).map(([a, v]) => [a, BigInt(v)])),
      ])
    );
    this.redeemIds = new Set(json.redeemIds ?? []);
    if (typeof json.bridgeOpen === 'boolean') this.bridgeOpen = json.bridgeOpen;
    if (json.marketCustody !== undefined) this.marketCustody = json.marketCustody;
    this.listings = new Map(
      Object.entries(json.listings ?? {}).map(([tick, list]) => [
        tick,
        new Map(list.map((l) => [l.id, { ...l }])),
      ])
    );
    this.marketPayments = new Map(
      (json.marketPayments ?? []).map((pay) => [pay.hash, { ...pay }])
    );
    this.marketActivity = (json.marketActivity ?? []).map((e) => ({ ...e }));
    if (json.genesisPins !== undefined) this.genesisPins = json.genesisPins;
    this.wrappedSupply = { ...(json.wrappedSupply ?? {}) };
    this.seenProofs = new Set(json.seenProofs ?? []);
    this.blockHashes = new Map(
      Object.entries(json.blockHashes ?? {}).map(([n, h]) => [Number(n), h])
    );
    this.blockTimes = new Map(
      Object.entries(json.blockTimes ?? {}).map(([n, ts]) => [Number(n), Number(ts)])
    );
    this.checkpoints = (json.checkpoints ?? [])
      .slice(-this.checkpointsLimit)
      .map((c) => ({ ...c }));
    this.checkpointRoots = new Map(
      Object.entries(json.checkpointRoots ?? {}).map(([k, v]) => [k, { ...v }])
    );
    this.pruneCheckpointRoots(this.lastBlock);
  }

  // ---- state root / checkpoints ----

  /**
   * Canonical serialization of one token's state at the current tip.
   * Fixed field order, balances sorted by address, zero balances omitted.
   * Independent indexers implementing the README spec get the same bytes.
   */
  canonicalTokenState(tick, height = this.lastBlock, timestamp = this.lastTimestamp) {
    const token = this.tokens.get(tick);
    if (!token) return null;
    const balances = [...(this.balances.get(tick)?.entries() ?? [])]
      .filter(([, v]) => v > 0n)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([address, balance]) => [address, balance.toString()]);
    const lockedBalances = [...(this.lockedBalances.get(tick)?.entries() ?? [])]
      .filter(([, v]) => v > 0n)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([address, balance]) => [address, balance.toString()]);
    const decay = decayBreakdown(token, token.minted, timestamp);
    const tranches = this.listTranches(tick).map((tr) => [
      tr.id, tr.owner, tr.amt, tr.createdBlock, tr.createdTx,
      tr.lockedByDeposit ?? null, tr.lockedByListing ?? null,
    ]);
    const deposits = this.listDeposits(tick)
      .sort((a, b) => (a.dep < b.dep ? -1 : a.dep > b.dep ? 1 : 0))
      .map((d) => [
        d.dep, d.chainId ?? null, d.from, d.custody, d.amt, d.tranche,
        d.assetId ?? null, d.status ?? null, d.blockNumber, d.txHash,
        d.redeemId ?? null, d.releasedTo ?? null, d.releaseBlock ?? null,
        d.releaseTx ?? null,
      ]);
    // Every field that can influence a future state transition (QD-04):
    // epoch mint counts drive dynamic difficulty / FOMO alpha / epoch burn,
    // lastBurnEpoch gates future burns, seenProofs gates replay, redeemIds
    // gate redeem replay, checkpoint records are part of the ledger, and
    // recent block hashes/times gate anchor validation.
    const epochMints = Object.entries(token.epochMints ?? {})
      .map(([epoch, count]) => [Number(epoch), count])
      .sort((a, b) => a[0] - b[0]);
    const epochMintMilliLots = Object.entries(token.epochMintMilliLots ?? {})
      .map(([epoch, milli]) => [Number(epoch), milli])
      .sort((a, b) => a[0] - b[0]);
    const seenProofsSorted = [...this.seenProofs].sort();
    const seenProofsHash =
      '0x' + cryptoHash('sha256', seenProofsSorted.join('\n'), 'hex');
    const redeemIdsSorted = [...this.redeemIds].sort();
    const checkpoints = this.checkpoints
      .filter((c) => c.tick === tick)
      .map((c) => [
        c.height, c.claimedRoot, c.computedRoot, c.match, c.blockNumber,
        c.txHash, c.from,
      ]);
    const recentBlocks = [...this.blockHashes.entries()]
      .filter(([n]) => n <= height && n > height - 1000)
      .sort((a, b) => a[0] - b[0])
      .map(([n, h]) => [n, h, this.blockTimes.get(n) ?? null]);
    return JSON.stringify([
      'qdecay-state-v4',
      String(this.chainId),
      tick,
      height,
      this.blockHashes.get(height) ?? null,
      timestamp ?? null,
      token.max,
      token.lim,
      tokenProofType(token),
      token.ppm ?? null,
      token.ppmCurve ?? null,
      token.bits ?? null,
      token.curve ?? null,
      token.drift,
      token.delay,
      token.subs,
      token.decayPerHour ?? null,
      token.epochBlocks ?? null,
      token.targetLotsPerEpoch ?? null,
      token.windowEpochs ?? null,
      token.ppmMin ?? null,
      token.ppmMax ?? null,
      token.fomoRate ?? null,
      token.fomoAlphaCapMilli ?? null,
      token.fomoBurnRate ?? null,
      token.fomoBurnBaseBps ?? null,
      token.fomoBurnSlopeBps ?? null,
      token.fomoBurnCapBps ?? null,
      token.deployBlock,
      token.deployTimestamp ?? null,
      token.deployTx ?? null,
      token.deployer ?? null,
      token.minted.toString(),
      token.mintCount ?? 0,
      epochMints,
      epochMintMilliLots,
      token.lastBurnEpoch ?? 0,
      (token.lastEpochBurnAmount ?? 0n).toString(),
      token.lastEpochBurnBps ?? 0,
      decay.timeDecayed.toString(),
      decay.activityDecayed.toString(),
      decay.epochBurned.toString(),
      decay.totalDecayed.toString(),
      decay.remaining.toString(),
      balances,
      lockedBalances,
      tranches,
      deposits,
      seenProofsSorted.length,
      seenProofsHash,
      redeemIdsSorted,
      checkpoints,
      this.marketCustody ?? null,
      this.listListings(tick, { status: null, limit: Number.MAX_SAFE_INTEGER }).listings.map(
        (l) => [
          l.id, l.seller, l.custody, l.amt, l.tranche, l.priceWei, l.status,
          l.createdBlock, l.createdTx, l.expiresBlock, l.buyer, l.paymentTx,
          l.soldBlock, l.soldTx,
        ]
      ),
      [...this.marketPayments.values()]
        .sort((a, b) => (a.hash < b.hash ? -1 : 1))
        .map((pay) => [
          pay.hash, pay.from, pay.to, pay.valueWei, pay.listingId,
          pay.blockNumber, pay.usedBy,
        ]),
      this.marketActivity
        .filter((e) => e.tick === tick)
        .map((e) => [
          e.type, e.listingId, e.seller, e.buyer, e.amt, e.priceWei,
          e.blockNumber, e.txHash,
        ]),
      this.wrappedSupply[tick] ?? null,
      recentBlocks,
    ]);
  }

  stateRoot(tick, height = this.lastBlock, timestamp = this.lastTimestamp) {
    const canonical = this.canonicalTokenState(tick, height, timestamp);
    if (canonical === null) return null;
    return '0x' + cryptoHash('sha256', canonical, 'hex');
  }

  /** Checkpoint record for a token at a height (current tip or historical). */
  checkpoint(tick, height = this.lastBlock) {
    const token = this.tokens.get(tick);
    if (!token) return null;
    if (height === this.lastBlock) {
      const timestamp = this.lastTimestamp;
      const decay = decayBreakdown(token, token.minted, timestamp);
      return {
        tick,
        height,
        blockHash: this.blockHashes.get(height) ?? null,
        timestamp,
        root: this.stateRoot(tick, height, timestamp),
        minted: token.minted.toString(),
        decayed: decay.totalDecayed.toString(),
        timeDecayed: decay.timeDecayed.toString(),
        activityDecayed: decay.activityDecayed.toString(),
        epochBurned: decay.epochBurned.toString(),
        remaining: decay.remaining.toString(),
      };
    }
    return this.checkpointRoots.get(`${tick}:${height}`) ?? null;
  }

  recordCheckpointRoots(height, timestamp) {
    const roots = {};
    for (const tick of this.tokens.keys()) {
      const token = this.tokens.get(tick);
      const decay = decayBreakdown(token, token.minted, timestamp);
      const record = {
        tick,
        height,
        blockHash: this.blockHashes.get(height) ?? null,
        timestamp: timestamp ?? null,
        root: this.stateRoot(tick, height, timestamp),
        minted: token.minted.toString(),
        decayed: decay.totalDecayed.toString(),
        timeDecayed: decay.timeDecayed.toString(),
        activityDecayed: decay.activityDecayed.toString(),
        epochBurned: decay.epochBurned.toString(),
        remaining: decay.remaining.toString(),
      };
      this.checkpointRoots.set(`${tick}:${height}`, record);
      roots[tick] = record.root;
    }
    // QD-10 sparse retention (see normalizeCheckpointRetention).
    this.pruneCheckpointRoots(height);
    return roots;
  }

  /**
   * Apply extreme-FOMO epoch quota burns up to the epoch containing
   * `blockNumber`. Each epoch after epoch 0 burns once, at its first
   * applied block, p% of the remaining quota where p comes from
   * epochBurnBps() over the rolling window of previous epochs. Canonical
   * scanning applies every block, so the burn uses the first block of the
   * epoch and its timestamp; a direct jump over several epochs applies
   * them in order at the given timestamp. Journal snapshots make burns
   * roll back and replay deterministically.
   */
  processEpochBurns(token, blockNumber, timestamp) {
    if (!token?.epochBlocks) return 0n;
    const currentEpoch = protocolEpochIndex(token, blockNumber);
    let burnedNow = 0n;
    for (let e = (token.lastBurnEpoch ?? 0) + 1; e <= currentEpoch; e++) {
      const syntheticBlock = token.deployBlock + e * token.epochBlocks;
      const { burnBps } = epochBurnBps(token, syntheticBlock);
      const remaining = decayBreakdown(token, token.minted, timestamp).remaining;
      const burn = (remaining * BigInt(burnBps)) / 10000n;
      token.epochBurned = (token.epochBurned ?? 0n) + burn;
      token.lastBurnEpoch = e;
      token.lastEpochBurnAmount = burn;
      token.lastEpochBurnBps = burnBps;
      burnedNow += burn;
    }
    return burnedNow;
  }

  // ---- transaction application ----

  /**
   * Apply one chain transaction. tx: { hash, from, to, value, input, nonce }
   * value/nonce may be hex strings or numbers/bigints. blockTimestamp is in
   * seconds; when omitted the recorded block time (if any) is used.
   */
  applyTransaction(tx, blockNumber, blockTimestamp = null) {
    if (blockNumber > this.lastBlock) this.lastBlock = blockNumber;
    const timestamp =
      blockTimestamp ?? this.blockTimes.get(blockNumber) ?? this.lastTimestamp ?? null;
    const from = lower(tx.from ?? '');
    const to = lower(tx.to ?? '');
    const value = typeof tx.value === 'string' ? hexToBigInt(tx.value) : BigInt(tx.value ?? 0);
    // Market ETH payment: value transfer to market custody carrying the
    // listing reference in calldata. Recorded (not an inscription) so a
    // later buy inscription / settle call can consume it exactly once.
    if (this.marketCustody && to === this.marketCustody && value > 0n) {
      const listingId = parseMarketPaymentData(tx.input ?? '0x');
      if (listingId) {
        return this.recordMarketPayment({
          hash: tx.hash, from, to, valueWei: value, listingId, blockNumber,
        });
      }
    }
    if (!from || to !== from) return this.reject('not a self-transfer');
    if (value !== 0n) return this.reject('value must be 0');

    const ins = parseInscriptionCalldata(tx.input ?? '0x');
    if (!ins) return this.reject('not a qdecay inscription');

    if (ins.op === 'deploy') {
      if (this.tokens.has(ins.tick)) return this.reject('ticker already deployed');
      const pinViolation = genesisPinViolation(ins, from, this.genesisPins);
      if (pinViolation) return this.reject(pinViolation);
      this.tokens.set(ins.tick, {
        tick: ins.tick,
        max: ins.max,
        lim: ins.lim,
        proof: ins.proof ?? 'sha256',
        ppm: ins.ppm ?? null,
        ppmCurve: ins.ppmCurve ?? null,
        bits: ins.bits ?? null,
        curve: ins.curve ?? null,
        drift: ins.drift,
        delay: ins.delay,
        subs: ins.subs,
        decayPerHour: ins.decay ?? null,
        decayDelay: ins.decayDelay ?? 0,
        mintDelay: ins.mintDelay ?? 0,
        epochBlocks: ins.epoch ?? null,
        targetLotsPerEpoch: ins.target ?? null,
        windowEpochs: ins.window ?? null,
        ppmMin: ins.ppmMin ?? null,
        ppmMax: ins.ppmMax ?? null,
        fomoRate: ins.fomoRate ?? null,
        fomoAlphaCapMilli: ins.fomoCap ?? null,
        fomoBurnRate: ins.burnRate ?? null,
        fomoBurnBaseBps: ins.burnBase ?? null,
        fomoBurnSlopeBps: ins.burnSlope ?? null,
        fomoBurnCapBps: ins.burnCap ?? null,
        activityDecayed: 0n,
        epochBurned: 0n,
        lastBurnEpoch: 0,
        lastEpochBurnAmount: 0n,
        lastEpochBurnBps: 0,
        epochMints: {},
        epochMintMilliLots: {},
        mintCount: 0,
        minted: 0n,
        deployBlock: blockNumber,
        deployTimestamp: timestamp,
        deployTx: tx.hash ?? null,
        deployer: from,
      });
      this.stats.applied++;
      return { applied: true, op: 'deploy', tick: ins.tick };
    }

    const token = this.tokens.get(ins.tick);
    if (!token) return this.reject('token not deployed');
    this.processEpochBurns(token, blockNumber, timestamp);

    if (ins.op === 'checkpoint') {
      if (ins.height > blockNumber) return this.reject('checkpoint height in future');
      const computed = this.checkpoint(ins.tick, ins.height);
      const match = computed !== null && lower(computed.root) === lower(ins.root);
      const record = {
        tick: ins.tick,
        height: ins.height,
        claimedRoot: lower(ins.root),
        computedRoot: computed?.root ?? null,
        match,
        blockNumber,
        txHash: tx.hash ?? null,
        from,
      };
      this.checkpoints.push(record);
      // QD-10 cap: only the newest checkpointsLimit records are retained.
      // This list is part of the canonical state root, so the cap is a
      // consensus parameter — root-comparing indexers must agree on it.
      if (this.checkpoints.length > this.checkpointsLimit) {
        this.checkpoints.splice(0, this.checkpoints.length - this.checkpointsLimit);
      }
      this.stats.applied++;
      return { applied: true, op: 'checkpoint', tick: ins.tick, ...record };
    }

    const amt = ins.amt !== undefined ? BigInt(ins.amt) : 0n;

    if (ins.op === 'mint') {
      if (timestamp < (token.deployTimestamp ?? 0) + (token.mintDelay ?? 0)) return this.reject('minting not open yet');
      if (amt > BigInt(token.lim)) return this.reject('amount exceeds per-mint limit');
      // Half/full-lot metering: mint amount must be lim/2 or lim
      // (50,000 or 100,000 for QDCY), except the final partial mint when
      // remaining quota (net of its own activity decay) is below half a
      // lot. Epoch/FOMO/difficulty metering is in milli-lots, so a
      // half-lot mint counts 0.5 lot.
      if (!isAllowedMintAmount(token, amt, token.minted, timestamp, blockNumber)) {
        return this.reject('mint amount must be half lot or full lot (final partial below half lot excepted)');
      }
      const fomo = fomoAlpha(token, blockNumber);
      const activityDecay = (amt * BigInt(fomo.alphaMilli)) / 1000n;
      if (amt + activityDecay > remainingMintable(token, token.minted, timestamp)) {
        return this.reject('exceeds remaining mintable quota (supply/decay/activity)');
      }
      const age = blockNumber - ins.anchor;
      if (age < token.delay) return this.reject('anchor too fresh (delay)');
      if (age > token.drift) return this.reject('anchor expired (drift)');
      const knownHash = this.blockHashes.get(ins.anchor);
      if (!knownHash) return this.reject('unknown anchor block');
      if (knownHash !== lower(ins.ah)) return this.reject('anchor hash mismatch');
      if (ins.qn.length !== token.subs) return this.reject('wrong sub-proof count');

      const txNonce = typeof tx.nonce === 'string' ? Number(hexToBigInt(tx.nonce)) : Number(tx.nonce ?? 0);
      const replayKey = [from, ins.anchor, txNonce, ins.qn.join(',')].join('|');
      if (this.seenProofs.has(replayKey)) return this.reject('proof replay');

      if (ins.pf !== undefined && ins.pf !== tokenProofType(token)) {
        return this.reject('proof type mismatch');
      }
      const ctx = {
        chainId: this.chainId,
        tick: ins.tick,
        amt: ins.amt,
        miner: from,
        anchor: ins.anchor,
        anchorHash: lower(ins.ah),
        txNonce,
      };
      const verification = verifyMintProofForToken(ctx, ins.qn, token, token.minted, {
        blockNumber,
      });
      if (!verification.valid) {
        return this.reject('invalid proof of work');
      }

      this.seenProofs.add(replayKey);
      token.minted += amt;
      token.activityDecayed = (token.activityDecayed ?? 0n) + activityDecay;
      token.mintCount = (token.mintCount ?? 0) + 1;
      if (token.epochBlocks) {
        const epoch = epochIndex(token, blockNumber);
        token.epochMints = token.epochMints ?? {};
        token.epochMints[epoch] = (token.epochMints[epoch] ?? 0) + 1;
        token.epochMintMilliLots = token.epochMintMilliLots ?? {};
        token.epochMintMilliLots[epoch] =
          (token.epochMintMilliLots[epoch] ?? 0) + mintMilliLots(token, amt);
      }
      this.credit(ins.tick, from, amt);
      this.stats.applied++;
      return {
        applied: true,
        op: 'mint',
        tick: ins.tick,
        amt: ins.amt,
        proof: verification.proof,
        bits: verification.bits ?? null,
        ppm: verification.ppm ?? null,
        curvePpm: verification.curvePpm ?? null,
        adjustment: verification.adjustment ?? null,
        epoch: verification.epoch ?? null,
        rollingRateMilli: fomo.rollingRateMilli,
        alphaMilli: fomo.alphaMilli,
        activityDecay: activityDecay.toString(),
        peaks: verification.peaks ?? null,
      };
    }

    if (ins.op === 'transfer') {
      if (this.availableBalanceOf(ins.tick, from) < amt) return this.reject('insufficient available balance');
      this.debit(ins.tick, from, amt);
      this.credit(ins.tick, ins.to, amt);
      this.stats.applied++;
      return { applied: true, op: 'transfer', tick: ins.tick, amt: ins.amt };
    }

    if (ins.op === 'split') {
      const amounts = ins.amts.map((a) => BigInt(a));
      const total = amounts.reduce((sum, a) => sum + a, 0n);
      if (this.availableBalanceOf(ins.tick, from) < total) return this.reject('insufficient available balance');
      if (!tx.hash) return this.reject('split requires transaction hash for tranche ids');
      if (!this.tranches.has(ins.tick)) this.tranches.set(ins.tick, new Map());
      const map = this.tranches.get(ins.tick);
      const ids = amounts.map((_, i) => trancheIdFor(this.chainId, ins.tick, tx.hash, i));
      if (ids.some((id) => map.has(id))) return this.reject('tranche id already exists');
      this.debit(ins.tick, from, total);
      amounts.forEach((amount, i) => {
        map.set(ids[i], {
          id: ids[i],
          tick: ins.tick,
          owner: from,
          amt: amount,
          createdBlock: blockNumber,
          createdTx: lower(tx.hash),
        });
      });
      this.stats.applied++;
      return { applied: true, op: 'split', tick: ins.tick, ids, amts: ins.amts };
    }

    if (ins.op === 'merge') {
      const map = this.tranches.get(ins.tick);
      const records = ins.ids.map((id) => map?.get(id));
      if (records.some((tr) => !tr)) return this.reject('tranche not found');
      if (records.some((tr) => tr.owner !== from)) return this.reject('tranche not owned by sender');
      if (records.some((tr) => tr.lockedByDeposit || tr.lockedByListing)) return this.reject('tranche locked');
      const total = records.reduce((sum, tr) => sum + tr.amt, 0n);
      for (const id of ins.ids) map.delete(id);
      this.credit(ins.tick, from, total);
      this.stats.applied++;
      return { applied: true, op: 'merge', tick: ins.tick, ids: ins.ids, amt: total.toString() };
    }

    if (ins.op === 'transfer-tranche') {
      const record = this.tranches.get(ins.tick)?.get(ins.id);
      if (!record) return this.reject('tranche not found');
      if (record.owner !== from) return this.reject('tranche not owned by sender');
      if (record.lockedByDeposit || record.lockedByListing) return this.reject('tranche locked');
      record.owner = lower(ins.to);
      this.stats.applied++;
      return {
        applied: true, op: 'transfer-tranche', tick: ins.tick,
        id: ins.id, amt: record.amt.toString(), to: lower(ins.to),
      };
    }

    if (ins.op === 'deposit') {
      if (!this.bridgeOpen) return this.reject('bridge closed');
      // Deposit state machine (QD-02): the underlying asset is uniquely
      // locked/consumed, custody cannot re-deposit locked funds, and the
      // record binds chain, ticker, tx, asset and amount.
      if (this.deposits.some((d) => d.tick === ins.tick && d.dep === ins.dep)) {
        return this.reject('deposit id already used');
      }
      if (!tx.hash) return this.reject('deposit requires transaction hash');
      const custody = lower(ins.to);
      if (from === custody) return this.reject('custody cannot deposit to itself');
      let depositAmt;
      let assetId;
      if (ins.tranche !== undefined) {
        const record = this.tranches.get(ins.tick)?.get(ins.tranche);
        if (!record) return this.reject('tranche not found');
        if (record.owner !== from) return this.reject('tranche not owned by sender');
        if (record.lockedByDeposit || record.lockedByListing) return this.reject('tranche already locked');
        if (
          this.deposits.some(
            (d) => d.tick === ins.tick && d.tranche === ins.tranche && d.status === 'locked'
          )
        ) {
          return this.reject('tranche already deposited');
        }
        record.owner = custody;
        record.lockedByDeposit = ins.dep;
        depositAmt = record.amt;
        assetId = ins.tranche;
      } else {
        if (this.availableBalanceOf(ins.tick, from) < amt) {
          return this.reject('insufficient available balance');
        }
        this.debit(ins.tick, from, amt);
        this.credit(ins.tick, custody, amt);
        this.lockBalance(ins.tick, custody, amt);
        depositAmt = amt;
        assetId = `fungible:${lower(tx.hash)}`;
      }
      const record = {
        dep: ins.dep,
        chainId: this.chainId,
        tick: ins.tick,
        from,
        custody,
        amt: depositAmt.toString(),
        tranche: ins.tranche ?? null,
        assetId,
        blockNumber,
        txHash: lower(tx.hash),
        status: 'locked',
        redeemId: null,
        releasedTo: null,
        releaseBlock: null,
        releaseTx: null,
      };
      this.deposits.push(record);
      this.stats.applied++;
      return { applied: true, op: 'deposit', ...record };
    }

    if (ins.op === 'redeem-release') {
      // Custody releases a locked deposit exactly once (QD-02). The redeem
      // id (e.g. wrapper burn nonce) is consumed forever.
      const record = this.deposits.find((d) => d.tick === ins.tick && d.dep === ins.dep);
      if (!record) return this.reject('deposit not found');
      if (record.status !== 'locked') return this.reject('deposit not locked (already released)');
      if (from !== record.custody) return this.reject('only custody can release a deposit');
      if (this.redeemIds.has(ins.rid)) return this.reject('redeem id already used');
      if (!tx.hash) return this.reject('redeem-release requires transaction hash');
      const recipient = lower(ins.to);
      const releaseAmt = BigInt(record.amt);
      if (record.tranche) {
        const tranche = this.tranches.get(ins.tick)?.get(record.tranche);
        if (!tranche || tranche.lockedByDeposit !== ins.dep) {
          return this.reject('deposited tranche not locked by this deposit');
        }
        tranche.owner = recipient;
        tranche.lockedByDeposit = null;
      } else {
        if (this.lockedBalanceOf(ins.tick, record.custody) < releaseAmt) {
          return this.reject('locked custody balance insufficient');
        }
        this.unlockBalance(ins.tick, record.custody, releaseAmt);
        this.debit(ins.tick, record.custody, releaseAmt);
        this.credit(ins.tick, recipient, releaseAmt);
      }
      this.redeemIds.add(ins.rid);
      record.status = 'released';
      record.redeemId = ins.rid;
      record.releasedTo = recipient;
      record.releaseBlock = blockNumber;
      record.releaseTx = lower(tx.hash);
      this.stats.applied++;
      return { applied: true, op: 'redeem-release', ...record };
    }


    if (ins.op === 'list') {
      if (!this.marketStatus(ins.tick, timestamp).marketOpen) {
        return this.reject('market closed until minting complete');
      }
      if (!this.marketCustody) return this.reject('market not configured');
      if (lower(ins.to) !== this.marketCustody) {
        return this.reject('listing custody does not match configured market custody');
      }
      if (from === this.marketCustody) return this.reject('market custody cannot list');
      if (!tx.hash) return this.reject('list requires transaction hash for listing id');
      if (ins.exp !== undefined && ins.exp < blockNumber) return this.reject('listing already expired');
      const listingId = listingIdFor(this.chainId, ins.tick, tx.hash);
      if (!this.listings.has(ins.tick)) this.listings.set(ins.tick, new Map());
      const map = this.listings.get(ins.tick);
      if (map.has(listingId)) return this.reject('listing id already exists');
      let listingAmt;
      if (ins.tranche !== undefined) {
        const record = this.tranches.get(ins.tick)?.get(ins.tranche);
        if (!record) return this.reject('tranche not found');
        if (record.owner !== from) return this.reject('tranche not owned by sender');
        if (record.lockedByDeposit || record.lockedByListing) return this.reject('tranche already locked');
        record.owner = this.marketCustody;
        record.lockedByListing = listingId;
        listingAmt = record.amt;
      } else {
        if (this.availableBalanceOf(ins.tick, from) < amt) {
          return this.reject('insufficient available balance');
        }
        this.debit(ins.tick, from, amt);
        this.credit(ins.tick, this.marketCustody, amt);
        this.lockBalance(ins.tick, this.marketCustody, amt);
        listingAmt = amt;
      }
      const listing = {
        id: listingId,
        tick: ins.tick,
        seller: from,
        custody: this.marketCustody,
        amt: listingAmt.toString(),
        tranche: ins.tranche ?? null,
        priceWei: ins.price,
        status: 'active',
        createdBlock: blockNumber,
        createdTx: lower(tx.hash),
        expiresBlock: ins.exp ?? null,
        buyer: null,
        paymentTx: null,
        soldBlock: null,
        soldTx: null,
      };
      map.set(listingId, listing);
      this.marketActivity.push({
        type: 'listed', tick: ins.tick, listingId, seller: from, buyer: null,
        amt: listing.amt, priceWei: listing.priceWei, blockNumber,
        txHash: lower(tx.hash),
      });
      this.stats.applied++;
      return { applied: true, op: 'list', ...listing };
    }

    if (ins.op === 'cancel-list') {
      const listing = this.listings.get(ins.tick)?.get(ins.listing);
      if (!listing) return this.reject('listing not found');
      if (listing.seller !== from) return this.reject('only seller can cancel listing');
      if (listing.status !== 'active') return this.reject(`listing is ${listing.status}`);
      // A qualifying recorded payment blocks cancellation: the buyer has
      // already paid custody and must be able to settle.
      const pendingPayment = [...this.marketPayments.values()].some(
        (pay) =>
          pay.listingId === ins.listing && !pay.usedBy &&
          pay.to === listing.custody &&
          BigInt(pay.valueWei) >= BigInt(listing.priceWei)
      );
      if (pendingPayment) return this.reject('payment pending for listing');
      const listingAmt = BigInt(listing.amt);
      if (listing.tranche) {
        const tranche = this.tranches.get(ins.tick)?.get(listing.tranche);
        if (!tranche || tranche.lockedByListing !== ins.listing) {
          return this.reject('listed tranche not locked by this listing');
        }
        tranche.owner = from;
        tranche.lockedByListing = null;
      } else {
        this.unlockBalance(ins.tick, listing.custody, listingAmt);
        this.debit(ins.tick, listing.custody, listingAmt);
        this.credit(ins.tick, from, listingAmt);
      }
      listing.status = 'cancelled';
      this.marketActivity.push({
        type: 'cancelled', tick: ins.tick, listingId: ins.listing,
        seller: from, buyer: null, amt: listing.amt,
        priceWei: listing.priceWei, blockNumber, txHash: tx.hash ? lower(tx.hash) : null,
      });
      this.stats.applied++;
      return { applied: true, op: 'cancel-list', ...listing };
    }

    if (ins.op === 'buy') {
      return this.settleMarketListing({
        tick: ins.tick,
        listingId: ins.listing,
        buyer: from,
        paymentTxHash: ins.pay,
        blockNumber,
        txHash: tx.hash ?? null,
        timestamp,
      });
    }

    return this.reject('unknown op');
  }

  // ---- block journal / reorg handling ----

  /**
   * Apply a whole block and journal it with a pre-block snapshot.
   * block: { number, hash, parentHash, timestamp, transactions }
   */
  applyBlock(block) {
    const number = Number(block.number);
    const hash = lower(block.hash);
    const parentHash = block.parentHash ? lower(block.parentHash) : null;
    const timestamp = blockTimestampOf(block);
    const snapshot = this.snapshotJSON();
    this.recordBlock(number, hash, timestamp);
    let applied = 0;
    const txs = (block.transactions ?? []).map((tx) => ({
      hash: tx.hash ?? null,
      from: tx.from,
      to: tx.to,
      value: typeof tx.value === 'bigint' ? '0x' + tx.value.toString(16) : tx.value,
      input: tx.input ?? '0x',
      nonce: typeof tx.nonce === 'bigint' ? Number(tx.nonce) : tx.nonce,
    }));
    for (const token of this.tokens.values()) {
      this.processEpochBurns(token, number, timestamp);
    }
    for (const tx of txs) {
      const result = this.applyTransaction(tx, number, timestamp);
      if (result.applied) applied++;
    }
    this.lastBlock = number;
    if (timestamp !== null) this.lastTimestamp = timestamp;
    const roots = this.recordCheckpointRoots(number, timestamp);
    this.journal.push({ number, hash, parentHash, timestamp, txs, snapshot, roots });
    while (this.journal.length > this.journalLimit) this.journal.shift();
    return { applied, number, hash };
  }

  journalEntry(number) {
    return this.journal.find((entry) => entry.number === number) ?? null;
  }

  /** Roll back all journaled blocks above `height`. Throws if too deep. */
  rollbackTo(height) {
    if (height >= this.lastBlock) return false;
    const firstOrphan = this.journalEntry(height + 1);
    if (!firstOrphan) {
      throw new Error(
        `reorg too deep: cannot roll back to ${height}, journal starts at ${
          this.journal[0]?.number ?? 'none'
        }`
      );
    }
    const bridgeOpen = this.bridgeOpen;
    this.restoreSnapshot(firstOrphan.snapshot);
    // Bridge open/closed is current operator configuration, not chain
    // state: a reorg rollback must not silently flip it.
    this.bridgeOpen = bridgeOpen;
    this.journal = this.journal.filter((entry) => entry.number <= height);
    this.lastBlock = height;
    return true;
  }

  /**
   * Ingest a canonical block, handling duplicates and reorgs: if the block
   * conflicts with journaled history, roll back to its parent height first.
   * Returns { applied, reorged }.
   */
  ingestBlock(block) {
    const number = Number(block.number);
    const hash = lower(block.hash);
    const existing = this.journalEntry(number);
    if (existing && existing.hash === hash) return { applied: 0, reorged: false, duplicate: true };

    let reorged = false;
    if (number <= this.lastBlock) {
      this.rollbackTo(number - 1);
      reorged = true;
    }
    if (this.lastBlock >= 0 && number > this.lastBlock + 1) {
      throw new Error(`block gap: have ${this.lastBlock}, got ${number}`);
    }
    const parentHash = block.parentHash ? lower(block.parentHash) : null;
    const knownParent = this.blockHashes.get(number - 1);
    if (parentHash && knownParent && parentHash !== knownParent) {
      throw new Error(
        `parent hash mismatch at ${number}: block parent ${parentHash}, known ${knownParent}`
      );
    }
    const { applied } = this.applyBlock(block);
    return { applied, reorged };
  }

  /**
   * Replay the journal from its oldest snapshot and compare state roots
   * with the live state.
   *
   * QD-09: an empty journal verifies nothing, so it returns
   * { match:false, status:'unverified', coverage:{from:null,to:null,blocks:0} }
   * — never a MATCH. A non-empty journal reports status 'match'/'mismatch'
   * plus the exact coverage range it replayed (journal[0].number through
   * the live tip). Coverage is only the retained journal window (default
   * 128 blocks); use rebuildFromChain() for a from-deploy rebuild. Note
   * replay uses this same implementation, so it cannot catch a bug shared
   * by both paths — it proves journal/snapshot integrity, not correctness
   * against an independent implementation.
   */
  replayJournal() {
    if (this.journal.length === 0) {
      return {
        match: false,
        status: 'unverified',
        height: this.lastBlock,
        tokens: {},
        coverage: { from: null, to: null, blocks: 0 },
        note: 'empty journal: nothing replayed, state is unverified',
      };
    }
    const replay = new IndexerState({
      chainId: this.chainId,
      journalLimit: Math.max(this.journalLimit, this.journal.length),
      genesisPins: this.genesisPins,
      checkpointRetention: this.checkpointRetention,
      checkpointsLimit: this.checkpointsLimit,
      marketCustody: this.marketCustody,
      bridgeOpen: this.bridgeOpen,
    });
    replay.restoreSnapshot(this.journal[0].snapshot);
    for (const entry of this.journal) {
      // Each journal snapshot captures the bridge gate as configured
      // before that block, so replaying deposits made while the bridge
      // was open still matches after the operator closes it (or vice
      // versa).
      if (typeof entry.snapshot?.bridgeOpen === 'boolean') {
        replay.bridgeOpen = entry.snapshot.bridgeOpen;
      }
      replay.applyBlock({
        number: entry.number,
        hash: entry.hash,
        parentHash: entry.parentHash,
        timestamp: entry.timestamp,
        transactions: entry.txs,
      });
    }
    const tokens = {};
    let match = replay.lastBlock === this.lastBlock;
    for (const tick of this.tokens.keys()) {
      const liveRoot = this.stateRoot(tick);
      const replayRoot = replay.stateRoot(tick);
      tokens[tick] = { liveRoot, replayRoot, match: liveRoot === replayRoot };
      match = match && liveRoot === replayRoot;
    }
    return {
      match,
      status: match ? 'match' : 'mismatch',
      height: this.lastBlock,
      tokens,
      coverage: {
        from: this.journal[0].number,
        to: this.lastBlock,
        blocks: this.journal.length,
      },
    };
  }

  // ---- summaries ----

  tokenSummary(token, atTimestamp = this.lastTimestamp) {
    const max = BigInt(token.max);
    const decay = decayBreakdown(token, token.minted, atTimestamp);
    const remaining = decay.remaining;
    const holderAddresses = new Set([
      ...[...(this.balances.get(token.tick)?.entries() ?? [])]
        .filter(([, v]) => v > 0n)
        .map(([address]) => address),
      ...[...(this.tranches.get(token.tick)?.values() ?? [])].map((tr) => tr.owner),
    ]);
    const holders = holderAddresses.size;
    const isQuantum = tokenProofType(token) === 'quantum';
    const summaryBlock = Math.max(this.lastBlock, token.deployBlock);
    const required = isQuantum
      ? requiredPpm(token.minted, token, summaryBlock)
      : null;
    const fomo = fomoAlpha(token, summaryBlock);
    const burn = epochBurnBps(token, summaryBlock);
    return {
      tick: token.tick,
      max: token.max,
      lim: token.lim,
      minted: token.minted.toString(),
      decayed: decay.totalDecayed.toString(),
      timeDecayed: decay.timeDecayed.toString(),
      activityDecayed: decay.activityDecayed.toString(),
      epochBurned: decay.epochBurned.toString(),
      lastEpochBurned: (token.lastEpochBurnAmount ?? 0n).toString(),
      lastEpochBurnBps: token.lastEpochBurnBps ?? 0,
      currentEpochBurnBps: burn.burnBps,
      remaining: remaining.toString(),
      maxMintAmount: maxMintAmount(token, token.minted, atTimestamp, summaryBlock).toString(),
      allowedMintAmounts: allowedMintAmounts(token).map(String),
      rollingRateLotsPerHour: fomo.rollingRateMilli / 1000,
      rollingRateMilli: fomo.rollingRateMilli,
      fomoAlphaMilli: fomo.alphaMilli,
      fomoAlpha: fomo.alphaMilli / 1000,
      effectiveFinalSupplyEstimate: effectiveFinalSupplyEstimate(
        token,
        token.minted,
        atTimestamp,
        summaryBlock
      ).toString(),
      progressPct: max === 0n ? 100 : Number((token.minted * 10000n) / max) / 100,
      proof: tokenProofType(token),
      ppm: required?.ppm ?? null,
      curvePpm: required?.curvePpm ?? null,
      dynamicAdjustment: required?.adjustment ?? null,
      epoch: required?.epoch ?? null,
      prevEpochLots: required?.prevEpochLots ?? null,
      windowLots: required?.windowLots ?? null,
      windowTarget: required?.windowTarget ?? null,
      basePpm: token.ppm ?? null,
      ppmCurve: token.ppmCurve ?? null,
      ppmMin: token.ppmMin ?? null,
      ppmMax: token.ppmMax ?? null,
      bits: tokenProofType(token) === 'sha256' ? difficultyBits(token.minted, token) : null,
      baseBits: token.bits ?? null,
      curve: token.curve ?? null,
      decayPerHour: token.decayPerHour ?? null,
      fomoRate: token.fomoRate ?? null,
      fomoAlphaCapMilli: token.fomoAlphaCapMilli ?? null,
      fomoBurnRate: token.fomoBurnRate ?? null,
      fomoBurnBaseBps: token.fomoBurnBaseBps ?? null,
      fomoBurnSlopeBps: token.fomoBurnSlopeBps ?? null,
      fomoBurnCapBps: token.fomoBurnCapBps ?? null,
      epochBlocks: token.epochBlocks ?? null,
      targetLotsPerEpoch: token.targetLotsPerEpoch ?? null,
      windowEpochs: token.windowEpochs ?? null,
      mintCount: token.mintCount ?? 0,
      drift: token.drift,
      delay: token.delay,
      subs: token.subs,
      holderCount: holders,
      deployBlock: token.deployBlock,
      deployTimestamp: token.deployTimestamp ?? null,
      mintDelay: token.mintDelay ?? 0,
      mintOpensAt: (token.deployTimestamp ?? 0) + (token.mintDelay ?? 0),
      deployTx: token.deployTx,
      exhausted: remaining === 0n,
      marketOpen: remaining === 0n,
      marketClosedReason: remaining === 0n ? null : 'minting-in-progress',
    };
  }

  holders(tick, offset = 0, limit = 25) {
    const totals = new Map();
    for (const [address, balance] of this.balances.get(tick)?.entries() ?? []) {
      if (balance > 0n) totals.set(address, (totals.get(address) ?? 0n) + balance);
    }
    for (const tr of this.tranches.get(tick)?.values() ?? []) {
      totals.set(tr.owner, (totals.get(tr.owner) ?? 0n) + tr.amt);
    }
    const entries = [...totals.entries()]
      .filter(([, v]) => v > 0n)
      .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));
    return {
      totalHolders: entries.length,
      holders: entries.slice(offset, offset + limit).map(([address, balance], i) => ({
        rank: offset + i + 1,
        address,
        balance: balance.toString(),
        fungibleBalance: this.balanceOf(tick, address).toString(),
        trancheBalance: this.trancheBalanceOf(tick, address).toString(),
      })),
    };
  }

  overview() {
    return {
      protocol: PROTOCOL_ID,
      chainId: String(this.chainId),
      tipBlock: this.lastBlock,
      tipTimestamp: this.lastTimestamp,
      stats: this.stats,
      tokens: [...this.tokens.values()].map((t) => this.tokenSummary(t)),
    };
  }

  addressBalances(address) {
    const balances = {};
    const trancheBalances = {};
    const totalBalances = {};
    const tranches = {};
    for (const tick of this.tokens.keys()) {
      balances[tick] = this.balanceOf(tick, address).toString();
      trancheBalances[tick] = this.trancheBalanceOf(tick, address).toString();
      totalBalances[tick] = this.totalBalanceOf(tick, address).toString();
      tranches[tick] = this.listTranches(tick, address);
    }
    return {
      address: lower(address),
      balances,
      trancheBalances,
      totalBalances,
      tranches,
      deposits: this.listDeposits(null, address),
    };
  }

  toJSON() {
    return {
      ...this.snapshotJSON(),
      journal: this.journal.map((entry) => ({ ...entry })),
    };
  }

  static fromJSON(json, { genesisPins, checkpointRetention, checkpointsLimit, marketCustody, bridgeOpen } = {}) {
    const state = new IndexerState({
      chainId: json.chainId ?? 1,
      journalLimit: json.journalLimit ?? 128,
      genesisPins: genesisPins ?? json.genesisPins,
      checkpointRetention:
        checkpointRetention !== undefined ? checkpointRetention : json.checkpointRetention,
      checkpointsLimit: checkpointsLimit ?? json.checkpointsLimit ?? 1000,
      marketCustody: marketCustody ?? json.marketCustody ?? null,
      bridgeOpen: bridgeOpen ?? json.bridgeOpen ?? false,
    });
    state.restoreSnapshot(json);
    // Explicit operator configuration wins over the persisted gate, so
    // restarting without QDECAY_BRIDGE_OPEN=1 closes the bridge again.
    if (bridgeOpen !== undefined) state.bridgeOpen = bridgeOpen === true;
    // Explicit constructor options win over the persisted retention config.
    if (checkpointRetention !== undefined) {
      state.checkpointRetention = normalizeCheckpointRetention(checkpointRetention);
      state.pruneCheckpointRoots(state.lastBlock);
    }
    if (checkpointsLimit !== undefined) {
      state.checkpointsLimit = checkpointsLimit;
      state.checkpoints = state.checkpoints.slice(-checkpointsLimit);
    }
    state.journal = (json.journal ?? []).map((entry) => ({ ...entry }));
    return state;
  }

  /** QD-10/QD-12: atomic persistence (temp file + fsync + rename). */
  saveToFile(file) {
    writeJsonAtomic(file, this.toJSON());
  }

  static loadFromFile(file, fallbackChainId = 1, options = {}) {
    if (file && existsSync(file)) {
      return IndexerState.fromJSON(JSON.parse(readFileSync(file, 'utf8')), options);
    }
    return new IndexerState({
      chainId: fallbackChainId,
      genesisPins: options.genesisPins,
      checkpointRetention: options.checkpointRetention,
      checkpointsLimit: options.checkpointsLimit ?? 1000,
      marketCustody: options.marketCustody ?? null,
      bridgeOpen: options.bridgeOpen ?? false,
    });
  }
}

/**
 * Scan canonical blocks up to `toBlock` (inclusive), applying them through
 * the journal. Detects reorgs by parent-hash mismatch and rolls back to the
 * common ancestor before re-applying. `confirmations` is handled by the
 * caller choosing toBlock = tip - confirmations.
 */
export async function scanBlocks(state, rpc, fromBlock, toBlock) {
  let applied = 0;
  let n = Math.max(fromBlock, state.lastBlock + 1);
  // If our tip itself was reorged away, walk back to the common ancestor.
  while (state.lastBlock >= fromBlock && state.lastBlock > toBlock) {
    const canonical = await rpc('eth_getBlockByNumber', [toHex(state.lastBlock), false]);
    // QD-12: a null canonical block at our tip must not silently keep a
    // possibly-stale tip — surface it so the caller retries / alerts.
    if (!canonical) {
      throw new Error(
        `canonical block ${state.lastBlock} unavailable (null from RPC); ` +
          'refusing to keep a possibly stale tip'
      );
    }
    if (lower(canonical.hash) === state.blockHashes.get(state.lastBlock)) break;
    state.rollbackTo(state.lastBlock - 1);
  }
  if (state.lastBlock > toBlock) {
    // Tip is ahead of the confirmation target but canonical; nothing to do.
    return applied;
  }
  n = Math.max(fromBlock, state.lastBlock + 1);
  while (n <= toBlock) {
    const block = await rpc('eth_getBlockByNumber', [toHex(n), true]);
    if (!block) {
      throw new Error(`canonical block ${n} unavailable (null from RPC)`);
    }
    const parentHash = block.parentHash ? lower(block.parentHash) : null;
    const knownParent = state.blockHashes.get(n - 1);
    if (parentHash && knownParent && parentHash !== knownParent) {
      // Reorg: find the common ancestor within journal depth and roll back.
      let ancestor = null;
      for (let h = n - 1; h >= Math.max(0, fromBlock - 1, n - state.journalLimit); h--) {
        const canonical = await rpc('eth_getBlockByNumber', [toHex(h), false]);
        if (!canonical) {
          throw new Error(`canonical block ${h} unavailable (null from RPC) during reorg search`);
        }
        if (lower(canonical.hash) === state.blockHashes.get(h)) {
          ancestor = h;
          break;
        }
      }
      if (ancestor === null) throw new Error(`reorg deeper than journal at block ${n}`);
      state.rollbackTo(ancestor);
      n = ancestor + 1;
      continue;
    }
    const result = state.ingestBlock({
      number: n,
      hash: block.hash,
      parentHash: block.parentHash,
      timestamp: blockTimestampOf(block),
      transactions: block.transactions ?? [],
    });
    applied += result.applied;
    n++;
  }
  return applied;
}

/**
 * QD-09 genesis/deploy-block rebuild: scan [fromBlock, toBlock] into a
 * fresh IndexerState (nothing carried over from the live state except the
 * genesis pins / retention config) and, when `liveState` is provided,
 * compare state roots at toBlock. This catches journal/snapshot corruption
 * and missed blocks that journal replay (last ~128 blocks) cannot. It
 * still uses this implementation, so it is not a second-implementation
 * differential check.
 *
 * Returns { match, status, coverage:{from,to,blocks}, height, applied,
 * tokens:{tick:{liveRoot,rebuiltRoot,match}}, state } where status is
 * 'match' | 'mismatch' | 'unverified' (live root unavailable at toBlock,
 * e.g. pruned checkpoint) | 'rebuilt' (no liveState supplied; match:null).
 * toBlock defaults to the RPC tip. The RPC chain id is verified first.
 */
export async function rebuildFromChain({
  rpc,
  chainId,
  genesisPins,
  fromBlock,
  toBlock,
  journalLimit = 128,
  liveState = null,
  checkpointRetention,
  checkpointsLimit,
  bridgeOpen,
} = {}) {
  if (typeof rpc !== 'function') throw new Error('rebuildFromChain: rpc function required');
  const from = validateNonNegativeInt(fromBlock, 'fromBlock');
  const effectiveChainId = chainId ?? liveState?.chainId ?? 1;
  await assertRpcChainId(rpc, effectiveChainId);
  const to =
    toBlock === undefined || toBlock === null
      ? Number(hexToBigInt(await rpc('eth_blockNumber', [])))
      : validateNonNegativeInt(toBlock, 'toBlock');
  if (to < from) {
    throw new Error(`rebuildFromChain: toBlock ${to} is before fromBlock ${from}`);
  }
  const state = new IndexerState({
    chainId: effectiveChainId,
    journalLimit,
    genesisPins: genesisPins ?? liveState?.genesisPins,
    checkpointRetention:
      checkpointRetention !== undefined
        ? checkpointRetention
        : liveState?.checkpointRetention,
    checkpointsLimit: checkpointsLimit ?? liveState?.checkpointsLimit ?? 1000,
    bridgeOpen: bridgeOpen ?? liveState?.bridgeOpen ?? false,
  });
  const applied = await scanBlocks(state, rpc, from, to);
  const coverage = { from, to, blocks: to - from + 1 };
  const ticks = new Set([...state.tokens.keys(), ...(liveState?.tokens.keys() ?? [])]);
  const tokens = {};
  if (!liveState) {
    for (const tick of ticks) {
      tokens[tick] = { liveRoot: null, rebuiltRoot: state.stateRoot(tick), match: null };
    }
    return {
      match: null,
      status: state.lastBlock === to ? 'rebuilt' : 'unverified',
      coverage,
      height: to,
      applied,
      tokens,
      state,
    };
  }
  let match = state.lastBlock === to;
  let unverified = state.lastBlock !== to;
  for (const tick of ticks) {
    const rebuiltRoot = state.stateRoot(tick);
    // Live root at the rebuild height: the tip root when heights align,
    // otherwise the retained checkpoint root at that height (may be
    // pruned under sparse retention, which makes comparison unverified).
    const liveRoot =
      liveState.lastBlock === to
        ? liveState.stateRoot(tick)
        : (liveState.checkpoint(tick, to)?.root ?? null);
    const tickMatch =
      liveRoot === null || rebuiltRoot === null ? null : liveRoot === rebuiltRoot;
    tokens[tick] = { liveRoot, rebuiltRoot, match: tickMatch };
    if (tickMatch === null) unverified = true;
    else match = match && tickMatch;
  }
  const status = unverified && match ? 'unverified' : match ? 'match' : 'mismatch';
  return {
    match: status === 'match',
    status,
    coverage,
    height: to,
    applied,
    tokens,
    state,
  };
}

/**
 * QD-08 official reserve supply read: the server itself reads the wrapper
 * contract's totalSupply() on-chain. Order matters for a consistent read:
 * eth_blockNumber first, then chain-id verification, eth_getCode
 * (non-empty, so the address really is a contract) and eth_call
 * totalSupply() all pinned to that block height. Returns inscription-unit
 * supply plus the metadata an official reserve response must carry.
 */
export async function fetchOnchainWrappedSupply({ rpc, wrapperAddress, chainId } = {}) {
  if (typeof rpc !== 'function') throw new Error('rpc function required for on-chain reserve');
  if (!ADDRESS_RE.test(wrapperAddress ?? '')) {
    throw new Error(`invalid wrapper address: ${wrapperAddress}`);
  }
  const wrapper = lower(wrapperAddress);
  const blockHeight = Number(hexToBigInt(await rpc('eth_blockNumber', [])));
  if (!Number.isSafeInteger(blockHeight) || blockHeight < 0) {
    throw new Error(`RPC eth_blockNumber returned malformed value at reserve read`);
  }
  const actualChainId =
    chainId === undefined || chainId === null
      ? Number(hexToBigInt(await rpc('eth_chainId', [])))
      : await assertRpcChainId(rpc, chainId);
  const code = await rpc('eth_getCode', [wrapper, toHex(blockHeight)]);
  if (!code || code === '0x' || code === '0x0') {
    throw new Error(`wrapper ${wrapper} has no contract code at block ${blockHeight}`);
  }
  const result = await rpc('eth_call', [
    { to: wrapper, data: encodeTotalSupplyCall() },
    toHex(blockHeight),
  ]);
  const rawTotalSupply = decodeUint256(result);
  return {
    source: 'onchain',
    official: true,
    chainId: actualChainId,
    wrapper,
    blockHeight,
    rawTotalSupply: rawTotalSupply.toString(),
    wrappedSupply: wrappedToInscription(rawTotalSupply).toString(),
  };
}

/**
 * Poll the chain tip and scan new blocks. Returns a stop function.
 * QD-12: confirmations default to 12 (not 0), startBlock/confirmations are
 * validated, and the RPC chain id is verified against state.chainId before
 * the first scan (and re-verified after any scan error, in case failover
 * landed on a wrong-chain endpoint). Chain-id failure is reported via
 * onScan and nothing is scanned.
 */
export function startScanner(
  state,
  rpc,
  { startBlock = 0, intervalMs = 6000, onScan, dataFile, confirmations = 12 } = {}
) {
  const start = validateNonNegativeInt(startBlock, 'startBlock');
  const conf = validateNonNegativeInt(confirmations, 'confirmations');
  let stopped = false;
  let chainVerified = false;
  let timer = null;
  const tick = async () => {
    if (stopped) return;
    try {
      if (!chainVerified) {
        await assertRpcChainId(rpc, state.chainId);
        chainVerified = true;
      }
      const tip = Number(hexToBigInt(await rpc('eth_blockNumber', [])));
      const target = tip - conf;
      if (target >= start && (target > state.lastBlock || state.lastBlock > target)) {
        const applied = await scanBlocks(state, rpc, start, target);
        if (dataFile) state.saveToFile(dataFile);
        onScan?.({ tip, target, applied });
      }
    } catch (err) {
      chainVerified = false;
      onScan?.({ error: String(err?.message ?? err) });
    }
    if (!stopped) timer = setTimeout(tick, intervalMs);
  };
  tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

/** Parse a CORS allowlist from an array or comma-separated string. */
export function parseCorsOrigins(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : String(value).split(',');
  return list.map((origin) => String(origin).trim()).filter(Boolean);
}

/**
 * QD-10 pagination: ?offset=&limit= with total in the response.
 * Defaults offset 0 / limit 100, limit capped at 500. Returns null on
 * malformed input so the handler can answer 400.
 */
export function parsePagination(searchParams, { defaultLimit = 100, maxLimit = 500 } = {}) {
  const offsetRaw = searchParams.get('offset');
  const limitRaw = searchParams.get('limit');
  const offset = offsetRaw === null ? 0 : Number(offsetRaw);
  const limit = limitRaw === null ? defaultLimit : Number(limitRaw);
  if (!Number.isSafeInteger(offset) || offset < 0) return null;
  if (!Number.isSafeInteger(limit) || limit < 1) return null;
  return { offset, limit: Math.min(limit, maxLimit) };
}

/**
 * HTTP API + dashboard.
 *
 * QD-08: pass { rpc, wrapperAddress, custodyAddress } to enable the
 * official on-chain reserve read; without rpc+wrapperAddress the reserve
 * endpoint reports source:'unverified', fullyBacked:null and a caller
 * `wrappedSupply` query param is only ever a labeled manual calculation.
 * QD-12: CORS reflects only allowlisted origins (options.corsOrigins, or
 * QDECAY_CORS_ORIGINS env when the option is omitted; never '*'), and a
 * per-IP fixed-window rate limit applies (options.rateLimit
 * {windowMs, max}, default 600/60s, pass false to disable). The client IP
 * is the socket address — X-Forwarded-For is not trusted, so behind a
 * reverse proxy all clients share one bucket unless the proxy enforces
 * its own limit. Host binding is the caller's listen() choice (CLI
 * defaults to 127.0.0.1).
 */
export function createApiServer(
  state,
  {
    publicDir,
    rpc = null,
    wrapperAddress = null,
    custodyAddress = null,
    corsOrigins,
    rateLimit = { windowMs: 60000, max: 600 },
    paymentVerifier = null,
  } = {}
) {
  if (wrapperAddress !== null && !ADDRESS_RE.test(wrapperAddress)) {
    throw new Error(`invalid wrapperAddress: ${wrapperAddress}`);
  }
  if (custodyAddress !== null && !ADDRESS_RE.test(custodyAddress)) {
    throw new Error(`invalid custodyAddress: ${custodyAddress}`);
  }
  const allowedOrigins = new Set(
    parseCorsOrigins(corsOrigins ?? process.env.QDECAY_CORS_ORIGINS)
  );
  const rateWindowMs = rateLimit?.windowMs ?? 60000;
  const rateMax = rateLimit?.max ?? 600;
  if (rateLimit && (!Number.isSafeInteger(rateWindowMs) || rateWindowMs < 1 ||
      !Number.isSafeInteger(rateMax) || rateMax < 1)) {
    throw new Error('rateLimit windowMs/max must be positive integers');
  }
  const rateBuckets = new Map(); // ip -> { windowStart, count }

  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const origin = req.headers.origin;
    const corsHeaders =
      origin && allowedOrigins.has(origin)
        ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' }
        : {};
    const sendJson = (code, obj, extraHeaders = {}) => {
      res.writeHead(code, {
        'Content-Type': 'application/json',
        ...corsHeaders,
        ...extraHeaders,
      });
      res.end(JSON.stringify(obj));
    };

    try {
      // Per-IP rate limiting (QD-12).
      if (rateLimit) {
        const ip = req.socket?.remoteAddress ?? 'unknown';
        const now = Date.now();
        let bucket = rateBuckets.get(ip);
        if (!bucket || now - bucket.windowStart >= rateWindowMs) {
          bucket = { windowStart: now, count: 0 };
          rateBuckets.set(ip, bucket);
          if (rateBuckets.size > 10000) {
            for (const [key, value] of rateBuckets) {
              if (now - value.windowStart >= rateWindowMs) rateBuckets.delete(key);
            }
          }
        }
        bucket.count++;
        if (bucket.count > rateMax) {
          const retryAfter = Math.max(
            1,
            Math.ceil((bucket.windowStart + rateWindowMs - now) / 1000)
          );
          return sendJson(
            429,
            { error: 'rate limit exceeded' },
            { 'Retry-After': String(retryAfter) }
          );
        }
      }

      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          ...corsHeaders,
          ...(corsHeaders['Access-Control-Allow-Origin']
            ? {
                'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
                'Access-Control-Allow-Headers': 'Content-Type',
                'Access-Control-Max-Age': '600',
              }
            : {}),
        });
        return res.end();
      }

    if (url.pathname === '/' || url.pathname === '/index.html') {
      const file = publicDir ? join(publicDir, 'index.html') : null;
      if (file && existsSync(file)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...corsHeaders });
        res.end(readFileSync(file));
      } else {
        sendJson(200, state.overview());
      }
      return;
    }
    const STATIC_ASSETS = {
      '/app.js': 'text/javascript; charset=utf-8',
      '/styles.css': 'text/css; charset=utf-8',
      '/config.js': 'text/javascript; charset=utf-8',
      '/quantum.js': 'text/javascript; charset=utf-8',
      '/miner-worker.js': 'text/javascript; charset=utf-8',
      '/gpu-miner.js': 'text/javascript; charset=utf-8',
    };
    if (STATIC_ASSETS[url.pathname] && publicDir) {
      const file = join(publicDir, url.pathname.slice(1));
      if (existsSync(file)) {
        res.writeHead(200, { 'Content-Type': STATIC_ASSETS[url.pathname], ...corsHeaders });
        res.end(readFileSync(file));
        return;
      }
      return sendJson(404, { error: 'asset not found' });
    }
    if (url.pathname === '/api/config') {
      return sendJson(200, {
        chainId: state.chainId,
        tick: 'QDCY',
        wrapperAddress: wrapperAddress ? lower(wrapperAddress) : null,
        marketCustody: state.marketCustody,
        custodyAddress: custodyAddress ? lower(custodyAddress) : null,
        genesisDeployed: state.tokens.has('QDCY'),
        bridgeOpen: state.bridgeOpen === true,
        ...state.marketStatus('QDCY'),
        tipBlock: state.lastBlock,
      });
    }
    if (url.pathname === '/api/market/listings') {
      const page = parsePagination(url.searchParams);
      if (!page) return sendJson(400, { error: 'offset/limit must be non-negative integers' });
      const tick = (url.searchParams.get('tick') ?? 'QDCY').toUpperCase();
      const statusParam = url.searchParams.get('status') ?? 'active';
      const status = statusParam === 'all' ? null : statusParam;
      if (status !== null && !['active', 'sold', 'cancelled'].includes(status)) {
        return sendJson(400, { error: 'status must be active|sold|cancelled|all' });
      }
      const seller = url.searchParams.get('seller');
      if (seller !== null && !ADDRESS_RE.test(seller)) {
        return sendJson(400, { error: 'seller address invalid' });
      }
      const sort = url.searchParams.get('sort') ?? 'price-asc';
      if (!['price-asc', 'price-desc', 'recent'].includes(sort)) {
        return sendJson(400, { error: 'sort must be price-asc|price-desc|recent' });
      }
      return sendJson(200, state.listListings(tick, { status, seller, sort, ...page }));
    }
    if (url.pathname === '/api/market/stats') {
      const tick = (url.searchParams.get('tick') ?? 'QDCY').toUpperCase();
      return sendJson(200, state.marketStats(tick));
    }
    if (url.pathname === '/api/market/activity') {
      const page = parsePagination(url.searchParams);
      if (!page) return sendJson(400, { error: 'offset/limit must be non-negative integers' });
      const tickParam = url.searchParams.get('tick');
      return sendJson(200, state.listMarketActivity(
        tickParam ? tickParam.toUpperCase() : null, page.offset, page.limit
      ));
    }
    if (url.pathname === '/api/market/settle' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 16384) return sendJson(413, { error: 'body too large' });
      }
      let payload;
      try { payload = JSON.parse(body || '{}'); } catch {
        return sendJson(400, { error: 'invalid JSON body' });
      }
      const tick = String(payload.tick ?? 'QDCY').toUpperCase();
      const { listingId, buyer, paymentTxHash } = payload;
      if (!/^lst_[0-9a-f]{64}$/.test(listingId ?? '')) {
        return sendJson(400, { error: 'listingId invalid' });
      }
      if (!ADDRESS_RE.test(buyer ?? '')) return sendJson(400, { error: 'buyer address invalid' });
      if (!/^0x[0-9a-fA-F]{64}$/.test(paymentTxHash ?? '')) {
        return sendJson(400, { error: 'paymentTxHash invalid' });
      }
      // Payment verification interface: if the payment is not already
      // recorded from chain scanning, ask the injected verifier (RPC
      // receipt/tx lookup in production, simulated in tests) and record it.
      if (!state.marketPayments.has(lower(paymentTxHash)) && paymentVerifier) {
        const verified = await paymentVerifier(paymentTxHash);
        if (!verified) return sendJson(404, { error: 'payment not found' });
        const recorded = state.recordMarketPayment(verified);
        if (!recorded.applied) return sendJson(400, { error: recorded.reason });
      }
      const result = state.settleMarketListing({
        tick, listingId, buyer, paymentTxHash, blockNumber: state.lastBlock,
      });
      return sendJson(result.applied ? 200 : 409, result);
    }
    if (url.pathname === '/api/overview') return sendJson(200, state.overview());
    if (url.pathname === '/api/health') {
      return sendJson(200, {
        ok: true,
        chainId: state.chainId,
        tipBlock: state.lastBlock,
        rpc: typeof rpc?.health === 'function' ? rpc.health() : null,
      });
    }

    if (url.pathname === '/api/checkpoint') {
      const tick = (url.searchParams.get('tick') ?? [...state.tokens.keys()][0] ?? '').toUpperCase();
      const heightParam = url.searchParams.get('height');
      const height = heightParam === null ? state.lastBlock : Number(heightParam);
      const record = tick ? state.checkpoint(tick, height) : null;
      if (!record) return sendJson(404, { error: 'checkpoint not found' });
      return sendJson(200, record);
    }
    if (url.pathname === '/api/checkpoints') {
      const page = parsePagination(url.searchParams);
      if (!page) return sendJson(400, { error: 'offset/limit must be non-negative integers' });
      return sendJson(200, {
        checkpoints: state.checkpoints.slice(page.offset, page.offset + page.limit),
        total: state.checkpoints.length,
        offset: page.offset,
        limit: page.limit,
      });
    }

    const trancheMatch = url.pathname.match(/^\/api\/tranches\/(0x[0-9a-fA-F]{40})$/);
    if (trancheMatch) {
      const tick = (url.searchParams.get('tick') ?? [...state.tokens.keys()][0] ?? '').toUpperCase();
      if (!state.tokens.has(tick)) return sendJson(404, { error: 'token not found' });
      return sendJson(200, {
        tick,
        address: trancheMatch[1].toLowerCase(),
        tranches: state.listTranches(tick, trancheMatch[1]),
      });
    }
    if (url.pathname === '/api/deposits') {
      const page = parsePagination(url.searchParams);
      if (!page) return sendJson(400, { error: 'offset/limit must be non-negative integers' });
      const tickParam = url.searchParams.get('tick');
      const addressParam = url.searchParams.get('address');
      const all = state.listDeposits(
        tickParam ? tickParam.toUpperCase() : null,
        addressParam
      );
      return sendJson(200, {
        deposits: all.slice(page.offset, page.offset + page.limit),
        total: all.length,
        offset: page.offset,
        limit: page.limit,
      });
    }
    if (url.pathname === '/api/reserve') {
      const tick = (url.searchParams.get('tick') ?? [...state.tokens.keys()][0] ?? '').toUpperCase();
      if (!state.tokens.has(tick)) return sendJson(404, { error: 'token not found' });
      const custodyParam = url.searchParams.get('custody');
      if (custodyParam !== null && !ADDRESS_RE.test(custodyParam)) {
        return sendJson(400, { error: 'custody address invalid' });
      }
      // Configured custody is the official one; a different caller custody
      // would make the official calculation misleading, so refuse it.
      if (
        custodyAddress &&
        custodyParam &&
        lower(custodyParam) !== lower(custodyAddress)
      ) {
        return sendJson(400, {
          error: 'custody does not match the configured custodyAddress',
        });
      }
      const custody = custodyAddress ?? custodyParam;
      if (!custody) return sendJson(400, { error: 'custody address required' });
      const wrappedParam = url.searchParams.get('wrappedSupply');
      if (wrappedParam !== null && !/^(0|[1-9][0-9]*)$/.test(wrappedParam)) {
        return sendJson(400, { error: 'wrappedSupply must be a decimal integer' });
      }
      // QD-08: caller wrappedSupply is only a separate manual calculation.
      const manual =
        wrappedParam === null
          ? null
          : state.reserve(tick, custody, wrappedParam).manual;
      if (rpc && wrapperAddress) {
        try {
          const onchain = await fetchOnchainWrappedSupply({
            rpc,
            wrapperAddress,
            chainId: state.chainId,
          });
          const official = state.reserve(tick, custody, onchain.wrappedSupply, {
            source: 'onchain',
            official: true,
            chainId: onchain.chainId,
            wrapper: onchain.wrapper,
            blockHeight: onchain.blockHeight,
          });
          official.rawTotalSupply = onchain.rawTotalSupply;
          if (manual) official.manual = manual;
          return sendJson(200, official);
        } catch (err) {
          const unverified = state.reserve(tick, custody, null, {
            source: 'unverified',
            official: false,
            chainId: state.chainId,
            wrapper: wrapperAddress,
            blockHeight: null,
          });
          if (manual) unverified.manual = manual;
          return sendJson(502, {
            ...unverified,
            error: `on-chain reserve read failed: ${String(err?.message ?? err)}`,
          });
        }
      }
      const unverified = state.reserve(tick, custody, null, {
        source: 'unverified',
        official: false,
        chainId: state.chainId,
        wrapper: wrapperAddress,
        blockHeight: null,
      });
      if (manual) unverified.manual = manual;
      return sendJson(200, unverified);
    }

    const tokenMatch = url.pathname.match(/^\/api\/tokens\/([A-Za-z0-9]+)$/);
    if (tokenMatch) {
      const tick = tokenMatch[1].toUpperCase();
      const token = state.tokens.get(tick);
      if (!token) return sendJson(404, { error: 'token not found' });
      const offset = Math.max(0, Number(url.searchParams.get('offset') ?? 0) || 0);
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? 25) || 25));
      return sendJson(200, { token: state.tokenSummary(token), ...state.holders(tick, offset, limit) });
    }

    const addrMatch = url.pathname.match(/^\/api\/address\/(0x[0-9a-fA-F]{40})$/);
    if (addrMatch) return sendJson(200, state.addressBalances(addrMatch[1]));

    return sendJson(404, { error: 'not found' });
    } catch (err) {
      if (!res.headersSent) {
        return sendJson(500, { error: String(err?.message ?? err) });
      }
      return res.end();
    }
  });
}
