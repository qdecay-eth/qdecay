// QD-08..QD-12 launch-blocker tests. All RPC access is mocked; the only
// sockets are loopback API / JSON-RPC servers and CLI child processes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  IndexerState,
  createApiServer,
  rebuildFromChain,
  resolveScanConfig,
  scanBlocks,
  startScanner,
} from '../src/indexer.js';
import {
  buildCheckpointInscription,
  buildDeployInscription,
  buildMintInscription,
  checkSubProof,
  inscriptionToCalldataHex,
} from '../src/protocol.js';
import { assertRpcChainId, createRpcClient } from '../src/rpc.js';
import {
  RedeemWatcher,
  decodeRedeemLog,
  fetchRedeemEvents,
  redeemEventTopic,
} from '../src/relayer.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MINER = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';
const OTHER = '0x0000000000000000000000000000000000000001';
const CUSTODY = '0x0000000000000000000000000000000000000002';
const WRAPPER = '0x0000000000000000000000000000000000000003';
const hash = (byte) => '0x' + byte.repeat(32);
const blockHash = (n) => '0x' + n.toString(16).padStart(64, '0');

const TOKEN = {
  tick: 'TEST',
  max: '1000',
  lim: '1000',
  proof: 'sha256',
  bits: 4,
  curve: 0,
  drift: 32,
  delay: 0,
  subs: 1,
  decayPerHour: '0',
  epochBlocks: 300,
  targetLotsPerEpoch: 200,
  ppmMin: 50000,
  ppmMax: 95000,
};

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

function findShaProof(ctx) {
  let candidate = 0;
  while (!checkSubProof(ctx, 0, candidate, TOKEN.bits)) candidate++;
  return [candidate];
}

function mintTx() {
  const ctx = {
    chainId: 11155111, tick: 'TEST', amt: '1000', miner: MINER,
    anchor: 100, anchorHash: hash('10'), txNonce: 1,
  };
  return tx(
    MINER,
    buildMintInscription({
      tick: 'TEST', amt: '1000', anchor: 100, anchorHash: hash('10'),
      qnonces: findShaProof(ctx),
    }),
    1,
    hash('bb')
  );
}

function chainBlocks() {
  return [
    {
      number: 100, hash: hash('10'), parentHash: hash('0f'), timestamp: 1000,
      transactions: [tx(MINER, buildDeployInscription(TOKEN), 0)],
    },
    {
      number: 101, hash: hash('11'), parentHash: hash('10'), timestamp: 1012,
      transactions: [mintTx()],
    },
  ];
}

function liveState() {
  const state = new IndexerState({ chainId: 11155111 });
  for (const block of chainBlocks()) state.ingestBlock(block);
  return state;
}

/** State with TEST deployed and 750 units sitting at custody. */
function reserveState() {
  const state = new IndexerState({ chainId: 11155111 });
  state.recordBlock(100, hash('10'), 1000);
  assert.equal(
    state.applyTransaction(tx(MINER, buildDeployInscription(TOKEN)), 100, 1000).applied,
    true
  );
  state.credit('TEST', CUSTODY, 750n);
  return state;
}

async function withServer(server, fn) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await fn(server.address().port);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

const uint256Hex = (value) => '0x' + BigInt(value).toString(16).padStart(64, '0');

// ---- QD-08 reserve ----

test('QD-08: state.reserve labels manual vs unverified', () => {
  const state = reserveState();
  const manual = state.reserve('TEST', CUSTODY, '750');
  assert.equal(manual.fullyBacked, true); // manual calculation itself
  assert.equal(manual.source, 'manual');
  assert.equal(manual.official, false);
  assert.equal(manual.manual.fullyBacked, true);

  const unverified = state.reserve('TEST', CUSTODY, null, { source: 'unverified' });
  assert.equal(unverified.source, 'unverified');
  assert.equal(unverified.official, false);
  assert.equal(unverified.fullyBacked, null);
  assert.equal(unverified.wrappedSupply, null);
});

test('QD-08: API without rpc/wrapper never trusts caller wrappedSupply', async () => {
  const server = createApiServer(reserveState(), {});
  await withServer(server, async (port) => {
    const res = await fetch(
      `http://127.0.0.1:${port}/api/reserve?tick=TEST&custody=${CUSTODY}&wrappedSupply=1`
    );
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.source, 'unverified');
    assert.equal(data.official, false);
    assert.equal(data.fullyBacked, null);
    assert.equal(data.wrappedSupply, null);
    assert.equal(data.manual.source, 'manual');
    assert.equal(data.manual.official, false);
    assert.equal(data.manual.wrappedSupply, '1');
    assert.equal(data.manual.fullyBacked, true);
  });
});

function reserveRpc({ chainId = 11155111, code = '0x6000', supply = 751n, calls = [] } = {}) {
  return async (method, params) => {
    calls.push([method, params]);
    if (method === 'eth_blockNumber') return '0x' + (200).toString(16);
    if (method === 'eth_chainId') return '0x' + chainId.toString(16);
    if (method === 'eth_getCode') return code;
    if (method === 'eth_call') return uint256Hex(supply * 10n ** 18n);
    throw new Error(`unexpected method ${method}`);
  };
}

test('QD-08: API official reserve reads totalSupply on-chain at a pinned block', async () => {
  const calls = [];
  const server = createApiServer(reserveState(), {
    rpc: reserveRpc({ calls }),
    wrapperAddress: WRAPPER,
    custodyAddress: CUSTODY,
  });
  await withServer(server, async (port) => {
    // Caller claims supply=1 (would be fully backed); on-chain says 751
    // against 750 custody, so the official answer must be false.
    const res = await fetch(
      `http://127.0.0.1:${port}/api/reserve?tick=TEST&wrappedSupply=1`
    );
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.source, 'onchain');
    assert.equal(data.official, true);
    assert.equal(data.chainId, 11155111);
    assert.equal(data.wrapper, WRAPPER);
    assert.equal(data.blockHeight, 200);
    assert.equal(data.wrappedSupply, '751');
    assert.equal(data.fullyBacked, false);
    assert.equal(data.manual.fullyBacked, true);
    assert.equal(data.manual.official, false);
  });
  // eth_blockNumber first; getCode + eth_call pinned to that height.
  assert.equal(calls[0][0], 'eth_blockNumber');
  const getCode = calls.find(([m]) => m === 'eth_getCode');
  const call = calls.find(([m]) => m === 'eth_call');
  assert.deepEqual(getCode[1], [WRAPPER, '0xc8']);
  assert.equal(call[1][0].to, WRAPPER);
  assert.equal(call[1][1], '0xc8');
  assert.ok(calls.some(([m]) => m === 'eth_chainId'));
});

test('QD-08: API reserve fails closed on chain mismatch / missing contract code', async () => {
  for (const rpc of [reserveRpc({ chainId: 1 }), reserveRpc({ code: '0x' })]) {
    const server = createApiServer(reserveState(), {
      rpc, wrapperAddress: WRAPPER, custodyAddress: CUSTODY,
    });
    await withServer(server, async (port) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/reserve?tick=TEST`);
      const data = await res.json();
      assert.equal(res.status, 502);
      assert.equal(data.source, 'unverified');
      assert.equal(data.official, false);
      assert.equal(data.fullyBacked, null);
      assert.match(data.error, /on-chain reserve read failed/);
    });
  }
  // Configured custody cannot be swapped by the caller.
  const server = createApiServer(reserveState(), {
    rpc: reserveRpc(), wrapperAddress: WRAPPER, custodyAddress: CUSTODY,
  });
  await withServer(server, async (port) => {
    const res = await fetch(
      `http://127.0.0.1:${port}/api/reserve?tick=TEST&custody=${OTHER}`
    );
    assert.equal(res.status, 400);
  });
});

// ---- QD-09 replay / rebuild ----

test('QD-09: empty journal is unverified, non-empty reports coverage', () => {
  const empty = new IndexerState({ chainId: 11155111 });
  assert.deepEqual(empty.replayJournal(), {
    match: false,
    status: 'unverified',
    height: -1,
    tokens: {},
    coverage: { from: null, to: null, blocks: 0 },
    note: 'empty journal: nothing replayed, state is unverified',
  });

  const replay = liveState().replayJournal();
  assert.equal(replay.match, true);
  assert.equal(replay.status, 'match');
  assert.deepEqual(replay.coverage, { from: 100, to: 101, blocks: 2 });
});

function chainRpc(blocks = chainBlocks()) {
  const byNumber = new Map(
    blocks.map((b) => [
      b.number,
      {
        hash: b.hash,
        parentHash: b.parentHash,
        timestamp: '0x' + b.timestamp.toString(16),
        transactions: b.transactions,
      },
    ])
  );
  return async (method, params) => {
    if (method === 'eth_chainId') return '0x' + (11155111).toString(16);
    if (method === 'eth_blockNumber') return '0x' + (101).toString(16);
    if (method === 'eth_getBlockByNumber') {
      return byNumber.get(Number(BigInt(params[0]))) ?? null;
    }
    throw new Error(`unexpected method ${method}`);
  };
}

test('QD-09: rebuildFromChain compares roots, reports coverage, detects mismatch', async () => {
  const live = liveState();
  const rebuilt = await rebuildFromChain({
    rpc: chainRpc(), chainId: 11155111, fromBlock: 100, toBlock: 101, liveState: live,
  });
  assert.equal(rebuilt.status, 'match');
  assert.equal(rebuilt.match, true);
  assert.deepEqual(rebuilt.coverage, { from: 100, to: 101, blocks: 2 });
  assert.equal(rebuilt.tokens.TEST.liveRoot, rebuilt.tokens.TEST.rebuiltRoot);
  assert.equal(rebuilt.state.balanceOf('TEST', MINER), 1000n);

  const tampered = liveState();
  tampered.credit('TEST', OTHER, 1n);
  const mismatch = await rebuildFromChain({
    rpc: chainRpc(), chainId: 11155111, fromBlock: 100, toBlock: 101, liveState: tampered,
  });
  assert.equal(mismatch.status, 'mismatch');
  assert.equal(mismatch.match, false);

  const standalone = await rebuildFromChain({
    rpc: chainRpc(), chainId: 11155111, fromBlock: 100,
  });
  assert.equal(standalone.status, 'rebuilt');
  assert.equal(standalone.match, null);
  assert.equal(standalone.coverage.to, 101);

  await assert.rejects(
    rebuildFromChain({ rpc: chainRpc(), chainId: 1, fromBlock: 100, toBlock: 101 }),
    /chainId mismatch/
  );
});

// ---- QD-10 / QD-12 indexer production ----

test('QD-10: atomic persistence round-trips and leaves no temp files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qdecay-atomic-'));
  try {
    const file = join(dir, 'nested', 'state.json');
    const state = liveState();
    state.saveToFile(file);
    state.credit('TEST', OTHER, 5n);
    state.saveToFile(file); // overwrite path
    const restored = IndexerState.loadFromFile(file, 11155111);
    assert.equal(restored.balanceOf('TEST', OTHER), 5n);
    assert.equal(restored.lastBlock, 101);
    assert.deepEqual(readdirSync(join(dir, 'nested')), ['state.json']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('QD-10: deposits/checkpoints pagination with total', async () => {
  const state = reserveState();
  state.deposits = Array.from({ length: 5 }, (_, i) => ({
    dep: `dep-${i}`, tick: 'TEST', from: MINER, custody: CUSTODY, amt: '1',
    tranche: null, status: 'locked', blockNumber: 100 + i, txHash: hash('aa'),
  }));
  state.checkpoints = Array.from({ length: 4 }, (_, i) => ({
    tick: 'TEST', height: 100 + i, claimedRoot: hash('ff'),
    computedRoot: null, match: false, blockNumber: 100 + i,
    txHash: hash('aa'), from: MINER,
  }));
  const server = createApiServer(state, {});
  await withServer(server, async (port) => {
    const deposits = await (
      await fetch(`http://127.0.0.1:${port}/api/deposits?tick=TEST&offset=2&limit=2`)
    ).json();
    assert.equal(deposits.total, 5);
    assert.equal(deposits.offset, 2);
    assert.equal(deposits.limit, 2);
    assert.deepEqual(deposits.deposits.map((d) => d.dep), ['dep-2', 'dep-3']);

    const checkpoints = await (
      await fetch(`http://127.0.0.1:${port}/api/checkpoints?offset=3&limit=10`)
    ).json();
    assert.equal(checkpoints.total, 4);
    assert.equal(checkpoints.checkpoints.length, 1);

    const bad = await fetch(`http://127.0.0.1:${port}/api/deposits?offset=-1`);
    assert.equal(bad.status, 400);
  });
});

test('QD-12: CORS reflects only allowlisted origins, never wildcard', async () => {
  const server = createApiServer(reserveState(), {
    corsOrigins: ['https://dashboard.example'],
  });
  await withServer(server, async (port) => {
    const allowed = await fetch(`http://127.0.0.1:${port}/api/overview`, {
      headers: { Origin: 'https://dashboard.example' },
    });
    assert.equal(
      allowed.headers.get('access-control-allow-origin'),
      'https://dashboard.example'
    );
    const denied = await fetch(`http://127.0.0.1:${port}/api/overview`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
    const preflight = await fetch(`http://127.0.0.1:${port}/api/overview`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://dashboard.example' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(
      preflight.headers.get('access-control-allow-origin'),
      'https://dashboard.example'
    );
  });
  // Default: no CORS headers at all.
  const bare = createApiServer(reserveState(), { corsOrigins: [] });
  await withServer(bare, async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/overview`, {
      headers: { Origin: 'https://dashboard.example' },
    });
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });
});

test('QD-12: per-IP rate limiting returns 429 with Retry-After', async () => {
  const server = createApiServer(reserveState(), {
    rateLimit: { windowMs: 60000, max: 2 },
  });
  await withServer(server, async (port) => {
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/overview`)).status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/overview`)).status, 200);
    const limited = await fetch(`http://127.0.0.1:${port}/api/overview`);
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  });
});

test('QD-12: scan config defaults and mainnet refusals', () => {
  assert.deepEqual(
    resolveScanConfig({ chainId: 11155111, startBlock: 0 }),
    { chainId: 11155111, startBlock: 0, confirmations: 12 }
  );
  assert.equal(
    resolveScanConfig({ chainId: 1, startBlock: 100, confirmations: '12' }).confirmations,
    12
  );
  assert.throws(
    () => resolveScanConfig({ chainId: 1, startBlock: 0, confirmations: 12 }),
    /startBlock must be > 0/
  );
  assert.throws(
    () => resolveScanConfig({ chainId: 1, startBlock: 100, confirmations: 0 }),
    /confirmations=0 refused/
  );
  assert.equal(
    resolveScanConfig({
      chainId: 1, startBlock: 0, confirmations: 0,
      allowZeroStartBlock: true, allowZeroConfirmations: true,
    }).confirmations,
    0
  );
  assert.throws(
    () => resolveScanConfig({ chainId: 1, startBlock: -1 }),
    /startBlock must be an integer/
  );
  assert.throws(
    () => resolveScanConfig({ chainId: 1, startBlock: 100, confirmations: 1.5 }),
    /confirmations must be an integer/
  );
});

test('QD-12: RPC failover across endpoints with health, no URL secrets leaked', async () => {
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    if (url.includes('primary')) return { ok: false, status: 500 };
    return { ok: true, json: async () => ({ result: '0x2a' }) };
  };
  const rpc = createRpcClient(
    'https://primary.example/rpc?key=supersecret,https://fallback.example/rpc',
    { fetchImpl, retryDelayMs: 0 }
  );
  assert.equal(await rpc('eth_blockNumber', []), '0x2a');
  assert.equal(seen.length, 2);
  const health = rpc.health();
  assert.equal(health.totalEndpoints, 2);
  assert.equal(health.endpoints[0].failures, 1);
  assert.equal(health.endpoints[0].consecutiveFailures, 1);
  assert.equal(health.endpoints[1].successes, 1);
  assert.ok(!JSON.stringify(health).includes('supersecret'));

  // Array form + JSON-RPC error also fails over.
  const rpc2 = createRpcClient(['https://a.example', 'https://b.example'], {
    retryDelayMs: 0,
    fetchImpl: async (url) =>
      url.includes('a.example')
        ? { ok: true, json: async () => ({ error: { message: 'boom' } }) }
        : { ok: true, json: async () => ({ result: '0x1' }) },
  });
  assert.equal(await rpc2('eth_chainId', []), '0x1');
  assert.throws(() => createRpcClient('not-a-url'), /http\(s\) URL/);
});

test('QD-12: chain-id gate and scanner refuse wrong-chain RPC', async () => {
  const wrongChain = async () => '0x1';
  await assert.rejects(assertRpcChainId(wrongChain, 11155111), /chainId mismatch/);
  assert.equal(await assertRpcChainId(chainRpc(), 11155111), 11155111);

  const state = new IndexerState({ chainId: 11155111 });
  const errors = [];
  const stop = startScanner(state, wrongChain, {
    startBlock: 100, confirmations: 0, intervalMs: 10000,
    onScan: ({ error }) => error && errors.push(error),
  });
  try {
    for (let i = 0; i < 50 && errors.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.match(errors[0], /chainId mismatch/);
    assert.equal(state.lastBlock, -1); // nothing scanned
  } finally {
    stop();
  }
});

test('QD-12: scanner applies confirmation lag on the right chain', async () => {
  const state = new IndexerState({ chainId: 11155111 });
  let scanned = null;
  const stop = startScanner(state, chainRpc(), {
    startBlock: 100, confirmations: 1, intervalMs: 10000,
    onScan: (info) => { scanned = info; },
  });
  try {
    for (let i = 0; i < 50 && !scanned; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(scanned.tip, 101);
    assert.equal(scanned.target, 100); // tip - 1 confirmation
    assert.equal(state.lastBlock, 100);
  } finally {
    stop();
  }
});

test('QD-12: scanBlocks throws on null canonical block instead of keeping stale tip', async () => {
  const state = liveState();
  const nullRpc = async () => null;
  await assert.rejects(scanBlocks(state, nullRpc, 100, 100), /stale tip/);
  const fresh = new IndexerState({ chainId: 11155111 });
  await assert.rejects(scanBlocks(fresh, nullRpc, 100, 100), /unavailable \(null from RPC\)/);
});

test('QD-10: sparse checkpoint-root retention prunes old heights', () => {
  const state = new IndexerState({
    chainId: 11155111,
    checkpointRetention: { every: 10, recent: 5 },
  });
  state.ingestBlock(chainBlocks()[0]); // deploy at 100
  for (let n = 101; n <= 130; n++) {
    state.ingestBlock({
      number: n, hash: blockHash(n), parentHash: n === 101 ? hash('10') : blockHash(n - 1),
      timestamp: 1000 + n, transactions: [],
    });
  }
  assert.equal(state.checkpoint('TEST', 101), null); // pruned
  assert.ok(state.checkpoint('TEST', 110)); // every-10th retained
  assert.ok(state.checkpoint('TEST', 120));
  assert.ok(state.checkpoint('TEST', 129)); // recent window retained
  assert.ok(state.checkpoint('TEST', 130)); // tip
  const heights = [...state.checkpointRoots.values()].map((r) => r.height);
  assert.ok(heights.length <= 10, `retained ${heights.length} roots`);
});

test('QD-10: checkpoints list is capped; snapshot strips old block hashes', () => {
  const state = new IndexerState({ chainId: 11155111, checkpointsLimit: 3 });
  state.ingestBlock(chainBlocks()[0]);
  for (let n = 101; n <= 105; n++) {
    state.ingestBlock({
      number: n, hash: blockHash(n), parentHash: n === 101 ? hash('10') : blockHash(n - 1),
      timestamp: 1000 + n,
      transactions: [
        tx(MINER, buildCheckpointInscription({ tick: 'TEST', height: 100, root: hash('ff') }), n),
      ],
    });
  }
  assert.equal(state.checkpoints.length, 3);
  assert.deepEqual(state.checkpoints.map((c) => c.blockNumber), [103, 104, 105]);

  const wide = new IndexerState({ chainId: 11155111 });
  for (let n = 1; n <= 2000; n++) wide.recordBlock(n, blockHash(n), n);
  const snapshot = wide.snapshotJSON();
  const kept = Object.keys(snapshot.blockHashes).map(Number);
  assert.ok(Math.min(...kept) > 1000);
  assert.ok(kept.length <= 1000);
  assert.equal(Object.keys(snapshot.blockTimes).length, kept.length);
});

// ---- QD-11 relayer ----

const redeemEvent = (overrides = {}) => ({
  nonce: 7,
  burner: OTHER,
  inscriptionRecipient: MINER,
  inscriptionAmount: '250',
  txHash: hash('cd'),
  blockNumber: 500,
  ...overrides,
});

test('QD-11: redeem watcher dedupes, gates on confirmations, plans idempotently', () => {
  const watcher = new RedeemWatcher({
    tick: 'TEST', chainId: 11155111, confirmations: 12,
    custodyAddress: CUSTODY, attesterAddress: OTHER,
    depositResolver: () => ({ dep: 'dep-1', amt: '250' }),
  });
  const first = watcher.ingest(redeemEvent(), { currentBlock: 505 });
  assert.equal(first.duplicate, false);
  assert.equal(first.record.status, 'pending');
  const dup = watcher.ingest(redeemEvent(), { currentBlock: 505 });
  assert.equal(dup.duplicate, true);
  assert.equal(watcher.list().length, 1);
  assert.throws(
    () => watcher.ingest(redeemEvent({ inscriptionAmount: '251' })),
    /conflicting redeem event/
  );

  const key = first.record.key;
  const early = watcher.planRelease(key, { currentBlock: 511 });
  assert.equal(early.ready, false);
  assert.equal(early.status, 'pending');
  assert.match(early.reason, /awaiting confirmations/);

  const plan = watcher.planRelease(key, { currentBlock: 512 });
  assert.equal(plan.ready, true);
  assert.equal(plan.status, 'release-ready');
  assert.equal(plan.rid, 'redeem-11155111-7');
  assert.deepEqual(plan.inscription, {
    p: 'qdecay', op: 'redeem-release', tick: 'TEST',
    dep: 'dep-1', rid: 'redeem-11155111-7', to: MINER,
  });
  // Idempotent: same plan again, even with a different dep supplied.
  assert.deepEqual(watcher.planRelease(key, { dep: 'dep-other' }), plan);

  const released = watcher.markReleased(key, { releaseTxHash: hash('ef'), blockNumber: 513 });
  assert.equal(released.status, 'released');
  assert.equal(watcher.markReleased(key).status, 'released'); // idempotent
  const afterRelease = watcher.planRelease(key);
  assert.equal(afterRelease.status, 'released');
  assert.equal(afterRelease.ready, false);
  assert.deepEqual(afterRelease.inscription, plan.inscription);
  assert.throws(() => watcher.markFailed(key, 'late'), /already released/);
});

test('QD-11: missing deposit mapping and failed state', () => {
  const watcher = new RedeemWatcher({ tick: 'TEST', chainId: 11155111, confirmations: 0 });
  const { record } = watcher.ingest(redeemEvent(), { currentBlock: 500 });
  const unmapped = watcher.planRelease(record.key);
  assert.equal(unmapped.ready, false);
  assert.match(unmapped.reason, /deposit mapping required/);
  const mapped = watcher.planRelease(record.key, { dep: 'dep-9' });
  assert.equal(mapped.ready, true);
  assert.equal(mapped.dep, 'dep-9');

  const other = watcher.ingest(
    redeemEvent({ nonce: 8, txHash: hash('ce') }), { currentBlock: 500 }
  ).record;
  assert.equal(watcher.markFailed(other.key, 'operator rejected').status, 'failed');
  assert.equal(watcher.markFailed(other.key, 'again').status, 'failed');
  const failedPlan = watcher.planRelease(other.key, { dep: 'dep-1' });
  assert.equal(failedPlan.ready, false);
  assert.equal(failedPlan.status, 'failed');
});

test('QD-11: relayer persistence survives restart (duplicate + released preserved)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qdecay-relayer-'));
  try {
    const file = join(dir, 'relayer.json');
    const watcher = RedeemWatcher.loadFromFile(file, {
      tick: 'TEST', chainId: 11155111, confirmations: 2,
      depositResolver: () => 'dep-1',
    });
    const { record } = watcher.ingest(redeemEvent(), { currentBlock: 502 });
    const plan = watcher.planRelease(record.key);
    watcher.markReleased(record.key, { releaseTxHash: hash('ef') });
    // A still-pending record ingested at an already-known tip persists too.
    const pending = watcher.ingest(
      redeemEvent({ nonce: 9, txHash: hash('cf'), blockNumber: 600 }),
      { currentBlock: 502 }
    ).record;
    assert.equal(pending.status, 'pending');

    const restored = RedeemWatcher.loadFromFile(file, { chainId: 11155111 });
    assert.equal(restored.list().length, 2);
    assert.equal(restored.get(pending.key).status, 'pending');
    assert.equal(restored.get(record.key).status, 'released');
    assert.equal(restored.ingest(redeemEvent()).duplicate, true);
    assert.deepEqual(restored.planRelease(record.key).inscription, plan.inscription);
    assert.deepEqual(readdirSync(dir), ['relayer.json']); // atomic, no temp leftovers
    assert.throws(
      () => RedeemWatcher.loadFromFile(file, { chainId: 1 }),
      /chainId .* != configured/
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('QD-11: Redeem log decoding and eth_getLogs fetch', async () => {
  const word = (value) => BigInt(value).toString(16).padStart(64, '0');
  const addressWord = (a) => a.slice(2).padStart(64, '0');
  const log = {
    topics: [redeemEventTopic()],
    data:
      '0x' + addressWord(OTHER) + addressWord(MINER) +
      word(250) + word(250n * 10n ** 18n) + word(7),
    transactionHash: hash('cd'),
    blockNumber: '0x1f4',
  };
  const decoded = decodeRedeemLog(log);
  assert.equal(decoded.burner, OTHER);
  assert.equal(decoded.inscriptionRecipient, MINER);
  assert.equal(decoded.inscriptionAmount, '250');
  assert.equal(decoded.nonce, 7);
  assert.equal(decoded.blockNumber, 500);

  let filter;
  const events = await fetchRedeemEvents({
    rpc: async (method, params) => {
      assert.equal(method, 'eth_getLogs');
      filter = params[0];
      return [log];
    },
    wrapperAddress: WRAPPER, fromBlock: 490, toBlock: 510,
  });
  assert.equal(filter.address, WRAPPER);
  assert.deepEqual(filter.topics, [redeemEventTopic()]);
  assert.equal(events[0].nonce, 7);
});

// ---- CLI surface ----

function runCli(args, env) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [join(ROOT, 'src/cli.js'), ...args],
      {
        cwd: ROOT,
        timeout: 20000,
        env: {
          ...process.env,
          QDECAY_RPC_URL: '',
          QDECAY_RPC_URLS: '',
          QDECAY_WRAPPER_ADDRESS: '',
          QDECAY_CUSTODY_ADDRESS: '',
          QDECAY_DATA_FILE: '',
          QDECAY_START_BLOCK: '',
          ...env,
        },
      },
      (error, stdout, stderr) =>
        resolve({ code: error?.code ?? 0, stdout, stderr })
    );
  });
}

test('QD-09 CLI: verify exits non-zero and prints unverified for empty journal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qdecay-verify-'));
  try {
    const file = join(dir, 'state.json');
    new IndexerState({ chainId: 11155111 }).saveToFile(file);
    const result = await runCli(['verify', '--data-file', file], {
      QDECAY_CHAIN_ID: '11155111',
    });
    assert.equal(result.code, 1);
    assert.match(result.stdout, /status=unverified/);
    assert.match(result.stdout, /coverage from=null to=null blocks=0/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('QD-09 CLI: rebuild against loopback JSON-RPC compares roots', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qdecay-rebuild-'));
  const rpcServer = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', async () => {
      const { id, method, params } = JSON.parse(body);
      const result = await chainRpc()(method, params);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    });
  });
  try {
    const file = join(dir, 'state.json');
    liveState().saveToFile(file);
    await new Promise((resolve) => rpcServer.listen(0, '127.0.0.1', resolve));
    const result = await runCli(
      ['rebuild', '--from-block', '100', '--to-block', '101', '--data-file', file],
      {
        QDECAY_CHAIN_ID: '11155111',
        QDECAY_RPC_URL: `http://127.0.0.1:${rpcServer.address().port}`,
      }
    );
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /status=match/);
    assert.match(result.stdout, /coverage from=100 to=101 blocks=2/);
  } finally {
    rpcServer.closeAllConnections?.();
    await new Promise((resolve) => rpcServer.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('QD-08 CLI: reserve labels --wrapped-supply manual/unverified', async () => {
  const server = createApiServer(reserveState(), {});
  await withServer(server, async (port) => {
    const result = await runCli(
      ['reserve', '--tick', 'TEST', '--custody', CUSTODY, '--wrapped-supply', '750'],
      {
        QDECAY_CHAIN_ID: '11155111',
        QDECAY_SERVER_URL: `http://127.0.0.1:${port}`,
      }
    );
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /official\): source unverified/);
    assert.match(result.stdout, /manual calculation \(source manual, official false, unverified\)/);
  });
});

test('QD-12 CLI: indexer refuses mainnet genesis start and zero confirmations', async () => {
  const genesis = await runCli(
    ['indexer', '--start-block', '0', '--confirmations', '12'],
    { QDECAY_CHAIN_ID: '1', QDECAY_RPC_URL: 'http://127.0.0.1:9' }
  );
  assert.equal(genesis.code, 1);
  assert.match(genesis.stderr, /startBlock must be > 0/);

  const zeroConf = await runCli(
    ['indexer', '--start-block', '100', '--confirmations', '0'],
    { QDECAY_CHAIN_ID: '1', QDECAY_RPC_URL: 'http://127.0.0.1:9' }
  );
  assert.equal(zeroConf.code, 1);
  assert.match(zeroConf.stderr, /confirmations=0 refused/);
});
