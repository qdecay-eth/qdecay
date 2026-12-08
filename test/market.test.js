import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IndexerState, createApiServer } from '../src/indexer.js';
import {
  buildBuyInscription,
  buildCancelListInscription,
  buildDeployInscription,
  buildListInscription,
  buildMergeInscription,
  buildSplitInscription,
  buildTransferInscription,
  inscriptionToCalldataHex,
  listingIdFor,
  marketPaymentDataHex,
  parseInscriptionText,
  encodeInscription,
} from '../src/protocol.js';

const SELLER = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';
const BUYER = '0x00000000000000000000000000000000000000b1';
const BUYER2 = '0x00000000000000000000000000000000000000b2';
const MARKET = '0x00000000000000000000000000000000000000aa';
const hash = (byte) => '0x' + byte.repeat(32);

const TOKEN = {
  tick: 'TEST', max: '1000000', lim: '1000', proof: 'sha256', bits: 1,
  curve: 0, drift: 32, delay: 0, subs: 1,
};

function tx(from, inscription, txHash = hash('aa'), nonce = 0) {
  return { hash: txHash, from, to: from, value: '0x0', input: inscriptionToCalldataHex(inscription), nonce };
}

function paymentTx(from, listingId, valueWei, txHash) {
  return {
    hash: txHash, from, to: MARKET,
    value: '0x' + BigInt(valueWei).toString(16),
    input: marketPaymentDataHex(listingId), nonce: 0,
  };
}

function fundedState({ exhausted = true } = {}) {
  const state = new IndexerState({ chainId: 11155111, genesisPins: {}, marketCustody: MARKET });
  state.applyTransaction(tx(SELLER, buildDeployInscription(TOKEN), hash('01')), 100, 1000);
  state.credit('TEST', SELLER, 10000n);
  // Market opens only after minting completes; default fixture is exhausted.
  if (exhausted) state.tokens.get('TEST').minted = BigInt(TOKEN.max);
  return state;
}

function listFungible(state, amt = '1000', priceWei = '2000000000000000', txHash = hash('02')) {
  const result = state.applyTransaction(
    tx(SELLER, buildListInscription({ tick: 'TEST', amt, priceWei, to: MARKET }), txHash),
    101, 1012
  );
  assert.equal(result.applied, true, result.reason);
  return result;
}

test('market protocol parsing: list/cancel-list/buy shapes', () => {
  assert.ok(parseInscriptionText(encodeInscription(
    buildListInscription({ tick: 'TEST', amt: '100', priceWei: '5', to: MARKET }))));
  assert.equal(parseInscriptionText(encodeInscription(
    { p: 'qdecay', op: 'list', tick: 'TEST', amt: '100', tranche: 'tr_' + 'a'.repeat(64), price: '5', to: MARKET })), null);
  assert.equal(parseInscriptionText(encodeInscription(
    { p: 'qdecay', op: 'list', tick: 'TEST', amt: '100', price: '0', to: MARKET })), null);
  assert.ok(parseInscriptionText(encodeInscription(
    buildCancelListInscription({ tick: 'TEST', listing: 'lst_' + 'a'.repeat(64) }))));
  assert.ok(parseInscriptionText(encodeInscription(
    buildBuyInscription({ tick: 'TEST', listing: 'lst_' + 'a'.repeat(64), paymentTxHash: hash('ab') }))));
});

test('list locks fungible balance; cancel refunds; stats track floor', () => {
  const state = fundedState();
  const listing = listFungible(state);
  assert.equal(listing.id, listingIdFor(11155111, 'TEST', hash('02')));
  assert.equal(state.availableBalanceOf('TEST', SELLER), 9000n);
  assert.equal(state.balanceOf('TEST', MARKET), 1000n);
  assert.equal(state.lockedBalanceOf('TEST', MARKET), 1000n);
  const stats = state.marketStats('TEST');
  assert.equal(stats.listed, 1);
  assert.equal(stats.floorPriceWei, '2000000000000000');
  assert.equal(stats.floorPer100000Wei, '200000000000000000');

  const cancelled = state.applyTransaction(
    tx(SELLER, buildCancelListInscription({ tick: 'TEST', listing: listing.id }), hash('03')),
    102, 1024
  );
  assert.equal(cancelled.applied, true, cancelled.reason);
  assert.equal(state.availableBalanceOf('TEST', SELLER), 10000n);
  assert.equal(state.marketStats('TEST').listed, 0);
  // Double cancel rejected.
  const again = state.applyTransaction(
    tx(SELLER, buildCancelListInscription({ tick: 'TEST', listing: listing.id }), hash('04')),
    103, 1036
  );
  assert.equal(again.applied, false);
});

test('buy settles once: payment consumed, double-sell and replay rejected', () => {
  const state = fundedState();
  const listing = listFungible(state);
  const payHash = hash('0a');
  const pay = state.applyTransaction(
    paymentTx(BUYER, listing.id, '2000000000000000', payHash), 102, 1024
  );
  assert.equal(pay.applied, true, pay.reason);
  // Cancellation blocked while a qualifying payment is recorded.
  const cancel = state.applyTransaction(
    tx(SELLER, buildCancelListInscription({ tick: 'TEST', listing: listing.id }), hash('05')),
    102, 1024
  );
  assert.equal(cancel.applied, false);
  assert.match(cancel.reason, /payment pending/);

  const buy = state.applyTransaction(
    tx(BUYER, buildBuyInscription({ tick: 'TEST', listing: listing.id, paymentTxHash: payHash }), hash('06')),
    103, 1036
  );
  assert.equal(buy.applied, true, buy.reason);
  assert.equal(state.balanceOf('TEST', BUYER), 1000n);
  assert.equal(state.lockedBalanceOf('TEST', MARKET), 0n);
  const stats = state.marketStats('TEST');
  assert.equal(stats.sales, 1);
  assert.equal(stats.volumeWei, '2000000000000000');

  // Idempotent settle with same payment returns existing sale.
  const again = state.settleMarketListing({
    tick: 'TEST', listingId: listing.id, buyer: BUYER, paymentTxHash: payHash, blockNumber: 104,
  });
  assert.equal(again.applied, true);
  assert.equal(again.duplicate, true);
  assert.equal(state.balanceOf('TEST', BUYER), 1000n);

  // Double-sell: second buyer with a fresh payment cannot settle.
  const pay2Hash = hash('0b');
  state.applyTransaction(paymentTx(BUYER2, listing.id, '2000000000000000', pay2Hash), 104, 1048);
  const doubleSell = state.applyTransaction(
    tx(BUYER2, buildBuyInscription({ tick: 'TEST', listing: listing.id, paymentTxHash: pay2Hash }), hash('07')),
    105, 1060
  );
  assert.equal(doubleSell.applied, false);
  assert.match(doubleSell.reason, /already sold/);

  // Payment replay across listings rejected.
  const listing2 = listFungible(state, '1000', '1000000000000000', hash('08'));
  const replay = state.settleMarketListing({
    tick: 'TEST', listingId: listing2.id, buyer: BUYER, paymentTxHash: payHash, blockNumber: 106,
  });
  assert.equal(replay.applied, false);
});

test('underpayment and wrong-buyer payments do not settle', () => {
  const state = fundedState();
  const listing = listFungible(state);
  state.applyTransaction(paymentTx(BUYER, listing.id, '1000', hash('0c')), 102, 1024);
  const under = state.settleMarketListing({
    tick: 'TEST', listingId: listing.id, buyer: BUYER, paymentTxHash: hash('0c'), blockNumber: 103,
  });
  assert.equal(under.applied, false);
  assert.match(under.reason, /below listing price/);
  state.applyTransaction(paymentTx(BUYER2, listing.id, '2000000000000000', hash('0d')), 103, 1036);
  const wrongBuyer = state.settleMarketListing({
    tick: 'TEST', listingId: listing.id, buyer: BUYER, paymentTxHash: hash('0d'), blockNumber: 104,
  });
  assert.equal(wrongBuyer.applied, false);
  assert.match(wrongBuyer.reason, /sender is not buyer/);
});

test('tranche listing locks tranche and transfers ownership on sale', () => {
  const state = fundedState();
  const split = state.applyTransaction(
    tx(SELLER, buildSplitInscription({ tick: 'TEST', amts: ['4000'] }), hash('09')), 101, 1012
  );
  assert.equal(split.applied, true, split.reason);
  const trancheId = split.ids[0];
  const listing = state.applyTransaction(
    tx(SELLER, buildListInscription({ tick: 'TEST', tranche: trancheId, priceWei: '5000', to: MARKET }), hash('0e')),
    102, 1024
  );
  assert.equal(listing.applied, true, listing.reason);
  assert.equal(listing.amt, '4000');
  state.applyTransaction(paymentTx(BUYER, listing.id, '5000', hash('0f')), 103, 1036);
  const buy = state.settleMarketListing({
    tick: 'TEST', listingId: listing.id, buyer: BUYER, paymentTxHash: hash('0f'), blockNumber: 104,
  });
  assert.equal(buy.applied, true, buy.reason);
  const tranches = state.listTranches('TEST', BUYER);
  assert.equal(tranches.length, 1);
  assert.equal(tranches[0].lockedByListing ?? null, null);
});

test('market state survives snapshot/restore and affects state root', () => {
  const state = fundedState();
  const rootBefore = state.stateRoot('TEST');
  const listing = listFungible(state);
  const rootAfter = state.stateRoot('TEST');
  assert.notEqual(rootBefore, rootAfter);
  const restored = IndexerState.fromJSON(JSON.parse(JSON.stringify(state.toJSON())));
  assert.equal(restored.marketCustody, MARKET);
  assert.equal(restored.listListings('TEST').total, 1);
  assert.equal(restored.listListings('TEST').listings[0].id, listing.id);
  assert.equal(restored.stateRoot('TEST'), rootAfter);
});

test('market API: listings/stats/activity/settle with simulated payment verifier', async () => {
  const state = fundedState();
  const listing = listFungible(state);
  const payHash = hash('1a');
  const server = createApiServer(state, {
    paymentVerifier: async (h) => (h === payHash ? {
      hash: payHash, from: BUYER, to: MARKET,
      valueWei: 2000000000000000n, listingId: listing.id, blockNumber: 102,
    } : null),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const listings = await (await fetch(`${base}/api/market/listings?tick=TEST`)).json();
    assert.equal(listings.total, 1);
    const stats = await (await fetch(`${base}/api/market/stats?tick=TEST`)).json();
    assert.equal(stats.listed, 1);
    const config = await (await fetch(`${base}/api/config`)).json();
    assert.equal(config.marketCustody, MARKET);
    assert.equal(config.bridgeOpen, false);
    const settle = await fetch(`${base}/api/market/settle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tick: 'TEST', listingId: listing.id, buyer: BUYER, paymentTxHash: payHash }),
    });
    assert.equal(settle.status, 200);
    const sale = await settle.json();
    assert.equal(sale.status, 'sold');
    // Idempotent second settle.
    const settle2 = await fetch(`${base}/api/market/settle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tick: 'TEST', listingId: listing.id, buyer: BUYER, paymentTxHash: payHash }),
    });
    assert.equal(settle2.status, 200);
    assert.equal((await settle2.json()).duplicate, true);
    const activity = await (await fetch(`${base}/api/market/activity?tick=TEST`)).json();
    assert.equal(activity.total, 2); // listed + sale
    assert.equal(activity.activity[0].type, 'sale');
  } finally {
    server.close();
  }
});

test('market closed until minting complete; transfer/split/merge still work', () => {
  const state = fundedState({ exhausted: false });
  assert.equal(state.marketStatus('TEST', 1000).marketOpen, false);
  assert.equal(state.marketStatus('TEST', 1000).marketClosedReason, 'minting-in-progress');
  assert.equal(state.marketStats('TEST').marketOpen, false);

  const list = state.applyTransaction(
    tx(SELLER, buildListInscription({ tick: 'TEST', amt: '1000', priceWei: '2000', to: MARKET }), hash('21')),
    101, 1012
  );
  assert.equal(list.applied, false);
  assert.match(list.reason, /market closed until minting complete/);

  // Transfer works during minting.
  const transfer = state.applyTransaction(
    tx(SELLER, buildTransferInscription({ tick: 'TEST', amt: '500', to: BUYER }), hash('22')),
    101, 1012
  );
  assert.equal(transfer.applied, true, transfer.reason);
  assert.equal(state.balanceOf('TEST', BUYER), 500n);

  // Split + merge work during minting.
  const split = state.applyTransaction(
    tx(SELLER, buildSplitInscription({ tick: 'TEST', amts: ['1000', '2000'] }), hash('23')),
    102, 1024
  );
  assert.equal(split.applied, true, split.reason);
  const ids = state.listTranches('TEST', SELLER).map((tr) => tr.id);
  assert.equal(ids.length, 2);
  const merge = state.applyTransaction(
    tx(SELLER, buildMergeInscription({ tick: 'TEST', ids }), hash('24')),
    103, 1036
  );
  assert.equal(merge.applied, true, merge.reason);

  // Pre-existing listing (created after completion in a parallel state is
  // covered elsewhere); here simulate one by exhausting, listing, then
  // rewinding minted to prove buy is gated but cancel is allowed.
  state.tokens.get('TEST').minted = BigInt(TOKEN.max);
  assert.equal(state.marketStatus('TEST', 1036).marketOpen, true);
  const listing = listFungible(state, '1000', '2000', hash('25'));
  state.tokens.get('TEST').minted = 0n; // back to minting-in-progress
  const payHash = hash('26');
  state.applyTransaction(paymentTx(BUYER, listing.id, '2000', payHash), 104, 1048);
  const buy = state.applyTransaction(
    tx(BUYER, buildBuyInscription({ tick: 'TEST', listing: listing.id, paymentTxHash: payHash }), hash('27')),
    105, 1060
  );
  assert.equal(buy.applied, false);
  assert.match(buy.reason, /market closed until minting complete/);
  const settle = state.settleMarketListing({
    tick: 'TEST', listingId: listing.id, buyer: BUYER, paymentTxHash: payHash, blockNumber: 105,
  });
  assert.equal(settle.applied, false);
  assert.match(settle.reason, /market closed until minting complete/);
  // Cancel still allowed while closed — but a qualifying pending payment
  // blocks cancel, so use a second listing without payment.
  state.tokens.get('TEST').minted = BigInt(TOKEN.max);
  const listing2 = listFungible(state, '1000', '3000', hash('28'));
  state.tokens.get('TEST').minted = 0n;
  const cancel = state.applyTransaction(
    tx(SELLER, buildCancelListInscription({ tick: 'TEST', listing: listing2.id }), hash('29')),
    106, 1072
  );
  assert.equal(cancel.applied, true, cancel.reason);

  // After quota exhausted, list + buy work again.
  state.tokens.get('TEST').minted = BigInt(TOKEN.max);
  assert.equal(state.marketStats('TEST').marketOpen, true);
  assert.equal(state.marketStats('TEST').marketClosedReason, null);
  const buy2 = state.applyTransaction(
    tx(BUYER, buildBuyInscription({ tick: 'TEST', listing: listing.id, paymentTxHash: payHash }), hash('2a')),
    107, 1084
  );
  assert.equal(buy2.applied, true, buy2.reason);
});
