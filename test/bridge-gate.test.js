import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IndexerState, createApiServer } from '../src/indexer.js';
import {
  buildBuyInscription,
  buildDeployInscription,
  buildDepositInscription,
  buildListInscription,
  buildMergeInscription,
  buildSplitInscription,
  buildTransferInscription,
  inscriptionToCalldataHex,
  marketPaymentDataHex,
} from '../src/protocol.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SELLER = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';
const BUYER = '0x00000000000000000000000000000000000000b1';
const CUSTODY = '0x0000000000000000000000000000000000000002';
const MARKET = '0x00000000000000000000000000000000000000aa';
const hash = (byte) => '0x' + byte.repeat(32);
const TOKEN = {
  tick: 'TEST', max: '1000000', lim: '1000', proof: 'sha256', bits: 1,
  curve: 0, drift: 32, delay: 0, subs: 1,
};

function tx(from, inscription, txHash = hash('aa'), nonce = 0) {
  return {
    hash: txHash,
    from,
    to: from,
    value: '0x0',
    input: inscriptionToCalldataHex(inscription),
    nonce,
  };
}

function fundedState(options = {}) {
  const state = new IndexerState({
    chainId: 11155111,
    genesisPins: {},
    marketCustody: MARKET,
    ...options,
  });
  assert.equal(
    state.applyTransaction(tx(SELLER, buildDeployInscription(TOKEN), hash('01')), 100, 1000).applied,
    true
  );
  state.credit('TEST', SELLER, 10000n);
  return state;
}

function depositTx(dep = 'dep-1', txHash = hash('d1')) {
  return tx(
    SELLER,
    buildDepositInscription({ tick: 'TEST', amt: '1000', to: CUSTODY, dep }),
    txHash,
    1
  );
}

test('bridge closed by default: deposit rejected, transfer/split/merge unaffected', () => {
  const state = fundedState();
  assert.equal(state.bridgeOpen, false);

  const deposit = state.applyTransaction(depositTx(), 101, 1012);
  assert.equal(deposit.applied, false);
  assert.match(deposit.reason, /bridge closed/);
  assert.equal(state.balanceOf('TEST', SELLER), 10000n);
  assert.equal(state.balanceOf('TEST', CUSTODY), 0n);
  assert.equal(state.deposits.length, 0);

  const transfer = state.applyTransaction(
    tx(SELLER, buildTransferInscription({ tick: 'TEST', amt: '500', to: BUYER }), hash('02')),
    101,
    1012
  );
  assert.equal(transfer.applied, true, transfer.reason);

  const split = state.applyTransaction(
    tx(SELLER, buildSplitInscription({ tick: 'TEST', amts: ['1000', '2000'] }), hash('03')),
    102,
    1024
  );
  assert.equal(split.applied, true, split.reason);
  const merge = state.applyTransaction(
    tx(SELLER, buildMergeInscription({ tick: 'TEST', ids: split.ids }), hash('04')),
    103,
    1036
  );
  assert.equal(merge.applied, true, merge.reason);
  assert.equal(state.balanceOf('TEST', SELLER), 9500n);
});

test('bridge deposit allowed only when explicitly open', () => {
  const state = fundedState({ bridgeOpen: true });
  assert.equal(state.bridgeOpen, true);
  const deposit = state.applyTransaction(depositTx(), 101, 1012);
  assert.equal(deposit.applied, true, deposit.reason);
  assert.equal(state.balanceOf('TEST', CUSTODY), 1000n);
  assert.equal(state.lockedBalanceOf('TEST', CUSTODY), 1000n);
  assert.equal(state.deposits.length, 1);
});

test('built-in market gate unchanged while bridge stays closed', () => {
  const state = fundedState();
  assert.equal(state.bridgeOpen, false);

  // During minting the market is still closed.
  const earlyList = state.applyTransaction(
    tx(SELLER, buildListInscription({
      tick: 'TEST', amt: '1000', priceWei: '2000', to: MARKET,
    }), hash('11')),
    101,
    1012
  );
  assert.equal(earlyList.applied, false);
  assert.match(earlyList.reason, /market closed until minting complete/);

  // Minting completes: built-in market opens even though bridge is closed.
  state.tokens.get('TEST').minted = BigInt(TOKEN.max);
  assert.equal(state.marketStatus('TEST', 1012).marketOpen, true);
  const listing = state.applyTransaction(
    tx(SELLER, buildListInscription({
      tick: 'TEST', amt: '1000', priceWei: '2000', to: MARKET,
    }), hash('12')),
    102,
    1024
  );
  assert.equal(listing.applied, true, listing.reason);

  const payHash = hash('13');
  const payment = state.applyTransaction({
    hash: payHash,
    from: BUYER,
    to: MARKET,
    value: '0x7d0',
    input: marketPaymentDataHex(listing.id),
    nonce: 0,
  }, 103, 1036);
  assert.equal(payment.applied, true, payment.reason);
  const buy = state.applyTransaction(
    tx(BUYER, buildBuyInscription({
      tick: 'TEST', listing: listing.id, paymentTxHash: payHash,
    }), hash('14')),
    104,
    1048
  );
  assert.equal(buy.applied, true, buy.reason);
  assert.equal(state.balanceOf('TEST', BUYER), 1000n);

  // Opening the market does not open the bridge.
  const deposit = state.applyTransaction(depositTx('dep-after-market', hash('15')), 105, 1060);
  assert.equal(deposit.applied, false);
  assert.match(deposit.reason, /bridge closed/);
});

test('/api/config exposes bridgeOpen and frontend disables deposit UI when closed', async () => {
  const state = fundedState();
  const server = createApiServer(state, { publicDir: join(ROOT, 'public') });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    let config = await (await fetch(`${base}/api/config`)).json();
    assert.equal(config.bridgeOpen, false);
    state.bridgeOpen = true;
    config = await (await fetch(`${base}/api/config`)).json();
    assert.equal(config.bridgeOpen, true);
  } finally {
    server.close();
  }

  const app = readFileSync(join(ROOT, 'public/app.js'), 'utf8');
  assert.match(app, /state\.config\?\.bridgeOpen === true/);
  assert.match(app, /bridgeClosed/);
  assert.match(app, /bridgeDisabled/);
  assert.match(app, /if \(!bridgeOpen\(\)\) throw new Error\(t\('bridgeClosed'\)\)/);
});

test('bridge gate persistence: explicit config wins, journal replay keeps historical gate', () => {
  const state = fundedState({ bridgeOpen: true });
  const json = JSON.parse(JSON.stringify(state.toJSON()));
  assert.equal(IndexerState.fromJSON(json).bridgeOpen, true);
  assert.equal(IndexerState.fromJSON(json, { bridgeOpen: false }).bridgeOpen, false);
  assert.equal(IndexerState.fromJSON(json, { bridgeOpen: true }).bridgeOpen, true);

  // A deposit applied while open remains replayable after closing.
  state.applyBlock({
    number: 101,
    hash: hash('21'),
    parentHash: hash('20'),
    timestamp: 1012,
    transactions: [depositTx('dep-replay', hash('22'))],
  });
  assert.equal(state.deposits.length, 1);
  state.bridgeOpen = false;
  const replay = state.replayJournal();
  assert.equal(replay.match, true, JSON.stringify(replay));
  assert.equal(replay.status, 'match');
});
