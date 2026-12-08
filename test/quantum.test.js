import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  QuantumEvaluator,
  quantumPreimage,
  quantumPeakPpm,
  checkQuantumSubProof,
  verifyQuantumMintProof,
  expectedQuantumTriesPerSubProof,
  DIM,
} from '../src/quantum.js';
import {
  DEFAULT_TOKEN,
  buildDeployInscription,
  buildMintInscription,
  inscriptionToCalldataHex,
  parseInscriptionText,
  encodeInscription,
  difficultyPpm,
} from '../src/protocol.js';
import { IndexerState } from '../src/indexer.js';

const CTX = {
  chainId: 11155111,
  tick: 'TEST',
  amt: '1000',
  miner: '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf',
  anchor: 100,
  anchorHash: '0x' + '11'.repeat(32),
  txNonce: 0,
};

function findQuantumProof(ctx, thresholdPpm, subs) {
  const evaluator = new QuantumEvaluator();
  const qnonces = [];
  let candidate = 0;
  while (qnonces.length < subs) {
    if (checkQuantumSubProof(ctx, qnonces.length, candidate, thresholdPpm, evaluator)) {
      qnonces.push(candidate);
    }
    candidate++;
  }
  return qnonces;
}

test('quantum state vector is normalized and deterministic', () => {
  const evaluator = new QuantumEvaluator();
  const seed = quantumPreimage(CTX, 0, 42);
  const first = evaluator.simulate(seed);
  assert.ok(Math.abs(first.norm - 1) < 1e-3, `norm ${first.norm}`); // fixed-point truncation drift
  assert.equal(evaluator.re.length, DIM);
  assert.ok(first.peakPpm > 0 && first.peakPpm <= 1000000);

  const second = evaluator.simulate(seed);
  assert.equal(second.peakPpm, first.peakPpm);
  assert.equal(second.peakIndex, first.peakIndex);
  assert.equal(quantumPeakPpm(seed), first.peakPpm);

  // Different qnonce almost surely gives a different circuit/peak.
  const other = evaluator.simulate(quantumPreimage(CTX, 0, 43));
  assert.notEqual(other.peakIndex, first.peakIndex);
});

test('quantum proof generate and verify at low threshold', () => {
  const threshold = 20000;
  const subs = 4;
  const qnonces = findQuantumProof(CTX, threshold, subs);
  const verification = verifyQuantumMintProof(CTX, qnonces, threshold, subs);
  assert.equal(verification.valid, true);
  assert.equal(verification.peaks.length, subs);
  assert.ok(verification.peaks.every((p) => p >= threshold));

  // Bound to miner: the same qnonces do not verify for another address.
  const otherMiner = { ...CTX, miner: '0x0000000000000000000000000000000000000001' };
  assert.equal(verifyQuantumMintProof(otherMiner, qnonces, threshold, subs).valid, false);

  // Wrong count / duplicates fail.
  assert.equal(verifyQuantumMintProof(CTX, qnonces.slice(0, 3), threshold, subs).valid, false);
  assert.equal(
    verifyQuantumMintProof(CTX, [qnonces[0], qnonces[0], qnonces[2], qnonces[3]], threshold, subs).valid,
    false
  );
});

test('quantum difficulty curve rises with minted supply', () => {
  const token = { ...DEFAULT_TOKEN };
  assert.equal(token.proof, 'quantum');
  assert.equal(difficultyPpm(0n, token), 135000);
  assert.equal(difficultyPpm(10500000000n, token), 178030); // 50% steep curve
  assert.equal(difficultyPpm(21000000000n, token), 200000);
  let previous = 0;
  for (let pct = 0; pct <= 100; pct += 5) {
    const ppm = difficultyPpm((21000000000n * BigInt(pct)) / 100n, token);
    assert.ok(ppm >= previous, 'monotonic');
    previous = ppm;
  }
  assert.ok(expectedQuantumTriesPerSubProof(57000) > expectedQuantumTriesPerSubProof(39000));
  // Calibrated base work: 128 sub-proofs at 135,000 ppm ≈ 4.5M expected
  // evaluations per mint (~30s at 150,000 eval/s on an RTX 4070-class GPU).
  const baseEvals = DEFAULT_TOKEN.subs * expectedQuantumTriesPerSubProof(DEFAULT_TOKEN.ppm);
  assert.ok(baseEvals > 3.5e6 && baseEvals < 6e6, `base evals ${baseEvals}`);
  // Crowded cap (+24,000 ppm adjustment, before supply curve) multiplies
  // expected work roughly 2.8x on the measured table (~85s/lot for that
  // GPU; tail-fit variants give up to ~160s, inside the 1-3 min band).
  const capMultiplier =
    expectedQuantumTriesPerSubProof(DEFAULT_TOKEN.ppm + 24000) /
    expectedQuantumTriesPerSubProof(DEFAULT_TOKEN.ppm);
  assert.ok(capMultiplier > 2.5 && capMultiplier < 6, `cap multiplier ${capMultiplier}`);
});

test('quantum deploy/mint inscriptions round-trip', () => {
  const deploy = buildDeployInscription();
  assert.equal(deploy.proof, 'quantum');
  assert.equal(deploy.ppm, 135000);
  assert.equal(deploy.ppmCurve, 65000);
  assert.equal(deploy.subs, 128);
  assert.equal(deploy.decay, '21000000');
  assert.equal(deploy.epoch, 30);
  assert.equal(deploy.target, 20);
  assert.equal(deploy.window, 10);
  assert.equal(deploy.ppmMin, 135000);
  assert.equal(deploy.ppmMax, 225000);
  assert.deepEqual(parseInscriptionText(encodeInscription(deploy)), deploy);

  const mint = buildMintInscription({
    tick: 'TEST',
    amt: '1000',
    anchor: 123,
    anchorHash: '0x' + 'ab'.repeat(32),
    qnonces: [1, 2, 3, 4],
    proof: 'quantum',
  });
  assert.deepEqual(parseInscriptionText(encodeInscription(mint)), mint);
});

test('indexer accepts valid quantum mint and rejects invalid', () => {
  const miner = CTX.miner;
  const anchorHash = '0x' + '22'.repeat(32);
  const token = {
    tick: 'TEST',
    max: '10000',
    lim: '1000',
    proof: 'quantum',
    ppm: 15000,
    ppmCurve: 0,
    drift: 32,
    delay: 5,
    subs: 2,
  };
  const tx = (inscription, nonce) => ({
    hash: '0x' + 'aa'.repeat(32),
    from: miner,
    to: miner,
    value: '0x0',
    input: inscriptionToCalldataHex(inscription),
    nonce,
  });

  const state = new IndexerState({ chainId: 11155111 });
  state.recordBlock(100, '0x' + '10'.repeat(32));
  assert.equal(state.applyTransaction(tx(buildDeployInscription(token), 0), 100).applied, true);
  state.recordBlock(105, anchorHash);

  const ctx = { chainId: 11155111, tick: 'TEST', amt: '1000', miner, anchor: 105, anchorHash, txNonce: 1 };
  const qnonces = findQuantumProof(ctx, token.ppm, token.subs);
  const good = buildMintInscription({
    tick: 'TEST', amt: '1000', anchor: 105, anchorHash, qnonces, proof: 'quantum',
  });
  const mintResult = state.applyTransaction(tx(good, 1), 110);
  assert.equal(mintResult.applied, true, mintResult.reason);
  assert.equal(mintResult.proof, 'quantum');
  assert.equal(mintResult.ppm, 15000);
  assert.equal(state.balanceOf('TEST', miner), 1000n);
  assert.equal(state.tokenSummary(state.tokens.get('TEST')).ppm, 15000);

  // Invalid proof: pick qnonces that verifiably fail the threshold.
  const badCtx = { ...ctx, txNonce: 2 };
  let badQ = 0;
  while (checkQuantumSubProof(badCtx, 0, badQ, token.ppm)) badQ++;
  const bad = buildMintInscription({
    tick: 'TEST', amt: '1000', anchor: 105, anchorHash, qnonces: [badQ, badQ + 1], proof: 'quantum',
  });
  assert.equal(verifyQuantumMintProof(badCtx, [badQ, badQ + 1], token.ppm, token.subs).valid, false);
  assert.equal(state.applyTransaction(tx(bad, 2), 110).applied, false);
  assert.equal(state.balanceOf('TEST', miner), 1000n);

  // Proof-type mismatch is rejected even with otherwise valid qnonces.
  const mismatchCtx = { ...ctx, txNonce: 3 };
  const mismatchQ = findQuantumProof(mismatchCtx, token.ppm, token.subs);
  const mismatch = buildMintInscription({
    tick: 'TEST', amt: '1000', anchor: 105, anchorHash, qnonces: mismatchQ, proof: 'sha256',
  });
  assert.equal(state.applyTransaction(tx(mismatch, 3), 110).applied, false);
});
