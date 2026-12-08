import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IndexerState } from '../src/indexer.js';
import {
  allowedMintAmounts,
  buildDeployInscription,
  buildMintInscription,
  checkSubProof,
  inscriptionToCalldataHex,
  isAllowedMintAmount,
  mintMilliLots,
  windowMintStats,
} from '../src/protocol.js';

const MINER = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';
const hash = (byte) => '0x' + byte.repeat(32);
const TOKEN = {
  tick: 'TEST', max: '100000', lim: '1000', proof: 'sha256', bits: 4,
  curve: 0, drift: 32, delay: 0, subs: 1,
  decay: '0', epoch: 30, target: 20, window: 10,
};
function tx(from, inscription, nonce = 0) {
  return { hash: hash('aa'), from, to: from, value: '0x0', input: inscriptionToCalldataHex(inscription), nonce };
}
function deployed() {
  const state = new IndexerState({ chainId: 11155111 });
  state.recordBlock(100, hash('10'), 1000);
  assert.equal(state.applyTransaction(tx(MINER, buildDeployInscription(TOKEN)), 100, 1000).applied, true);
  state.recordBlock(101, hash('11'), 1012);
  return state;
}
function mint(state, amt, txNonce) {
  const ctx = { chainId: 11155111, tick: 'TEST', amt, miner: MINER, anchor: 101, anchorHash: hash('11'), txNonce };
  let q = 0;
  while (!checkSubProof(ctx, 0, q, TOKEN.bits)) q++;
  const ins = buildMintInscription({ tick: 'TEST', amt, anchor: 101, anchorHash: hash('11'), qnonces: [q] });
  return state.applyTransaction(tx(MINER, ins, txNonce), 102, 1024);
}

test('half/full lot amounts only (50k/100k for QDCY)', () => {
  assert.deepEqual(allowedMintAmounts({ lim: '100000' }), [50000n, 100000n]);
  const state = deployed();
  assert.equal(mint(state, '750', 1).applied, false);
  assert.equal(mint(state, '1', 2).applied, false);
  assert.equal(mint(state, '500', 3).applied, true);
  assert.equal(mint(state, '1000', 4).applied, true);
  assert.equal(state.tokens.get('TEST').minted, 1500n);
});

test('half lot meters 0.5 lot in epoch/FOMO/difficulty window', () => {
  assert.equal(mintMilliLots({ lim: '100000' }, 50000n), 500);
  assert.equal(mintMilliLots({ lim: '100000' }, 100000n), 1000);
  const state = deployed();
  assert.equal(mint(state, '500', 1).applied, true);
  const token = state.tokens.get('TEST');
  assert.deepEqual(token.epochMintMilliLots, { 0: 500 });
  const stats = windowMintStats(token, 130); // epoch 1: window covers epoch 0
  assert.equal(stats.windowMilliLots, 500);
  assert.equal(stats.windowLots, 0.5);
  assert.equal(stats.rollingRateMilli, 500); // 0.5 lot in trailing hour window
});

test('final partial below half lot allowed at exhaustion', () => {
  const token = { ...TOKEN, max: '1400', decayPerHour: 0, deployTimestamp: 1000, deployBlock: 100, epochBlocks: 30, windowEpochs: 10, targetLotsPerEpoch: 20 };
  // minted 1000 of 1400 -> remaining 400 < half lot 500
  assert.equal(isAllowedMintAmount(token, 400n, 1000n, 1000, 102), true);
  assert.equal(isAllowedMintAmount(token, 399n, 1000n, 1000, 102), false);
  assert.equal(isAllowedMintAmount(token, 500n, 0n, 1000, 102), true);
  assert.equal(isAllowedMintAmount(token, 750n, 0n, 1000, 102), false);
});
