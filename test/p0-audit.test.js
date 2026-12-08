import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IndexerState } from '../src/indexer.js';
import {
  DEFAULT_TOKEN,
  buildDeployInscription,
  buildDepositInscription,
  buildMintInscription,
  checkSubProof,
  inscriptionToCalldataHex,
  log2Fixed,
  parseInscriptionText,
  encodeInscription,
} from '../src/protocol.js';

const OFFICIAL = '0xdAc3322Ad33dc5C6573005644A938041aa557dc2';
const ATTACKER = '0x00000000000000000000000000000000000000aa';
const MINER = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';
const CUSTODY = '0x0000000000000000000000000000000000000002';
const hash = (byte) => '0x' + byte.repeat(32);

function tx(from, inscription, nonce = 0, txHash = hash('aa')) {
  return {
    hash: txHash,
    from,
    to: from,
    value: '0x0',
    input: inscriptionToCalldataHex(inscription),
    nonce,
  };
}

function findShaProof(ctx, bits, subs) {
  const qnonces = [];
  let candidate = 0;
  while (qnonces.length < subs) {
    if (checkSubProof(ctx, qnonces.length, candidate, bits)) qnonces.push(candidate);
    candidate++;
  }
  return qnonces;
}

const LOW_TOKEN = {
  tick: 'TEST',
  max: '100000',
  lim: '1000',
  proof: 'sha256',
  bits: 4,
  curve: 0,
  drift: 32,
  delay: 0,
  subs: 1,
};

function deployedLowState() {
  const state = new IndexerState({ chainId: 11155111, bridgeOpen: true });
  state.recordBlock(100, hash('10'), 1000);
  assert.equal(
    state.applyTransaction(tx(MINER, buildDeployInscription(LOW_TOKEN)), 100, 1000).applied,
    true
  );
  state.recordBlock(101, hash('11'), 1012);
  return state;
}

function mintLow(state, { amt = '1000', txNonce = 1, block = 102 } = {}) {
  const ctx = {
    chainId: 11155111,
    tick: 'TEST',
    amt,
    miner: MINER,
    anchor: 101,
    anchorHash: hash('11'),
    txNonce,
  };
  const qnonces = findShaProof(ctx, LOW_TOKEN.bits, LOW_TOKEN.subs);
  const inscription = buildMintInscription({
    tick: 'TEST', amt, anchor: 101, anchorHash: hash('11'), qnonces,
  });
  return state.applyTransaction(tx(MINER, inscription, txNonce), block, 1024);
}

test('QD-01: QDCY genesis cannot be squatted or zero-difficulty', () => {
  const state = new IndexerState({ chainId: 1 });
  const squat = { ...buildDeployInscription(DEFAULT_TOKEN), ppm: 0, ppmMin: 0, ppmMax: 0 };
  assert.equal(parseInscriptionText(encodeInscription(squat)), null);
  assert.equal(state.applyTransaction(tx(ATTACKER, squat), 100, 1000).applied, false);

  const officialParamsFromAttacker = buildDeployInscription(DEFAULT_TOKEN);
  assert.equal(
    state.applyTransaction(tx(ATTACKER, officialParamsFromAttacker), 100, 1000).applied,
    false
  );

  const alteredParamsFromOfficial = { ...officialParamsFromAttacker, max: '1', lim: '1' };
  assert.equal(
    state.applyTransaction(tx(OFFICIAL, alteredParamsFromOfficial), 100, 1000).applied,
    false
  );

  assert.equal(
    state.applyTransaction(tx(OFFICIAL, officialParamsFromAttacker), 100, 1000).applied,
    true
  );
});

test('QD-02: custody cannot re-deposit the same underlying asset', () => {
  const state = deployedLowState();
  assert.equal(mintLow(state).applied, true);

  const dep1 = buildDepositInscription({
    tick: 'TEST', amt: '1000', to: CUSTODY, dep: 'dep-1',
  });
  assert.equal(state.applyTransaction(tx(MINER, dep1, 2, hash('b1')), 103, 1036).applied, true);
  assert.equal(state.balanceOf('TEST', CUSTODY), 1000n);

  const dep2 = buildDepositInscription({
    tick: 'TEST', amt: '1000', to: CUSTODY, dep: 'dep-2',
  });
  assert.equal(state.applyTransaction(tx(CUSTODY, dep2, 0, hash('b2')), 104, 1048).applied, false);
  assert.equal(state.deposits.length, 1);
});

test('QD-03: partial mint rejected while a full lot is available', () => {
  const state = deployedLowState();
  assert.equal(mintLow(state, { amt: '1' }).applied, false);
  assert.equal(state.tokens.get('TEST').minted, 0n);
  assert.equal(mintLow(state, { amt: '1000', txNonce: 2 }).applied, true);
});

test('QD-04: state root covers epochMints and replay state', () => {
  const a = deployedLowState();
  const b = deployedLowState();
  a.tokens.get('TEST').epochMints = { 1: 1 };
  b.tokens.get('TEST').epochMints = { 5: 1 };
  assert.notEqual(a.stateRoot('TEST'), b.stateRoot('TEST'));

  const c = deployedLowState();
  c.seenProofs.add('some-proof');
  assert.notEqual(a.stateRoot('TEST'), c.stateRoot('TEST'));
});

test('QD-07: log2Fixed handles integers above 2^32', () => {
  assert.equal(log2Fixed(2 ** 32), 32 * 65536);
  assert.equal(log2Fixed(2 ** 40), 40 * 65536);
  assert.equal(log2Fixed(3n * 2n ** 40n), Math.floor(Math.log2(3) * 65536) + 40 * 65536);
});

import { mineProof } from '../src/miner.js';
import { QuantumEvaluator, quantumPreimage } from '../src/quantum.js';
import {
  buildRedeemReleaseInscription,
  buildSplitInscription,
  buildTransferTrancheInscription,
  trancheIdFor,
  verifyMintProof,
} from '../src/protocol.js';

test('QD-02: tranche deposit locks asset; redeem-release is single-use', () => {
  const state = deployedLowState();
  assert.equal(mintLow(state).applied, true);
  const splitHash = hash('c1');
  const split = buildSplitInscription({ tick: 'TEST', amts: ['400', '600'] });
  assert.equal(state.applyTransaction(tx(MINER, split, 2, splitHash), 103, 1036).applied, true);
  const trancheId = trancheIdFor(11155111, 'TEST', splitHash, 0);

  const dep = buildDepositInscription({ tick: 'TEST', tranche: trancheId, to: CUSTODY, dep: 'dep-t1' });
  assert.equal(state.applyTransaction(tx(MINER, dep, 3, hash('c2')), 104, 1048).applied, true);

  // Locked tranche cannot move, merge, or be deposited again.
  const move = buildTransferTrancheInscription({ tick: 'TEST', id: trancheId, to: OTHER_ADDR });
  assert.equal(state.applyTransaction(tx(CUSTODY, move, 0, hash('c3')), 105, 1060).applied, false);
  const depAgain = buildDepositInscription({ tick: 'TEST', tranche: trancheId, to: CUSTODY, dep: 'dep-t2' });
  assert.equal(state.applyTransaction(tx(CUSTODY, depAgain, 1, hash('c4')), 105, 1060).applied, false);

  // Only custody can release; release works once; rid replay rejected.
  const release = buildRedeemReleaseInscription({ tick: 'TEST', dep: 'dep-t1', rid: 'redeem-1', to: OTHER_ADDR });
  assert.equal(state.applyTransaction(tx(MINER, release, 4, hash('c5')), 106, 1072).applied, false);
  assert.equal(state.applyTransaction(tx(CUSTODY, release, 2, hash('c6')), 106, 1072).applied, true);
  assert.equal(state.trancheBalanceOf('TEST', OTHER_ADDR), 400n);
  assert.equal(state.applyTransaction(tx(CUSTODY, release, 3, hash('c7')), 107, 1084).applied, false);
});

const OTHER_ADDR = '0x0000000000000000000000000000000000000001';

test('QD-01: genesis pins are configurable for testing', () => {
  const inscription = buildDeployInscription(DEFAULT_TOKEN);
  const custom = new IndexerState({
    chainId: 11155111,
    genesisPins: { QDCY: { deployer: MINER, inscription } },
  });
  assert.equal(custom.applyTransaction(tx(MINER, inscription), 100, 1000).applied, true);
  const pinned = new IndexerState({ chainId: 11155111 });
  assert.equal(pinned.applyTransaction(tx(MINER, inscription), 100, 1000).applied, false);
});

test('QD-05: fixed-point quantum consensus vectors', () => {
  const evaluator = new QuantumEvaluator();
  const ctx = {
    chainId: 1,
    tick: 'QDCY',
    amt: '100000',
    miner: MINER,
    anchor: 100,
    anchorHash: hash('11'),
    txNonce: 0,
  };
  const peaks = [0, 1, 2, 3, 4].map((q) => evaluator.peakPpm(quantumPreimage(ctx, 0, q)));
  assert.deepEqual(peaks, [16159, 11787, 5861, 13853, 12471]);
});

test('QD-06: miner shards sub-proofs across workers and merges', async () => {
  const ctx = {
    chainId: 11155111,
    tick: 'TEST',
    amt: '1000',
    miner: MINER,
    anchor: 101,
    anchorHash: hash('11'),
    txNonce: 1,
  };
  const result = await mineProof({ ctx, bits: 6, proofType: 'sha256', subs: 8, threads: 4 });
  assert.equal(result.qnonces.length, 8);
  assert.equal(new Set(result.qnonces).size, 8);
  assert.equal(verifyMintProof(ctx, result.qnonces, 6, 8), true);
});

test('QD-06: miner abort terminates search (anchor expiry restart path)', async () => {
  const ctx = {
    chainId: 1,
    tick: 'QDCY',
    amt: '100000',
    miner: MINER,
    anchor: 100,
    anchorHash: hash('11'),
    txNonce: 0,
  };
  const controller = new AbortController();
  const promise = mineProof({
    ctx, ppm: 900000, proofType: 'quantum', subs: 4, threads: 2,
    signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(promise, (err) => err.name === 'AbortError');
});
