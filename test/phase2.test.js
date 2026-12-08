import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IndexerState, scanBlocks, createApiServer } from '../src/indexer.js';
import {
  DEFAULT_TOKEN,
  buildCheckpointInscription,
  buildDeployInscription,
  buildMintInscription,
  buildTransferInscription,
  checkSubProof,
  decayedQuota,
  effectiveFinalSupplyEstimate,
  inscriptionToCalldataHex,
  log2Fixed,
  remainingMintable,
  requiredPpm,
} from '../src/protocol.js';
import { quantumPeakPpm, quantumPreimage } from '../src/quantum.js';

const MINER = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';
const OTHER = '0x0000000000000000000000000000000000000001';
const hash = (byte) => '0x' + byte.repeat(32);

function tx(from, inscription, nonce = 0) {
  return {
    hash: hash('aa'),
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

test('decay accounting: linear, capped, 4h delay before decay starts', () => {
  const token = { ...DEFAULT_TOKEN, deployBlock: 100, deployTimestamp: 1000 };
  // Nothing decays in the first 4h; then 21,000,000 per hour.
  assert.equal(decayedQuota(token, 0n, 1000), 0n);
  assert.equal(decayedQuota(token, 0n, 1000 + 14400), 0n);
  assert.equal(decayedQuota(token, 0n, 1000 + 14400 + 3600), 21000000n);
  assert.equal(remainingMintable(token, 0n, 1000 + 14400 + 3600), 21000000000n - 21000000n);
  assert.equal(decayedQuota(token, 0n, 1000 + 14400 + 1800), 10500000n);
  assert.equal(decayedQuota(token, 0n, 500), 0n);
  // Cap: minted + decayed + remaining == max even after the full window.
  const farFuture = 1000 + 1000 * 3600;
  assert.equal(decayedQuota(token, 5000000000n, farFuture), 16000000000n);
  assert.equal(remainingMintable(token, 5000000000n, farFuture), 0n);
  // Estimate at target pace (200 lots/h = 20M/h mint vs 21M/h decay):
  // 20/41 ≈ 48.8% of remaining is expected to be minted.
  const estimate = effectiveFinalSupplyEstimate(token, 0n, 1000);
  assert.equal(estimate, (21000000000n * 20n) / 41n);
  // Legacy token without decay parameters decays nothing.
  const legacy = { max: '1000', lim: '100', deployTimestamp: 1000 };
  assert.equal(decayedQuota(legacy, 0n, 999999), 0n);
  assert.equal(remainingMintable(legacy, 100n, 999999), 900n);
});

test('dynamic difficulty: rolling window, bounds, epoch 0, legacy', () => {
  const base = { ...DEFAULT_TOKEN, deployBlock: 0 };
  // Epoch 0 (first 30 blocks): no adjustment, base 135,000 ppm.
  assert.equal(requiredPpm(0n, { ...base, epochMints: {} }, 0).ppm, 135000);
  assert.equal(requiredPpm(0n, { ...base, epochMints: {} }, 29).adjustment, 0);
  // Rolling 10-epoch window at target (200 lots): no adjustment.
  const atTarget = {};
  for (let e = 0; e < 10; e++) atTarget[e] = 20;
  const steady = requiredPpm(0n, { ...base, epochMints: atTarget }, 300);
  assert.equal(steady.windowLots, 200);
  assert.equal(steady.windowTarget, 200);
  assert.equal(steady.adjustment, 0);
  // Double the window target: about +8,000 ppm. Below target: never eases
  // below the supply curve (adjustment floor 0).
  const doubled = {};
  for (let e = 0; e < 10; e++) doubled[e] = 40;
  const up = requiredPpm(0n, { ...base, epochMints: doubled }, 300);
  assert.ok(up.adjustment > 7000 && up.adjustment < 9000, `up ${up.adjustment}`);
  const down = requiredPpm(0n, { ...base, epochMints: { 0: 0 } }, 300);
  assert.equal(down.adjustment, 0);
  assert.equal(down.ppm, 135000);
  // First-epoch burst (e.g. 300 GPUs x 12 lots) is corrected from epoch 1:
  // window 3,600 lots vs scaled target 20 -> adjustment caps at +24,000.
  const burst = requiredPpm(0n, { ...base, epochMints: { 0: 3600 } }, 30);
  assert.equal(burst.adjustment, 24000);
  assert.equal(burst.ppm, 159000);
  // Bounds: huge window at full supply caps at ppmMax.
  const capped = requiredPpm(21000000000n, { ...base, epochMints: { 0: 100000 } }, 30);
  assert.equal(capped.ppm, 224000);
  assert.equal(capped.adjustment, 24000);
  // Legacy token without epoch parameters: curve only.
  const legacy = { max: '21000000000', ppm: 65000, ppmCurve: 20000 };
  assert.equal(requiredPpm(0n, legacy, 99999).ppm, 65000);
  // Integer log2 is exact at powers of two and close elsewhere.
  assert.equal(log2Fixed(1), 0);
  assert.equal(log2Fixed(2), 65536);
  assert.equal(log2Fixed(1024), 10 * 65536);
  assert.ok(Math.abs(log2Fixed(201) / 65536 - Math.log2(201)) < 0.001);
});

const SHA_TOKEN = {
  tick: 'TEST',
  max: '1000',
  lim: '1000',
  proof: 'sha256',
  bits: 4,
  curve: 0,
  drift: 32,
  delay: 0,
  subs: 1,
  decayPerHour: '3600', // 1 per second
  epochBlocks: 300,
  targetLotsPerEpoch: 200,
  ppmMin: 50000,
  ppmMax: 95000,
};

const SHA_TOKEN_NODECAY = { ...SHA_TOKEN, decayPerHour: '0' };

function shaMintTx({ amt = '1000', anchor = 100, anchorHash = hash('10'), txNonce = 1 } = {}) {
  const ctx = {
    chainId: 11155111,
    tick: 'TEST',
    amt,
    miner: MINER,
    anchor,
    anchorHash,
    txNonce,
  };
  const qnonces = findShaProof(ctx, SHA_TOKEN.bits, SHA_TOKEN.subs);
  return tx(MINER, buildMintInscription({ tick: 'TEST', amt, anchor, anchorHash, qnonces }), txNonce);
}

test('indexer rejects mint exceeding decayed remaining quota', () => {
  const state = new IndexerState({ chainId: 11155111 });
  state.recordBlock(100, hash('10'), 1000);
  assert.equal(
    state.applyTransaction(tx(MINER, buildDeployInscription(SHA_TOKEN)), 100, 1000).applied,
    true
  );
  // 500 seconds later 500 of 1000 quota has decayed; a full-lot mint fails.
  const tooBig = state.applyTransaction(shaMintTx({ amt: '1000', txNonce: 1 }), 101, 1500);
  assert.equal(tooBig.applied, false);
  assert.match(tooBig.reason, /remaining mintable/);
  // Minting exactly the remaining 500 succeeds and exhausts the quota.
  const exact = state.applyTransaction(shaMintTx({ amt: '500', txNonce: 2 }), 101, 1500);
  assert.equal(exact.applied, true, exact.reason);
  const summary = state.tokenSummary(state.tokens.get('TEST'), 1500);
  assert.equal(summary.minted, '500');
  assert.equal(summary.decayed, '500');
  assert.equal(summary.remaining, '0');
  assert.equal(summary.exhausted, true);
});

test('epoch-boundary validation uses dynamic difficulty of mint block epoch', () => {
  const token = {
    tick: 'TEST',
    max: '21000000000',
    lim: '100000',
    proof: 'quantum',
    ppm: 20000,
    ppmCurve: 0,
    drift: 32,
    delay: 1,
    subs: 1,
    decayPerHour: '0',
    epochBlocks: 10,
    targetLotsPerEpoch: 1,
    ppmMin: 1,
    ppmMax: 1000000,
  };
  const state = new IndexerState({ chainId: 11155111 });
  state.recordBlock(100, hash('10'), 1000);
  assert.equal(
    state.applyTransaction(tx(MINER, buildDeployInscription(token)), 100, 1000).applied,
    true
  );
  state.recordBlock(101, hash('11'), 1012);

  const findQuantum = (ctx, minPpm, maxPpm = Infinity) => {
    for (let q = 0; ; q++) {
      const peak = quantumPeakPpm(quantumPreimage(ctx, 0, q));
      if (peak >= minPpm && peak < maxPpm) return q;
    }
  };
  const mintAt = (block, anchor, anchorHash, txNonce, minPpm, maxPpm) => {
    const ctx = {
      chainId: 11155111,
      tick: 'TEST',
      amt: '100000',
      miner: MINER,
      anchor,
      anchorHash,
      txNonce,
    };
    const q = findQuantum(ctx, minPpm, maxPpm);
    const inscription = buildMintInscription({
      tick: 'TEST',
      amt: '100000',
      anchor,
      anchorHash,
      qnonces: [q],
      proof: 'quantum',
    });
    return state.applyTransaction(tx(MINER, inscription, txNonce), block, 1000 + block);
  };

  // Two lots in epoch 0 (blocks 100-109) at base 20,000 ppm.
  assert.equal(mintAt(102, 101, hash('11'), 1, 20000).applied, true);
  assert.equal(mintAt(103, 101, hash('11'), 2, 20000).applied, true);

  // Epoch 1 (block 110+): prev lots 2 vs target 1 => adjustment
  // floor(8000*log2(3/2)) = 4679, required 24,679 ppm.
  const required = requiredPpm(200000n, state.tokens.get('TEST'), 110);
  assert.equal(required.epoch, 1);
  assert.equal(required.prevEpochLots, 2);
  assert.equal(required.ppm, 24679);

  state.recordBlock(109, hash('19'), 1108);
  // Proof meeting only the old base threshold is now rejected.
  const weak = mintAt(110, 109, hash('19'), 3, 20000, 24679);
  assert.equal(weak.applied, false);
  assert.match(weak.reason, /invalid proof/);
  // Proof meeting the adjusted threshold is accepted.
  const strong = mintAt(110, 109, hash('19'), 4, 24679);
  assert.equal(strong.applied, true, strong.reason);
  assert.equal(strong.ppm, 24679);
  assert.equal(strong.adjustment, 4679);
});

function block(number, hashByte, parentByte, transactions = [], timestamp = 1000 + number * 12) {
  return {
    number,
    hash: hash(hashByte),
    parentHash: parentByte ? hash(parentByte) : null,
    timestamp,
    transactions,
  };
}

test('reorg rollback and re-apply via journal', () => {
  const state = new IndexerState({ chainId: 11155111 });
  state.ingestBlock(block(100, '10', '0f', [tx(MINER, buildDeployInscription(SHA_TOKEN_NODECAY), 0)]));
  state.ingestBlock(block(101, '11', '10', [shaMintTx({ amt: '1000', txNonce: 1 })]));
  state.ingestBlock(
    block(102, '12', '11', [
      tx(MINER, buildTransferInscription({ tick: 'TEST', amt: '400', to: OTHER }), 2),
    ])
  );
  assert.equal(state.balanceOf('TEST', MINER), 600n);
  assert.equal(state.balanceOf('TEST', OTHER), 400n);

  // Reorg: blocks 101-102 replaced by empty canonical blocks.
  const reorged = state.ingestBlock(block(101, '21', '10', []));
  assert.equal(reorged.reorged, true);
  state.ingestBlock(block(102, '22', '21', []));
  assert.equal(state.balanceOf('TEST', MINER), 0n);
  assert.equal(state.balanceOf('TEST', OTHER), 0n);
  assert.equal(state.tokens.get('TEST').minted, 0n);
  assert.equal(state.lastBlock, 102);

  // New canonical mint applies on top.
  state.ingestBlock(block(103, '23', '22', [shaMintTx({ amt: '1000', txNonce: 5 })]));
  assert.equal(state.balanceOf('TEST', MINER), 1000n);

  // Journal replay reproduces the live state root.
  const replay = state.replayJournal();
  assert.equal(replay.match, true, JSON.stringify(replay));

  // Journal survives JSON persistence and still replays.
  const restored = IndexerState.fromJSON(JSON.parse(JSON.stringify(state.toJSON())));
  assert.equal(restored.balanceOf('TEST', MINER), 1000n);
  assert.equal(restored.replayJournal().match, true);
  assert.equal(restored.stateRoot('TEST'), state.stateRoot('TEST'));
});

test('scanBlocks detects reorg by parent mismatch and confirmation lag works', async () => {
  const chain = new Map();
  const put = (b) =>
    chain.set(b.number, {
      hash: b.hash,
      parentHash: b.parentHash,
      timestamp: '0x' + b.timestamp.toString(16),
      transactions: b.transactions,
    });
  put(block(100, '10', '0f', [tx(MINER, buildDeployInscription(SHA_TOKEN_NODECAY), 0)]));
  put(block(101, '11', '10', [shaMintTx({ amt: '1000', txNonce: 1 })]));
  put(block(102, '12', '11', []));
  const rpc = async (method, params) => {
    if (method === 'eth_blockNumber') return '0x' + (103).toString(16);
    const n = Number(BigInt(params[0]));
    return chain.get(n) ?? null;
  };
  const state = new IndexerState({ chainId: 11155111 });
  // Confirmation lag: tip 103, target 102.
  await scanBlocks(state, rpc, 100, 102);
  assert.equal(state.lastBlock, 102);
  assert.equal(state.balanceOf('TEST', MINER), 1000n);

  // Canonical chain reorgs 101-102 away; block 103 points at the new 102.
  put(block(101, '21', '10', []));
  put(block(102, '22', '21', []));
  put(block(103, '23', '22', []));
  await scanBlocks(state, rpc, 100, 103);
  assert.equal(state.lastBlock, 103);
  assert.equal(state.balanceOf('TEST', MINER), 0n);
  assert.equal(state.tokens.get('TEST').minted, 0n);
});

test('checkpoint inscriptions: match and mismatch recorded, API serves root', async () => {
  const state = new IndexerState({ chainId: 11155111 });
  state.ingestBlock(block(100, '10', '0f', [tx(MINER, buildDeployInscription(SHA_TOKEN_NODECAY), 0)]));
  state.ingestBlock(block(101, '11', '10', [shaMintTx({ amt: '1000', txNonce: 1 })]));

  const record = state.checkpoint('TEST', 101);
  assert.match(record.root, /^0x[0-9a-f]{64}$/);
  assert.equal(record.minted, '1000');

  // Correct checkpoint anchored in a later block verifies against height 101.
  const good = tx(
    MINER,
    buildCheckpointInscription({ tick: 'TEST', height: 101, root: record.root }),
    2
  );
  state.ingestBlock(block(102, '12', '11', [good]));
  assert.equal(state.checkpoints.length, 1);
  assert.equal(state.checkpoints[0].match, true);
  assert.equal(state.checkpoints[0].computedRoot, record.root);

  // Wrong root is recorded as a mismatch, not silently accepted.
  const bad = tx(
    MINER,
    buildCheckpointInscription({ tick: 'TEST', height: 101, root: hash('ff') }),
    3
  );
  state.ingestBlock(block(103, '13', '12', [bad]));
  assert.equal(state.checkpoints.length, 2);
  assert.equal(state.checkpoints[1].match, false);
  assert.equal(state.checkpoints[1].computedRoot, record.root);

  // API: /api/checkpoint and /api/checkpoints.
  const server = createApiServer(state, {});
  await new Promise((resolve) => server.listen(0, resolve));
  try {
    const port = server.address().port;
    const cp = await (await fetch(`http://127.0.0.1:${port}/api/checkpoint?tick=TEST&height=101`)).json();
    assert.equal(cp.root, record.root);
    const list = await (await fetch(`http://127.0.0.1:${port}/api/checkpoints`)).json();
    assert.equal(list.checkpoints.length, 2);
    const overview = await (await fetch(`http://127.0.0.1:${port}/api/overview`)).json();
    assert.equal(overview.tokens[0].decayed, '0');
    assert.equal(overview.tokens[0].remaining, '0');
  } finally {
    server.close();
  }
});
