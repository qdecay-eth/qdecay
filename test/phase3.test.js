import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IndexerState, createApiServer } from '../src/indexer.js';
import {
  DEFAULT_TOKEN,
  buildDeployInscription,
  buildDepositInscription,
  buildMergeInscription,
  buildMintInscription,
  buildSplitInscription,
  buildTransferTrancheInscription,
  checkSubProof,
  epochBurnBps,
  fomoAlpha,
  inscriptionToCalldataHex,
  maxMintAmount,
  parseInscriptionText,
  trancheIdFor,
} from '../src/protocol.js';
import {
  decodeUint256,
  depositIdHash,
  encodeBurnToRedeemCall,
  encodeMintForDepositCall,
  encodeTotalSupplyCall,
  functionSelector,
  inscriptionToWrapped,
  wrappedToInscription,
} from '../src/wrapper.js';

const MINER = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';
const OTHER = '0x0000000000000000000000000000000000000001';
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

function tokenAtRate(rate) {
  const token = { ...DEFAULT_TOKEN, deployBlock: 0, epochMints: {} };
  for (let e = 0; e < 10; e++) token.epochMints[e] = rate / 10;
  return token;
}

test('FOMO alpha: tiered by rolling rate, dynamic up/down', () => {
  assert.equal(fomoAlpha(tokenAtRate(200), 300).alphaMilli, 0);
  assert.equal(fomoAlpha(tokenAtRate(250), 300).alphaMilli, 200);
  assert.equal(fomoAlpha(tokenAtRate(350), 300).alphaMilli, 300);
  assert.equal(fomoAlpha(tokenAtRate(450), 300).alphaMilli, 500);
  assert.equal(fomoAlpha(tokenAtRate(600), 300).alphaMilli, 800);
  
  
  assert.equal(fomoAlpha(tokenAtRate(6400), 300).alphaMilli, 800);
  assert.equal(fomoAlpha(tokenAtRate(20000), 300).alphaMilli, 800);
  // Rolling rate is lots in the trailing window (10 epochs = 1 hour).
  assert.equal(fomoAlpha(tokenAtRate(400), 300).rollingRateMilli, 400000);
  // Legacy token without FOMO fields never activity-decays.
  const legacy = { ...tokenAtRate(20000), fomoRate: null, fomoAlphaCapMilli: null };
  assert.equal(fomoAlpha(legacy, 300).alphaMilli, 0);
});

test('epoch burn bps: zero at/below 1600, calibrated curve, 60% cap', () => {
  assert.equal(epochBurnBps(tokenAtRate(1600), 300).burnBps, 0);
  assert.equal(epochBurnBps(tokenAtRate(3200), 300).burnBps, 2200);
  assert.equal(epochBurnBps(tokenAtRate(6400), 300).burnBps, 3900);
  assert.equal(epochBurnBps(tokenAtRate(12800), 300).burnBps, 5600);
  assert.equal(epochBurnBps(tokenAtRate(20000), 300).burnBps, 6000);
  const legacy = { ...tokenAtRate(20000), fomoBurnRate: null };
  assert.equal(epochBurnBps(legacy, 300).burnBps, 0);
});

const FOMO_TOKEN = {
  tick: 'TEST',
  max: '100000000',
  lim: '1000',
  proof: 'sha256',
  bits: 4,
  curve: 0,
  drift: 32,
  delay: 0,
  subs: 1,
  decayPerHour: '0',
  epochBlocks: 30,
  targetLotsPerEpoch: 20,
  windowEpochs: 10,
  fomoRate: 200,
  fomoAlphaCapMilli: 800,
  fomoBurnRate: 1600,
  fomoBurnBaseBps: 500,
  fomoBurnSlopeBps: 1700,
  fomoBurnCapBps: 6000,
};

function shaMintTx({ amt = '1000', anchor = 399, anchorHash = hash('10'), txNonce = 1 } = {}) {
  const ctx = { chainId: 11155111, tick: 'TEST', amt, miner: MINER, anchor, anchorHash, txNonce };
  const qnonces = findShaProof(ctx, FOMO_TOKEN.bits, FOMO_TOKEN.subs);
  return tx(MINER, buildMintInscription({ tick: 'TEST', amt, anchor, anchorHash, qnonces }), txNonce);
}

function deployedState() {
  const state = new IndexerState({ chainId: 11155111 });
  state.recordBlock(100, hash('10'), 1000);
  assert.equal(
    state.applyTransaction(tx(MINER, buildDeployInscription(FOMO_TOKEN)), 100, 1000).applied,
    true
  );
  state.recordBlock(399, hash('10'), 2000);
  return state;
}

test('indexer FOMO mint burns alpha x amount; normal regime burns nothing', () => {
  // Normal regime: rolling rate exactly 200 lots/hour -> alpha 0.
  const normal = deployedState();
  const normalToken = normal.tokens.get('TEST');
  for (let e = 0; e < 10; e++) normalToken.epochMints[e] = 20;
  normalToken.lastBurnEpoch = 9;
  const normalMint = normal.applyTransaction(shaMintTx({ txNonce: 1 }), 400, 2000);
  assert.equal(normalMint.applied, true, normalMint.reason);
  assert.equal(normalMint.alphaMilli, 0);
  assert.equal(normalMint.activityDecay, '0');
  assert.equal(normalToken.activityDecayed, 0n);

  // FOMO regime: rolling rate 400 lots/hour -> alpha 0.3, burn 300 of quota.
  const fomo = deployedState();
  const fomoToken = fomo.tokens.get('TEST');
  for (let e = 0; e < 10; e++) fomoToken.epochMints[e] = 40;
  fomoToken.lastBurnEpoch = 9;
  const fomoMint = fomo.applyTransaction(shaMintTx({ txNonce: 1 }), 400, 2000);
  assert.equal(fomoMint.applied, true, fomoMint.reason);
  assert.equal(fomoMint.alphaMilli, 300);
  assert.equal(fomoMint.activityDecay, '300');
  assert.equal(fomoToken.minted, 1000n);
  assert.equal(fomoToken.activityDecayed, 300n);
  const summary = fomo.tokenSummary(fomoToken, 2000);
  assert.equal(summary.activityDecayed, '300');
  assert.equal(summary.timeDecayed, '0');
  assert.equal(summary.epochBurned, '0');
  assert.equal(summary.remaining, String(100000000 - 1300));
  assert.equal(summary.fomoAlpha, 0.3);
  assert.equal(summary.rollingRateLotsPerHour, 400);
});

test('epoch burn applies once per epoch and mint validation accounts for it', () => {
  const state = deployedState();
  const token = state.tokens.get('TEST');
  for (let e = 0; e < 10; e++) token.epochMints[e] = 320; // R = 3200 lots/hour
  token.lastBurnEpoch = 9;
  // Mint in epoch 10 first triggers the epoch burn: 2200 bps of remaining.
  const result = state.applyTransaction(shaMintTx({ txNonce: 1 }), 400, 2000);
  assert.equal(result.applied, true, result.reason);
  assert.equal(token.epochBurned, 22000000n); // 22% of 100,000,000
  assert.equal(token.lastEpochBurnAmount, 22000000n);
  assert.equal(token.lastEpochBurnBps, 2200);
  // Alpha at R3200 is 0.8, so the 1000 mint also burned 800 activity quota.
  assert.equal(result.alphaMilli, 800);
  assert.equal(token.activityDecayed, 800n);
  const summary = state.tokenSummary(token, 2000);
  assert.equal(summary.epochBurned, '22000000');
  assert.equal(summary.lastEpochBurned, '22000000');
  assert.equal(summary.currentEpochBurnBps, 2200);
  // A second mint in the same epoch does not burn again.
  const again = state.applyTransaction(shaMintTx({ txNonce: 2 }), 401, 2012);
  assert.equal(again.applied, true, again.reason);
  assert.equal(token.epochBurned, 22000000n);
});

test('end of quota: maxMintAmount fits amount plus its own activity decay', () => {
  const token = {
    ...FOMO_TOKEN,
    deployBlock: 100,
    deployTimestamp: 1000,
    epochMints: Object.fromEntries(Array.from({ length: 10 }, (_, e) => [e, 40])),
    activityDecayed: 0n,
    epochBurned: 0n,
  };
  // Alpha 0.3 at R400: remaining 1300 fits exactly amt 1000 + 300 decay.
  token.max = '1300';
  assert.equal(maxMintAmount(token, 0n, 1000, 400), 1000n);
  // Remaining 1299: amt 999 + floor(299.7)=299 -> 1298 fits, 1 stranded.
  token.max = '1299';
  assert.equal(maxMintAmount(token, 0n, 1000, 400), 999n);
  // Indexer rejects a mint whose amount + activity decay exceeds remaining.
  const state = deployedState();
  const stateToken = state.tokens.get('TEST');
  stateToken.max = '1299';
  for (let e = 0; e < 10; e++) stateToken.epochMints[e] = 40;
  stateToken.lastBurnEpoch = 9;
  const tooBig = state.applyTransaction(shaMintTx({ amt: '1000', txNonce: 1 }), 400, 2000);
  assert.equal(tooBig.applied, false);
  assert.match(tooBig.reason, /remaining mintable/);
  // Half/full-lot rule: 999 is not an allowed amount; the half lot fits.
  const notAllowed = state.applyTransaction(shaMintTx({ amt: '999', txNonce: 2 }), 400, 2000);
  assert.equal(notAllowed.applied, false);
  const half = state.applyTransaction(shaMintTx({ amt: '500', txNonce: 3 }), 400, 2000);
  assert.equal(half.applied, true, half.reason);
});

const PLAIN_TOKEN = { ...FOMO_TOKEN, max: '100000', decayPerHour: '0' };

function fundedState() {
  const state = new IndexerState({ chainId: 11155111, bridgeOpen: true });
  state.recordBlock(100, hash('10'), 1000);
  assert.equal(
    state.applyTransaction(tx(MINER, buildDeployInscription(PLAIN_TOKEN)), 100, 1000).applied,
    true
  );
  state.recordBlock(101, hash('11'), 1012);
  const ctx = {
    chainId: 11155111, tick: 'TEST', amt: '1000', miner: MINER,
    anchor: 101, anchorHash: hash('11'), txNonce: 1,
  };
  const qnonces = findShaProof(ctx, PLAIN_TOKEN.bits, PLAIN_TOKEN.subs);
  const mint = tx(
    MINER,
    buildMintInscription({ tick: 'TEST', amt: '1000', anchor: 101, anchorHash: hash('11'), qnonces }),
    1,
    hash('bb')
  );
  assert.equal(state.applyTransaction(mint, 102, 1024).applied, true);
  return state;
}

test('split / merge / transfer-tranche with double-spend protection', () => {
  const state = fundedState();
  const splitHash = hash('cc');
  const split = state.applyTransaction(
    tx(MINER, buildSplitInscription({ tick: 'TEST', amts: ['400', '600'] }), 2, splitHash),
    103,
    1036
  );
  assert.equal(split.applied, true, split.reason);
  const [idA, idB] = split.ids;
  assert.equal(idA, trancheIdFor(11155111, 'TEST', splitHash, 0));
  assert.equal(state.balanceOf('TEST', MINER), 0n);
  assert.equal(state.trancheBalanceOf('TEST', MINER), 1000n);
  assert.equal(state.totalBalanceOf('TEST', MINER), 1000n);
  assert.equal(state.listTranches('TEST', MINER).length, 2);

  // Split exceeding balance and duplicate tranche ids are rejected.
  const overSplit = state.applyTransaction(
    tx(MINER, buildSplitInscription({ tick: 'TEST', amts: ['1'] }), 3, hash('cd')),
    104,
    1048
  );
  assert.equal(overSplit.applied, false);
  const dupSplit = state.applyTransaction(
    tx(OTHER, buildSplitInscription({ tick: 'TEST', amts: ['1'] }), 3, splitHash),
    104,
    1048
  );
  assert.equal(dupSplit.applied, false);

  // Transfer one tranche; the old owner can no longer merge it.
  const moved = state.applyTransaction(
    tx(MINER, buildTransferTrancheInscription({ tick: 'TEST', id: idA, to: OTHER }), 4, hash('ce')),
    105,
    1060
  );
  assert.equal(moved.applied, true, moved.reason);
  assert.equal(state.trancheBalanceOf('TEST', OTHER), 400n);
  const steal = state.applyTransaction(
    tx(MINER, buildMergeInscription({ tick: 'TEST', ids: [idA] }), 5, hash('cf')),
    106,
    1072
  );
  assert.equal(steal.applied, false);
  assert.match(steal.reason, /not owned/);

  // Merge the remaining tranche back to fungible balance; re-merge fails.
  const merged = state.applyTransaction(
    tx(MINER, buildMergeInscription({ tick: 'TEST', ids: [idB] }), 6, hash('d0')),
    107,
    1084
  );
  assert.equal(merged.applied, true, merged.reason);
  assert.equal(state.balanceOf('TEST', MINER), 600n);
  const remerge = state.applyTransaction(
    tx(MINER, buildMergeInscription({ tick: 'TEST', ids: [idB] }), 7, hash('d1')),
    108,
    1096
  );
  assert.equal(remerge.applied, false);

  // State survives JSON round-trip and journal replay root matches.
  const restored = IndexerState.fromJSON(JSON.parse(JSON.stringify(state.toJSON())));
  assert.equal(restored.trancheBalanceOf('TEST', OTHER), 400n);
  assert.equal(restored.stateRoot('TEST'), state.stateRoot('TEST'));
});

test('bridge deposits recorded; reserve compares custody vs wrapped supply', async () => {
  const state = fundedState();
  const split = state.applyTransaction(
    tx(MINER, buildSplitInscription({ tick: 'TEST', amts: ['250', '750'] }), 2, hash('cc')),
    103,
    1036
  );
  assert.equal(split.applied, true, split.reason);

  // Deposit a tranche to custody.
  const depTranche = state.applyTransaction(
    tx(
      MINER,
      buildDepositInscription({ tick: 'TEST', tranche: split.ids[0], to: CUSTODY, dep: 'dep-1' }),
      3,
      hash('d2')
    ),
    104,
    1048
  );
  assert.equal(depTranche.applied, true, depTranche.reason);
  assert.equal(depTranche.amt, '250');
  assert.equal(state.trancheBalanceOf('TEST', CUSTODY), 250n);

  // Deposit fungible balance after merging the other tranche back.
  assert.equal(
    state.applyTransaction(tx(MINER, buildMergeInscription({ tick: 'TEST', ids: [split.ids[1]] }), 4, hash('d3')), 105, 1060).applied,
    true
  );
  const depAmt = state.applyTransaction(
    tx(MINER, buildDepositInscription({ tick: 'TEST', amt: '500', to: CUSTODY, dep: 'dep-2' }), 5, hash('d4')),
    106,
    1072
  );
  assert.equal(depAmt.applied, true, depAmt.reason);
  assert.equal(state.balanceOf('TEST', CUSTODY), 500n);

  // Duplicate deposit id and double-deposit of the same tranche rejected.
  const dupDep = state.applyTransaction(
    tx(MINER, buildDepositInscription({ tick: 'TEST', amt: '1', to: CUSTODY, dep: 'dep-2' }), 6, hash('d5')),
    107,
    1084
  );
  assert.equal(dupDep.applied, false);
  const doubleDep = state.applyTransaction(
    tx(MINER, buildDepositInscription({ tick: 'TEST', tranche: split.ids[0], to: CUSTODY, dep: 'dep-3' }), 7, hash('d6')),
    108,
    1096
  );
  assert.equal(doubleDep.applied, false);

  const reserve = state.reserve('TEST', CUSTODY, '750');
  assert.equal(reserve.custodyTotal, '750');
  assert.equal(reserve.fullyBacked, true);
  assert.equal(reserve.surplus, '0');
  assert.equal(state.reserve('TEST', CUSTODY, '751').fullyBacked, false);
  assert.equal(state.listDeposits('TEST').length, 2);

  // API: tranches, deposits, reserve.
  const server = createApiServer(state, {});
  await new Promise((resolve) => server.listen(0, resolve));
  try {
    const port = server.address().port;
    const tranches = await (await fetch(`http://127.0.0.1:${port}/api/tranches/${CUSTODY}?tick=TEST`)).json();
    assert.equal(tranches.tranches.length, 1);
    assert.equal(tranches.tranches[0].amt, '250');
    const deposits = await (await fetch(`http://127.0.0.1:${port}/api/deposits?tick=TEST`)).json();
    assert.equal(deposits.deposits.length, 2);
    const reserveApi = await (
      await fetch(`http://127.0.0.1:${port}/api/reserve?tick=TEST&custody=${CUSTODY}&wrappedSupply=750`)
    ).json();
    // QD-08: caller wrappedSupply is a manual/unverified calculation only;
    // with no rpc/wrapper configured the official reserve is unverified.
    assert.equal(reserveApi.source, 'unverified');
    assert.equal(reserveApi.official, false);
    assert.equal(reserveApi.fullyBacked, null);
    assert.equal(reserveApi.manual.source, 'manual');
    assert.equal(reserveApi.manual.official, false);
    assert.equal(reserveApi.manual.fullyBacked, true);
    const addr = await (await fetch(`http://127.0.0.1:${port}/api/address/${MINER}`)).json();
    assert.equal(addr.totalBalances.TEST, '250');
  } finally {
    server.close();
  }
});

test('parser rejects malformed split/deposit inscriptions', () => {
  assert.equal(parseInscriptionText('data:,{"p":"qdecay","op":"split","tick":"TEST","amts":[]}'), null);
  assert.equal(parseInscriptionText('data:,{"p":"qdecay","op":"split","tick":"TEST","amts":["0"]}'), null);
  assert.equal(
    parseInscriptionText(
      `data:,{"p":"qdecay","op":"deposit","tick":"TEST","to":"${CUSTODY}","dep":"x","amt":"1","tranche":"tr_${'0'.repeat(64)}"}`
    ),
    null
  );
  assert.equal(
    parseInscriptionText(`data:,{"p":"qdecay","op":"deposit","tick":"TEST","to":"${CUSTODY}","dep":"bad id!","amt":"1"}`),
    null
  );
});

test('wrapper JS helpers: scaling, selectors, ABI encoding', () => {
  assert.equal(inscriptionToWrapped(100000), 100000n * 10n ** 18n);
  assert.equal(wrappedToInscription(100000n * 10n ** 18n), 100000n);
  assert.throws(() => wrappedToInscription(1n), /whole number/);
  assert.equal(functionSelector('transfer(address,uint256)'), '0xa9059cbb');
  assert.equal(encodeTotalSupplyCall(), '0x18160ddd');
  assert.match(depositIdHash('dep-1'), /^0x[0-9a-f]{64}$/);
  const mintCall = encodeMintForDepositCall('dep-1', MINER, 250);
  assert.equal(mintCall.length, 2 + 8 + 64 * 3);
  assert.ok(mintCall.endsWith((250).toString(16).padStart(64, '0')));
  const burnCall = encodeBurnToRedeemCall(inscriptionToWrapped(250), OTHER);
  assert.equal(burnCall.length, 2 + 8 + 64 * 2);
  assert.equal(decodeUint256('0x' + (12345).toString(16).padStart(64, '0')), 12345n);
});
