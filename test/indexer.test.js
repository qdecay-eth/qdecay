import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IndexerState } from '../src/indexer.js';
import {
  buildDeployInscription,
  buildMintInscription,
  buildTransferInscription,
  inscriptionToCalldataHex,
  checkSubProof,
} from '../src/protocol.js';

const MINER = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';
const OTHER = '0x0000000000000000000000000000000000000001';
const ANCHOR_HASH = '0x' + '22'.repeat(32);

// Low-difficulty token so tests find proofs instantly.
const TOKEN = { tick: 'TEST', max: '10000', lim: '1000', bits: 6, curve: 0, drift: 32, delay: 5, subs: 2 };

function findProof(ctx, bits, subs) {
  const qnonces = [];
  let candidate = 0;
  while (qnonces.length < subs) {
    if (checkSubProof(ctx, qnonces.length, candidate, bits)) qnonces.push(candidate);
    candidate++;
  }
  return qnonces;
}

function tx(from, inscription, nonce = 0) {
  return {
    hash: '0x' + 'aa'.repeat(32),
    from,
    to: from,
    value: '0x0',
    input: inscriptionToCalldataHex(inscription),
    nonce,
  };
}

function deployedState() {
  const state = new IndexerState({ chainId: 11155111 });
  state.recordBlock(100, '0x' + '10'.repeat(32));
  const result = state.applyTransaction(tx(MINER, buildDeployInscription(TOKEN)), 100);
  assert.equal(result.applied, true);
  state.recordBlock(105, ANCHOR_HASH);
  return state;
}

function mintTx(state, { anchor = 105, txNonce = 1, amt = '1000', block = 110 } = {}) {
  const ctx = {
    chainId: 11155111,
    tick: 'TEST',
    amt,
    miner: MINER,
    anchor,
    anchorHash: ANCHOR_HASH,
    txNonce,
  };
  const qnonces = findProof(ctx, TOKEN.bits, TOKEN.subs);
  const inscription = buildMintInscription({ tick: 'TEST', amt, anchor, anchorHash: ANCHOR_HASH, qnonces });
  return { transaction: tx(MINER, inscription, txNonce), block };
}

test('indexer accounting: deploy + mint + transfer', () => {
  const state = deployedState();

  const { transaction, block } = mintTx(state);
  const mintResult = state.applyTransaction(transaction, block);
  assert.equal(mintResult.applied, true, mintResult.reason);
  assert.equal(state.balanceOf('TEST', MINER), 1000n);
  assert.equal(state.tokens.get('TEST').minted, 1000n);

  const transfer = tx(MINER, buildTransferInscription({ tick: 'TEST', amt: '400', to: OTHER }), 2);
  const transferResult = state.applyTransaction(transfer, 111);
  assert.equal(transferResult.applied, true, transferResult.reason);
  assert.equal(state.balanceOf('TEST', MINER), 600n);
  assert.equal(state.balanceOf('TEST', OTHER), 400n);

  const overview = state.overview();
  assert.equal(overview.tokens[0].minted, '1000');
  assert.equal(overview.tokens[0].holderCount, 2);
});

test('indexer rejects invalid operations', () => {
  const state = deployedState();

  // Duplicate deploy.
  assert.equal(state.applyTransaction(tx(MINER, buildDeployInscription(TOKEN)), 101).applied, false);

  // Mint over per-mint limit.
  const overLimit = mintTx(state, { amt: '1001', txNonce: 7 });
  assert.equal(state.applyTransaction(overLimit.transaction, overLimit.block).applied, false);

  // Anchor too fresh (delay): mint in block 107, anchor 105, delay 5.
  const tooFresh = mintTx(state, { txNonce: 8 });
  assert.equal(state.applyTransaction(tooFresh.transaction, 107).applied, false);

  // Anchor expired (drift): mint in block 200, anchor 105, drift 32.
  const expired = mintTx(state, { txNonce: 9 });
  assert.equal(state.applyTransaction(expired.transaction, 200).applied, false);

  // Bad proof.
  const badInscription = buildMintInscription({
    tick: 'TEST',
    amt: '1000',
    anchor: 105,
    anchorHash: ANCHOR_HASH,
    qnonces: [0, 1],
  });
  assert.equal(state.applyTransaction(tx(MINER, badInscription, 10), 110).applied, false);

  // Valid mint, then replay of the same proof is rejected.
  const good = mintTx(state, { txNonce: 11 });
  assert.equal(state.applyTransaction(good.transaction, good.block).applied, true);
  assert.equal(state.applyTransaction(good.transaction, good.block).applied, false);

  // Transfer more than balance.
  const tooMuch = tx(MINER, buildTransferInscription({ tick: 'TEST', amt: '9999', to: OTHER }), 12);
  assert.equal(state.applyTransaction(tooMuch, 112).applied, false);

  // Non-self-transfer and value-bearing txs are ignored.
  const notSelf = { ...tx(MINER, buildTransferInscription({ tick: 'TEST', amt: '1', to: OTHER }), 13), to: OTHER };
  assert.equal(state.applyTransaction(notSelf, 112).applied, false);
});

test('indexer state JSON round-trip', () => {
  const state = deployedState();
  const { transaction, block } = mintTx(state);
  state.applyTransaction(transaction, block);
  const restored = IndexerState.fromJSON(JSON.parse(JSON.stringify(state.toJSON())));
  assert.equal(restored.balanceOf('TEST', MINER), 1000n);
  assert.equal(restored.tokens.get('TEST').minted, 1000n);
  assert.equal(restored.lastBlock, state.lastBlock);
});
