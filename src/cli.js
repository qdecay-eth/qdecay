#!/usr/bin/env node
// QDECAY CLI: wallet / balance / deploy / mine / transfer / holders / indexer.
// Live sends require an explicit --broadcast flag. Default is dry-run.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_TOKEN,
  buildCheckpointInscription,
  buildDeployInscription,
  buildDepositInscription,
  buildMergeInscription,
  buildMintInscription,
  buildSplitInscription,
  buildTransferInscription,
  buildTransferTrancheInscription,
  buildRedeemReleaseInscription,
  defaultGenesisPins,
  genesisPinViolation,
  OFFICIAL_DEPLOYER,
  trancheIdFor,
  encodeInscription,
  inscriptionToCalldataHex,
  difficultyBits,
  difficultyPpm,
  verifyMintProof,
  verifyQuantumMintProof,
  parseMarketPaymentData,
  allowedMintAmounts,
} from './protocol.js';
import { generatePrivateKey, privateKeyToAddress, signEip1559Transaction, isAddress } from './evm.js';
import { keccak256Hex } from './keccak.js';
import { mineProof, defaultThreads } from './miner.js';
import { mineProofGpu } from './gpu-miner.js';
import { assertRpcChainId, createRpcClient, hexToBigInt, toHex } from './rpc.js';
import {
  IndexerState,
  createApiServer,
  fetchOnchainWrappedSupply,
  parseCorsOrigins,
  rebuildFromChain,
  resolveScanConfig,
  startScanner,
} from './indexer.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---- .env (simple parser, does not override real environment) ----
function loadEnv() {
  const file = join(ROOT, '.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
  }
}
loadEnv();

const env = (name, fallback = '') =>
  process.env[name] ??
  process.env[name.replace(/^QDECAY_/, 'PROOFMINT_')] ??
  fallback;

function tokenFromEnv() {
  const proof = env('PROOF_TYPE', env('QDECAY_PROOF_TYPE', DEFAULT_TOKEN.proof)).toLowerCase();
  if (!['sha256', 'quantum'].includes(proof)) {
    throw new Error(`PROOF_TYPE must be sha256 or quantum, got "${proof}"`);
  }
  return {
    tick: env('QDECAY_TICK', DEFAULT_TOKEN.tick).toUpperCase(),
    max: env('QDECAY_MAX', DEFAULT_TOKEN.max),
    lim: env('QDECAY_LIM', DEFAULT_TOKEN.lim),
    proof,
    ppm: Number(env('QDECAY_PPM', String(DEFAULT_TOKEN.ppm))),
    ppmCurve: Number(env('QDECAY_PPM_CURVE', String(DEFAULT_TOKEN.ppmCurve))),
    bits: Number(env('QDECAY_BITS', String(DEFAULT_TOKEN.bits))),
    curve: Number(env('QDECAY_CURVE', String(DEFAULT_TOKEN.curve))),
    drift: Number(env('QDECAY_DRIFT', String(DEFAULT_TOKEN.drift))),
    delay: Number(env('QDECAY_DELAY', String(DEFAULT_TOKEN.delay))),
    subs: Number(env('QDECAY_SUBS', String(DEFAULT_TOKEN.subs))),
    decayPerHour: env('QDECAY_DECAY_PER_HOUR', DEFAULT_TOKEN.decayPerHour),
    epochBlocks: Number(env('QDECAY_EPOCH_BLOCKS', String(DEFAULT_TOKEN.epochBlocks))),
    targetLotsPerEpoch: Number(
      env('QDECAY_TARGET_LOTS', String(DEFAULT_TOKEN.targetLotsPerEpoch))
    ),
    windowEpochs: Number(env('QDECAY_WINDOW_EPOCHS', String(DEFAULT_TOKEN.windowEpochs))),
    ppmMin: Number(env('QDECAY_PPM_MIN', String(DEFAULT_TOKEN.ppmMin))),
    ppmMax: Number(env('QDECAY_PPM_MAX', String(DEFAULT_TOKEN.ppmMax))),
    fomoRate: Number(env('QDECAY_FOMO_RATE', String(DEFAULT_TOKEN.fomoRate))),
    fomoAlphaCapMilli: Number(
      env('QDECAY_FOMO_ALPHA_CAP_MILLI', String(DEFAULT_TOKEN.fomoAlphaCapMilli))
    ),
    fomoBurnRate: Number(env('QDECAY_FOMO_BURN_RATE', String(DEFAULT_TOKEN.fomoBurnRate))),
    fomoBurnBaseBps: Number(
      env('QDECAY_FOMO_BURN_BASE_BPS', String(DEFAULT_TOKEN.fomoBurnBaseBps))
    ),
    fomoBurnSlopeBps: Number(
      env('QDECAY_FOMO_BURN_SLOPE_BPS', String(DEFAULT_TOKEN.fomoBurnSlopeBps))
    ),
    decayDelay: Number(env('QDECAY_DECAY_DELAY', String(DEFAULT_TOKEN.decayDelay))),
    mintDelay: Number(env('QDECAY_MINT_DELAY', String(DEFAULT_TOKEN.mintDelay))),
    fomoBurnCapBps: Number(
      env('QDECAY_FOMO_BURN_CAP_BPS', String(DEFAULT_TOKEN.fomoBurnCapBps))
    ),
  };
}

function genesisPinsFromEnv() {
  if (env('QDECAY_DISABLE_GENESIS_PINNING') === '1') return {};
  return defaultGenesisPins(env('QDECAY_OFFICIAL_DEPLOYER', OFFICIAL_DEPLOYER));
}

function bridgeOpenFromEnv() {
  // Closed by default at launch; only the exact opt-in value opens it.
  return env('QDECAY_BRIDGE_OPEN') === '1';
}

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

function requireRpc() {
  // QDECAY_RPC_URL may be a comma-separated failover list (QD-12);
  // QDECAY_RPC_URLS is accepted as an alias.
  const url = env('QDECAY_RPC_URL') || env('QDECAY_RPC_URLS');
  if (!url) throw new Error('set QDECAY_RPC_URL in .env (see .env.example)');
  return createRpcClient(url);
}

function optionalRpc() {
  const url = env('QDECAY_RPC_URL') || env('QDECAY_RPC_URLS');
  return url ? createRpcClient(url) : null;
}

function parseIntFlag(value, name) {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new Error(`${name} must be an integer, got ${value}`);
  return n;
}

function requireKey() {
  const key = env('QDECAY_PRIVATE_KEY');
  if (!key || key.includes('your_')) {
    throw new Error('set QDECAY_PRIVATE_KEY in .env to a dedicated hot wallet key (npm run wallet:new)');
  }
  return key;
}

async function fetchJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
}

// Indexer API base URL: an explicit QDECAY_SERVER_URL always wins.
// On Ethereum mainnet the public indexer is the default so external
// miners get live difficulty/quota without extra configuration; other
// chains default to a locally running indexer.
function serverUrl() {
  const explicit = env('QDECAY_SERVER_URL');
  if (explicit) return explicit.replace(/\/+$/, '');
  return Number(env('QDECAY_CHAIN_ID', '11155111')) === 1
    ? 'https://qdecay.com'
    : 'http://127.0.0.1:8787';
}

async function fetchServerToken(tick) {
  const server = serverUrl();
  try {
    const data = await fetchJson(`${server}/api/tokens/${tick}`);
    return { token: data.token ?? null, server, error: data.token ? null : 'empty token response' };
  } catch (err) {
    return { token: null, server, error: err.message };
  }
}

async function tokenParamsFromServer(tick) {
  return (await fetchServerToken(tick)).token;
}

// Mainnet live-mining gate: never search for a proof (and never
// broadcast) until the indexer API reports the deployed token and the
// mint opening time has passed. Polls instead of failing so a miner
// can be started before genesis / before minting opens and begins on
// its own. Returns the server token, or null when the mintable quota
// is exhausted (caller exits normally).
async function waitForMainnetToken(tick, requestedAmt) {
  const pollMs = Math.max(250, Number(env('QDECAY_MINE_POLL_MS', '30000')) || 30000);
  for (;;) {
    const { token, server, error } = await fetchServerToken(tick);
    let reason = null;
    if (!token) {
      reason = /HTTP 404/.test(error ?? '')
        ? `genesis not deployed yet (${server} has no ${tick} token)`
        : `indexer API unreachable at ${server} (${error})`;
    } else {
      if (requestedAmt !== undefined) {
        const allowed = allowedMintAmounts({ lim: token.lim });
        if (!allowed.includes(BigInt(requestedAmt))) {
          throw new Error(
            `--amt must be ${allowed.join(' or ')} (half/full lot per server lim ${token.lim})`
          );
        }
      }
      const remaining = token.remaining !== undefined ? BigInt(token.remaining) : null;
      const maxAmt = token.maxMintAmount !== undefined ? BigInt(token.maxMintAmount) : null;
      if (remaining === 0n || maxAmt === 0n) return null;
      const opensAt = Number(token.mintOpensAt ?? 0);
      const nowSec = Math.floor(Date.now() / 1000);
      if (opensAt > nowSec) {
        reason =
          `minting not open yet (opens ${new Date(opensAt * 1000).toISOString()}, ` +
          `in ${opensAt - nowSec}s)`;
      } else {
        return token;
      }
    }
    const retryIn = pollMs >= 1000 ? `${Math.round(pollMs / 1000)}s` : `${pollMs}ms`;
    console.log(`waiting: ${reason}; retrying in ${retryIn} (Ctrl+C to stop)`);
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

function estimateGas(calldataHex) {
  const bytes = (calldataHex.length - 2) / 2;
  return 21000n + BigInt(bytes) * 40n + 4000n;
}

async function estimateFees(rpc, maxGwei) {
  const block = await rpc('eth_getBlockByNumber', ['latest', false]);
  const baseFee = block?.baseFeePerGas ? hexToBigInt(block.baseFeePerGas) : 1000000000n;
  const priority = 1000000n; // 0.001 gwei
  const cap = BigInt(Math.round(Number(maxGwei) * 1e9));
  if (baseFee > cap) {
    throw new Error(`base fee ${(Number(baseFee) / 1e9).toFixed(3)} gwei exceeds --max-gwei ${maxGwei}`);
  }
  const maxFee = baseFee * 2n + priority < cap ? baseFee * 2n + priority : cap;
  return { maxFeePerGas: maxFee, maxPriorityFeePerGas: priority, baseFee };
}

async function sendInscription({ rpc, privateKey, chainId, inscription, maxGwei, expectedNonce }) {
  const from = privateKeyToAddress(privateKey);
  const nonce = Number(hexToBigInt(await rpc('eth_getTransactionCount', [from, 'pending'])));
  if (expectedNonce !== undefined && nonce !== expectedNonce) {
    throw new Error(
      `pending nonce ${nonce} != proof-bound nonce ${expectedNonce}; aborting broadcast (re-mine)`
    );
  }
  const dataHex = inscriptionToCalldataHex(inscription);
  const fees = await estimateFees(rpc, maxGwei);
  const signed = signEip1559Transaction(
    {
      chainId,
      nonce,
      maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      maxFeePerGas: fees.maxFeePerGas,
      gasLimit: estimateGas(dataHex),
      to: from,
      value: 0n,
      dataHex,
    },
    privateKey
  );
  const hash = await rpc('eth_sendRawTransaction', [signed.rawTransactionHex]);
  console.log(`broadcast ${hash}, waiting for confirmation...`);
  for (let i = 0; i < 60; i++) {
    const receipt = await rpc('eth_getTransactionReceipt', [hash]);
    if (receipt) {
      if (receipt.status !== '0x1') throw new Error(`transaction reverted: ${hash}`);
      console.log(`confirmed in block ${Number(hexToBigInt(receipt.blockNumber))}, gasUsed ${Number(hexToBigInt(receipt.gasUsed))}`);
      return hash;
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(`timed out waiting for receipt: ${hash}`);
}

// ---- commands ----

function cmdWalletNew() {
  const privateKey = generatePrivateKey();
  console.log('New dedicated hot wallet (store the key offline, never share it):');
  console.log(`  address     : ${privateKeyToAddress(privateKey)}`);
  console.log(`  private key : ${privateKey}`);
  console.log('Put the key in .env as QDECAY_PRIVATE_KEY and fund the address with a little testnet ETH.');
}

async function cmdBalance(positional) {
  const address = positional[0] ?? privateKeyToAddress(requireKey());
  if (!isAddress(address)) throw new Error('invalid address');
  console.log(`address: ${address}`);
  if (env('QDECAY_RPC_URL')) {
    const rpc = requireRpc();
    const wei = hexToBigInt(await rpc('eth_getBalance', [address, 'latest']));
    console.log(`ETH balance: ${Number(wei) / 1e18}`);
  }
  const server = serverUrl();
  try {
    const data = await fetchJson(`${server}/api/address/${address}`);
    for (const [tick, bal] of Object.entries(data.balances)) {
      const trancheBal = data.trancheBalances?.[tick] ?? '0';
      const total = data.totalBalances?.[tick] ?? bal;
      console.log(`${tick} balance: ${bal} fungible + ${trancheBal} tranches = ${total} total`);
    }
  } catch {
    console.log('(indexer API unreachable; inscription balances unavailable)');
  }
}

async function cmdHolders(flags) {
  const tick = (flags.tick ?? tokenFromEnv().tick).toUpperCase();
  const server = serverUrl();
  const limit = Number(flags.limit ?? 25);
  const offset = (Math.max(1, Number(flags.page ?? 1)) - 1) * limit;
  const data = await fetchJson(`${server}/api/tokens/${tick}?offset=${offset}&limit=${limit}`);
  const difficulty = data.token.proof === 'quantum' ? `ppm ${data.token.ppm}` : `bits ${data.token.bits}`;
  console.log(`${tick}: minted ${data.token.minted}/${data.token.max} (${data.token.progressPct}%), timeDecayed ${data.token.timeDecayed ?? 0}, activityDecayed ${data.token.activityDecayed ?? 0}, epochBurned ${data.token.epochBurned ?? 0}, remaining ${data.token.remaining}, rollingRate ${data.token.rollingRateLotsPerHour ?? 'n/a'} lots/h, alpha ${data.token.fomoAlpha ?? 'n/a'}, proof ${data.token.proof ?? 'sha256'}, ${difficulty}, holders ${data.totalHolders}`);
  for (const h of data.holders) console.log(`  #${h.rank} ${h.address} ${h.balance}`);
}

async function cmdDeploy(flags) {
  const token = tokenFromEnv();
  const inscription = buildDeployInscription(token);
  console.log(encodeInscription(inscription));
  const key = env('QDECAY_PRIVATE_KEY');
  if (key && !key.includes('your_')) {
    const violation = genesisPinViolation(
      inscription, privateKeyToAddress(key), genesisPinsFromEnv()
    );
    if (violation) throw new Error(violation);
  }
  if (!flags.broadcast) {
    console.log('dry-run: add --broadcast to send the deploy transaction');
    return;
  }
  const rpc = requireRpc();
  const chainId = Number(env('QDECAY_CHAIN_ID', '11155111'));
  await sendInscription({
    rpc,
    privateKey: requireKey(),
    chainId,
    inscription,
    maxGwei: flags['max-gwei'] ?? env('QDECAY_MAX_GWEI', '30'),
  });
}

async function cmdTransfer(flags) {
  const token = tokenFromEnv();
  if (!isAddress(flags.to ?? '')) throw new Error('usage: transfer --to 0xRecipient --amt 1000 [--broadcast]');
  const inscription = buildTransferInscription({ tick: token.tick, amt: flags.amt ?? token.lim, to: flags.to });
  console.log(encodeInscription(inscription));
  if (!flags.broadcast) {
    console.log('dry-run: add --broadcast to send the transfer transaction');
    return;
  }
  const rpc = requireRpc();
  await sendInscription({
    rpc,
    privateKey: requireKey(),
    chainId: Number(env('QDECAY_CHAIN_ID', '11155111')),
    inscription,
    maxGwei: flags['max-gwei'] ?? env('QDECAY_MAX_GWEI', '30'),
  });
}

async function sendOrDryRun(inscription, flags, label) {
  console.log(encodeInscription(inscription));
  if (!flags.broadcast) {
    console.log(`dry-run: add --broadcast to send the ${label} transaction`);
    return null;
  }
  const rpc = requireRpc();
  return sendInscription({
    rpc,
    privateKey: requireKey(),
    chainId: Number(env('QDECAY_CHAIN_ID', '11155111')),
    inscription,
    maxGwei: flags['max-gwei'] ?? env('QDECAY_MAX_GWEI', '30'),
  });
}

async function cmdSplit(flags) {
  const token = tokenFromEnv();
  const amts = String(flags.amts ?? '').split(',').map((a) => a.trim()).filter(Boolean);
  if (!amts.length) throw new Error('usage: split --amts 10000,20000,70000 [--broadcast]');
  const inscription = buildSplitInscription({ tick: token.tick, amts });
  const hash = await sendOrDryRun(inscription, flags, 'split');
  if (hash) {
    const chainId = Number(env('QDECAY_CHAIN_ID', '11155111'));
    amts.forEach((amt, i) => {
      console.log(`  tranche ${trancheIdFor(chainId, token.tick, hash, i)} amt ${amt}`);
    });
  } else {
    console.log('tranche ids are derived from the split tx hash (see README)');
  }
}

async function cmdMerge(flags) {
  const token = tokenFromEnv();
  const ids = String(flags.ids ?? '').split(',').map((a) => a.trim()).filter(Boolean);
  if (!ids.length) throw new Error('usage: merge --ids tr_...,tr_... [--broadcast]');
  await sendOrDryRun(buildMergeInscription({ tick: token.tick, ids }), flags, 'merge');
}

async function cmdTransferTranche(flags) {
  const token = tokenFromEnv();
  if (!flags.id || !isAddress(flags.to ?? '')) {
    throw new Error('usage: transfer-tranche --id tr_... --to 0xRecipient [--broadcast]');
  }
  await sendOrDryRun(
    buildTransferTrancheInscription({ tick: token.tick, id: flags.id, to: flags.to }),
    flags,
    'transfer-tranche'
  );
}

async function cmdDeposit(flags) {
  const token = tokenFromEnv();
  const custody = flags.custody ?? env('QDECAY_CUSTODY_ADDRESS');
  if (!isAddress(custody ?? '') || !flags.dep) {
    throw new Error(
      'usage: deposit (--amt N | --tranche tr_...) --custody 0xCustody --dep deposit-id [--broadcast]'
    );
  }
  if ((flags.amt === undefined) === (flags.tranche === undefined)) {
    throw new Error('deposit needs exactly one of --amt or --tranche');
  }
  if (flags.broadcast && !bridgeOpenFromEnv()) {
    throw new Error(
      'bridge closed: deposit inscriptions are rejected until QDECAY_BRIDGE_OPEN=1'
    );
  }
  await sendOrDryRun(
    buildDepositInscription({
      tick: token.tick,
      amt: flags.amt,
      tranche: flags.tranche,
      to: custody,
      dep: flags.dep,
    }),
    flags,
    'deposit'
  );
}

async function cmdRedeemRelease(flags) {
  const token = tokenFromEnv();
  if (!flags.dep || !flags.rid || !isAddress(flags.to ?? '')) {
    throw new Error('usage: redeem-release --dep deposit-id --rid redeem-id --to 0xRecipient [--broadcast]');
  }
  await sendOrDryRun(
    buildRedeemReleaseInscription({ tick: token.tick, dep: flags.dep, rid: flags.rid, to: flags.to }),
    flags,
    'redeem-release'
  );
}

async function cmdTranches(flags, positional) {
  const token = tokenFromEnv();
  const address = positional[0] ?? flags.address ??
    (env('QDECAY_PRIVATE_KEY') && !env('QDECAY_PRIVATE_KEY').includes('your_')
      ? privateKeyToAddress(env('QDECAY_PRIVATE_KEY'))
      : null);
  if (!address || !isAddress(address)) throw new Error('usage: tranches [0xAddress] [--tick QDCY]');
  const server = serverUrl();
  const tick = (flags.tick ?? token.tick).toUpperCase();
  const data = await fetchJson(`${server}/api/tranches/${address}?tick=${tick}`);
  console.log(`${tick} tranches for ${address}: ${data.tranches.length}`);
  for (const tr of data.tranches) console.log(`  ${tr.id} amt ${tr.amt} created block ${tr.createdBlock}`);
}

async function cmdReserve(flags) {
  const token = tokenFromEnv();
  const tick = (flags.tick ?? token.tick).toUpperCase();
  const custody = flags.custody ?? env('QDECAY_CUSTODY_ADDRESS');
  if (!isAddress(custody ?? '')) {
    throw new Error('usage: reserve --custody 0xCustody [--wrapped-supply N | --wrapper 0xWrapper]');
  }
  const manualSupply = flags['wrapped-supply'];
  if (manualSupply !== undefined && !/^(0|[1-9][0-9]*)$/.test(String(manualSupply))) {
    throw new Error('--wrapped-supply must be a decimal integer');
  }
  const wrapper = flags.wrapper ?? env('QDECAY_WRAPPER_ADDRESS');
  if (wrapper && !isAddress(wrapper)) throw new Error('invalid wrapper address');

  // QD-08: prefer the server's own on-chain reserve read. A CLI-read
  // totalSupply is never forwarded to the server as a caller-supplied
  // wrappedSupply (that was the old, trust-me pattern); --wrapped-supply
  // is sent only as an explicitly manual/unverified calculation.
  const server = serverUrl();
  const query = new URLSearchParams({ tick, custody });
  if (manualSupply !== undefined) query.set('wrappedSupply', String(manualSupply));
  const res = await fetch(`${server}/api/reserve?${query}`, {
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => null);
  if (!data || (res.status !== 200 && res.status !== 502)) {
    throw new Error(`HTTP ${res.status} from ${server}/api/reserve${data?.error ? `: ${data.error}` : ''}`);
  }
  console.log(
    `${tick} reserve (official): source ${data.source ?? 'unverified'}, ` +
      `custody ${data.custodyTotal} (fungible ${data.custodyBalance} + tranches ${data.custodyTrancheTotal}), ` +
      `wrappedSupply ${data.wrappedSupply ?? 'unknown'}, fullyBacked ${data.fullyBacked ?? 'unknown'}, ` +
      `surplus ${data.surplus ?? 'unknown'}` +
      (data.source === 'onchain'
        ? `, chainId ${data.chainId}, wrapper ${data.wrapper}, blockHeight ${data.blockHeight}`
        : '')
  );
  if (data.error) console.log(`  on-chain read error: ${data.error}`);
  if (data.manual) {
    console.log(
      `  manual calculation (source manual, official false, unverified): ` +
        `wrappedSupply ${data.manual.wrappedSupply}, fullyBacked ${data.manual.fullyBacked}, ` +
        `surplus ${data.manual.surplus}`
    );
  }
  // Server has no on-chain reserve configured but the operator gave a
  // wrapper: do the verified read here (chain id + contract code +
  // totalSupply pinned to a block height) and label it as CLI-read.
  if (data.source !== 'onchain' && wrapper) {
    const rpc = requireRpc();
    const onchain = await fetchOnchainWrappedSupply({
      rpc,
      wrapperAddress: wrapper,
      chainId: Number(env('QDECAY_CHAIN_ID', '11155111')),
    });
    const custodyTotal = BigInt(data.custodyTotal);
    const wrapped = BigInt(onchain.wrappedSupply);
    console.log(
      `  CLI on-chain read (source onchain): wrapper ${onchain.wrapper} ` +
        `totalSupply ${onchain.wrappedSupply} inscription units at blockHeight ` +
        `${onchain.blockHeight}, chainId ${onchain.chainId}, ` +
        `fullyBacked ${custodyTotal >= wrapped}, surplus ${custodyTotal - wrapped}`
    );
  } else if (data.source !== 'onchain' && manualSupply === undefined) {
    console.log(
      '  official reserve unverified: configure the indexer with ' +
        'QDECAY_RPC_URL + QDECAY_WRAPPER_ADDRESS, or pass --wrapper for a CLI on-chain read'
    );
  }
  console.log(`  deposits recorded: ${data.deposits.length}, height ${data.height}, root ${data.root}`);
}

async function cmdMine(flags) {
  const token = tokenFromEnv();
  const threads = flags.threads ? Number(flags.threads) : defaultThreads();
  const count = Math.max(1, Number(flags.count ?? 1));
  const amt = flags.amt ?? token.lim;
  // On mainnet the half/full amounts come from the server token's lim
  // and are validated by the wait gate; elsewhere use local defaults.
  const isMainnet = Number(env('QDECAY_CHAIN_ID', '11155111')) === 1;
  if (flags.amt !== undefined && !flags.offline && !isMainnet &&
      !allowedMintAmounts(token).includes(BigInt(flags.amt))) {
    throw new Error(`--amt must be ${allowedMintAmounts(token).join(' or ')} (half/full lot)`);
  }
  const proofType = String(flags.proof ?? token.proof).toLowerCase();
  if (!['sha256', 'quantum'].includes(proofType)) {
    throw new Error(`--proof must be sha256 or quantum, got "${proofType}"`);
  }
  if (flags.gpu && proofType !== 'quantum') {
    throw new Error('--gpu supports the quantum proof only');
  }

  if (flags.offline) {
    const bits = Number(flags.bits ?? 12);
    const ppm = Number(flags.ppm ?? token.ppm);
    const ctx = {
      chainId: Number(env('QDECAY_CHAIN_ID', '11155111')),
      tick: token.tick,
      amt,
      miner: '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf',
      anchor: 100,
      anchorHash: '0x' + '11'.repeat(32),
      txNonce: 0,
    };
    const subs = Number(flags.subs ?? token.subs);
    const difficulty = proofType === 'quantum' ? `ppm>=${ppm}` : `bits=${bits}`;
    console.log(`offline benchmark: proof=${proofType} ${difficulty} subs=${subs} threads=${threads}${flags.gpu ? ' gpu' : ''}`);
    const result = flags.gpu
      ? await mineProofGpu({ ctx, ppm, subs, bin: flags['gpu-bin'], batch: flags['gpu-batch'], device: flags['gpu-device'] })
      : await mineProof({ ctx, bits, ppm, proofType, subs, threads });
    console.log(`found qnonces=${result.qnonces.join(',')} tries=${result.tries} elapsed=${result.elapsedSec.toFixed(2)}s eval/s=${result.evalPerSec}`);
    if (proofType === 'quantum') {
      const verification = verifyQuantumMintProof(ctx, result.qnonces, ppm, subs);
      console.log(`peaks ppm=${verification.peaks.join(',')} verify: ${verification.valid}`);
    } else {
      console.log(`verify: ${verifyMintProof(ctx, result.qnonces, bits, subs)}`);
    }
    return;
  }

  const rpc = requireRpc();
  const chainId = Number(env('QDECAY_CHAIN_ID', '11155111'));
  const privateKey = env('QDECAY_PRIVATE_KEY');
  const miner = flags.miner ?? (privateKey && !privateKey.includes('your_') ? privateKeyToAddress(privateKey) : null);
  if (!miner || !isAddress(miner)) throw new Error('set QDECAY_PRIVATE_KEY or pass --miner 0xAddress');

  // QD-06: every attempt re-reads tip, difficulty and maxMintAmount from
  // the indexer, binds the exact pending tx nonce into the proof, and
  // aborts/restarts before the anchor leaves the drift window or the
  // required difficulty changes mid-search.
  for (let round = 1; round <= count; round++) {
    for (let attempt = 1; ; attempt++) {
      // Mainnet: block here (polling) until genesis is deployed and
      // minting is open; exhausted quota exits normally.
      const serverToken = chainId === 1
        ? await waitForMainnetToken(token.tick, flags.amt)
        : await tokenParamsFromServer(token.tick);
      if (chainId === 1 && serverToken === null) {
        console.log('mintable quota exhausted; nothing to mine');
        return;
      }
      const liveProofType = serverToken?.proof ?? proofType;
      const bits = Number(flags.bits ?? serverToken?.bits ?? difficultyBits(0n, token));
      const ppm = Number(flags.ppm ?? serverToken?.ppm ?? difficultyPpm(0n, token));
      const delay = serverToken?.delay ?? token.delay;
      const drift = serverToken?.drift ?? token.drift;
      const subs = serverToken?.subs ?? token.subs;
      // Default to full lot, drop to half lot when quota no longer fits
      // a full lot, final partial below half lot at exhaustion.
      const maxAmt = serverToken?.maxMintAmount !== undefined
        ? BigInt(serverToken.maxMintAmount) : BigInt(token.lim);
      const [halfLot, fullLot] = allowedMintAmounts({ lim: serverToken?.lim ?? token.lim });
      const mintAmt = flags.amt ??
        (maxAmt >= fullLot ? fullLot : maxAmt >= halfLot ? halfLot : maxAmt).toString();
      if (BigInt(mintAmt) === 0n) {
        console.log('mintable quota exhausted; nothing to mine');
        return;
      }
      const difficulty = liveProofType === 'quantum' ? `ppm>=${ppm}` : `bits=${bits}`;
      console.log(
        `mining ${token.tick} round ${round}/${count} attempt ${attempt}: proof=${liveProofType} ${difficulty} subs=${subs} amt=${mintAmt} threads=${threads} miner=${miner}`
      );
      if (serverToken && liveProofType === 'quantum') {
        console.log(
          `  dynamic difficulty: curve ${serverToken.curvePpm} ppm, adjustment ${serverToken.dynamicAdjustment} ppm, epoch ${serverToken.epoch}, window lots ${serverToken.windowLots ?? 'n/a'} / target ${serverToken.windowTarget ?? 'n/a'}`
        );
        console.log(
          `  supply: minted ${serverToken.minted}, timeDecayed ${serverToken.timeDecayed}, activityDecayed ${serverToken.activityDecayed}, epochBurned ${serverToken.epochBurned}, remaining mintable ${serverToken.remaining}, maxMintAmount ${serverToken.maxMintAmount}`
        );
        console.log(
          `  fomo: rolling rate ${serverToken.rollingRateLotsPerHour} lots/h, alpha ${serverToken.fomoAlpha}, epoch burn ${serverToken.currentEpochBurnBps} bps (last ${serverToken.lastEpochBurned})`
        );
      }

      const tip = Number(hexToBigInt(await rpc('eth_blockNumber', [])));
      const anchor = Math.max(0, tip - delay);
      const anchorBlock = await rpc('eth_getBlockByNumber', [toHex(anchor), false]);
      const txNonce = Number(hexToBigInt(await rpc('eth_getTransactionCount', [miner, 'pending'])));
      const ctx = { chainId, tick: token.tick, amt: mintAmt, miner, anchor, anchorHash: anchorBlock.hash, txNonce };

      const controller = new AbortController();
      let restartReason = null;
      const watcher = setInterval(async () => {
        try {
          const nowTip = Number(hexToBigInt(await rpc('eth_blockNumber', [])));
          if (nowTip - anchor >= drift - 1) {
            restartReason = `anchor ${anchor} expiring at tip ${nowTip} (drift ${drift})`;
            controller.abort();
            return;
          }
          const fresh = await tokenParamsFromServer(token.tick);
          if (fresh && liveProofType === 'quantum' && flags.ppm === undefined && fresh.ppm !== ppm) {
            restartReason = `difficulty changed ${ppm} -> ${fresh.ppm} ppm`;
            controller.abort();
          } else if (fresh && fresh.maxMintAmount !== undefined && flags.amt === undefined &&
                     BigInt(fresh.maxMintAmount) < BigInt(mintAmt)) {
            restartReason = `maxMintAmount dropped to ${fresh.maxMintAmount}`;
            controller.abort();
          }
        } catch {
          // transient RPC/indexer errors do not abort the search
        }
      }, 2000);

      let result;
      try {
        const search = flags.gpu && liveProofType === 'quantum'
          ? (opts) => mineProofGpu({ ctx, ppm, subs, bin: flags['gpu-bin'], batch: flags['gpu-batch'], device: flags['gpu-device'], signal: opts.signal, onProgress: opts.onProgress })
          : (opts) => mineProof(opts);
        result = await search({
          ctx,
          bits,
          ppm,
          proofType: liveProofType,
          subs,
          threads,
          signal: controller.signal,
          onProgress: ({ tries, found, bestPpm, elapsedSec }) =>
            process.stdout.write(
              `\r  round ${round}/${count}: tries=${tries} subproofs=${found}/${subs}` +
                (liveProofType === 'quantum' ? ` best=${bestPpm}ppm` : '') +
                ` ${elapsedSec.toFixed(0)}s`
            ),
        });
      } catch (err) {
        clearInterval(watcher);
        process.stdout.write('\n');
        if (err.name === 'AbortError') {
          console.log(`restarting: ${restartReason ?? 'aborted'}`);
          continue;
        }
        throw err;
      }
      clearInterval(watcher);
      process.stdout.write('\n');
      const inscription = buildMintInscription({
        tick: token.tick,
        amt: mintAmt,
        anchor,
        anchorHash: anchorBlock.hash,
        qnonces: result.qnonces,
        proof: liveProofType,
      });
      console.log(
        `round ${round}: proof found tries=${result.tries} eval/s=${result.evalPerSec}` +
          (result.peaks?.length ? ` peaks ppm=${result.peaks.join(',')}` : '')
      );
      console.log(encodeInscription(inscription));
      if (flags.broadcast) {
        try {
          await sendInscription({
            rpc,
            privateKey: requireKey(),
            chainId,
            inscription,
            maxGwei: flags['max-gwei'] ?? env('QDECAY_MAX_GWEI', '30'),
            expectedNonce: txNonce,
          });
        } catch (err) {
          if (String(err.message).includes('proof-bound nonce')) {
            console.log(`restarting: ${err.message}`);
            continue;
          }
          throw err;
        }
      } else {
        console.log('dry-run: add --broadcast to send mint transactions');
      }
      break; // round complete
    }
  }
}

async function cmdIndexer(flags) {
  const chainId = parseIntFlag(env('QDECAY_CHAIN_ID', '11155111'), 'QDECAY_CHAIN_ID');
  const dataFile = flags['data-file'] ?? env('QDECAY_DATA_FILE') ?? null;
  const marketCustody = flags['market-custody'] ?? env('QDECAY_MARKET_CUSTODY_ADDRESS') ?? null;
  if (marketCustody && !isAddress(marketCustody)) throw new Error('invalid market custody address');
  const state = IndexerState.loadFromFile(dataFile || null, chainId, {
    genesisPins: genesisPinsFromEnv(),
    marketCustody: marketCustody || null,
    bridgeOpen: bridgeOpenFromEnv(),
  });
  if (state.chainId !== chainId) {
    throw new Error(
      `data file chainId ${state.chainId} != configured QDECAY_CHAIN_ID ${chainId}`
    );
  }
  const port = parseIntFlag(flags.port ?? env('QDECAY_PORT', '8787'), 'port');
  if (port < 0 || port > 65535) throw new Error(`port out of range: ${port}`);
  // QD-12: explicit host binding, loopback by default.
  const host = flags.host ?? env('QDECAY_HOST', '127.0.0.1');
  const rpc = optionalRpc();
  const scanning = Boolean(rpc) && !flags['no-scan'];
  // QD-12 production scan config, validated before listening/scanning:
  // confirmations default 12 (env fallback '12'); mainnet refuses zero
  // confirmations and a zero start block without explicit override flags.
  const scanConfig = scanning
    ? resolveScanConfig({
        chainId,
        startBlock: flags['start-block'] ?? env('QDECAY_START_BLOCK', '0'),
        confirmations: flags.confirmations ?? env('QDECAY_CONFIRMATIONS', '12'),
        allowZeroConfirmations: Boolean(flags['allow-zero-confirmations']),
        allowZeroStartBlock: Boolean(
          flags['allow-zero-start-block'] ?? flags['allow-genesis-start']
        ),
      })
    : null;
  if (scanConfig && scanConfig.confirmations === 0) {
    console.log('warning: confirmations=0 (zero-confirmation indexing; reorgs can move balances)');
  }
  const wrapperAddress = flags.wrapper ?? env('QDECAY_WRAPPER_ADDRESS') ?? null;
  const custodyAddress = flags.custody ?? env('QDECAY_CUSTODY_ADDRESS') ?? null;
  if (wrapperAddress && !isAddress(wrapperAddress)) throw new Error('invalid wrapper address');
  if (custodyAddress && !isAddress(custodyAddress)) throw new Error('invalid custody address');
  const corsOrigins = parseCorsOrigins(
    flags['cors-origins'] ?? env('QDECAY_CORS_ORIGINS', '')
  );
  const rateLimit = {
    windowMs: parseIntFlag(
      flags['rate-limit-window-ms'] ?? env('QDECAY_RATE_LIMIT_WINDOW_MS', '60000'),
      'rate-limit-window-ms'
    ),
    max: parseIntFlag(
      flags['rate-limit-max'] ?? env('QDECAY_RATE_LIMIT_MAX', '600'),
      'rate-limit-max'
    ),
  };
  // QD-12: verify the RPC really is the configured chain before scanning.
  if (scanning) await assertRpcChainId(rpc, chainId);
  // Market payment verification: look the payment tx up on-chain and
  // require a successful receipt before recording it for settlement.
  const paymentVerifier = rpc
    ? async (paymentTxHash) => {
        const [tx, receipt] = await Promise.all([
          rpc('eth_getTransactionByHash', [paymentTxHash]),
          rpc('eth_getTransactionReceipt', [paymentTxHash]),
        ]);
        if (!tx || !receipt || receipt.status !== '0x1') return null;
        const listingId = parseMarketPaymentData(tx.input ?? '0x');
        if (!listingId) return null;
        return {
          hash: tx.hash,
          from: tx.from,
          to: tx.to,
          valueWei: hexToBigInt(tx.value ?? '0x0'),
          listingId,
          blockNumber: Number(hexToBigInt(receipt.blockNumber)),
        };
      }
    : null;
  const server = createApiServer(state, {
    publicDir: join(ROOT, 'public'),
    rpc,
    wrapperAddress: wrapperAddress || null,
    custodyAddress: custodyAddress || null,
    corsOrigins,
    rateLimit,
    paymentVerifier,
  });
  await new Promise((resolve) => server.listen(port, host, resolve));
  console.log(`indexer API + dashboard on http://${host}:${port}/`);
  console.log(
    `  chainId ${chainId}, CORS origins ${corsOrigins.length ? corsOrigins.join(',') : '(none)'}, ` +
      `rate limit ${rateLimit.max}/${rateLimit.windowMs}ms per IP, ` +
      `reserve ${rpc && wrapperAddress ? 'on-chain' : 'unverified (no rpc/wrapper configured)'}`
  );
  if (scanning) {
    startScanner(state, rpc, {
      startBlock: scanConfig.startBlock,
      confirmations: scanConfig.confirmations,
      dataFile: dataFile || null,
      onScan: ({ tip, applied, error }) =>
        console.log(error ? `scan error: ${error}` : `scanned to block ${tip}, applied ${applied}`),
    });
    console.log(
      `scanner running from block ${scanConfig.startBlock} with ` +
        `${scanConfig.confirmations} confirmations (Ctrl+C to stop)`
    );
  } else {
    console.log('no RPC configured or --no-scan: serving API only');
  }
}

async function cmdCheckpoint(flags) {
  const tick = (flags.tick ?? tokenFromEnv().tick).toUpperCase();
  const server = serverUrl();
  const heightQuery = flags.height !== undefined ? `&height=${Number(flags.height)}` : '';
  const record = await fetchJson(`${server}/api/checkpoint?tick=${tick}${heightQuery}`);
  console.log(
    `${tick} checkpoint at height ${record.height}: root ${record.root}, minted ${record.minted}, decayed ${record.decayed}, remaining ${record.remaining}`
  );
  const inscription = buildCheckpointInscription({
    tick,
    height: record.height,
    root: record.root,
  });
  console.log(encodeInscription(inscription));
  if (!flags.broadcast) {
    console.log('dry-run: add --broadcast to anchor this checkpoint on-chain');
    return;
  }
  const rpc = requireRpc();
  await sendInscription({
    rpc,
    privateKey: requireKey(),
    chainId: Number(env('QDECAY_CHAIN_ID', '11155111')),
    inscription,
    maxGwei: flags['max-gwei'] ?? env('QDECAY_MAX_GWEI', '30'),
  });
}

async function cmdVerify(flags) {
  const dataFile = flags['data-file'] ?? env('QDECAY_DATA_FILE');
  if (!dataFile) {
    throw new Error('set QDECAY_DATA_FILE or pass --data-file <indexer-state.json>');
  }
  if (!existsSync(dataFile)) throw new Error(`data file not found: ${dataFile}`);
  const state = IndexerState.loadFromFile(dataFile, Number(env('QDECAY_CHAIN_ID', '11155111')), {
    genesisPins: genesisPinsFromEnv(),
    bridgeOpen: bridgeOpenFromEnv(),
  });
  const result = state.replayJournal();
  const { coverage } = result;
  console.log(
    `replay verify at height ${result.height}: status=${result.status} match=${result.match} ` +
      `coverage from=${coverage.from} to=${coverage.to} blocks=${coverage.blocks}`
  );
  for (const [tick, entry] of Object.entries(result.tokens)) {
    console.log(`  ${tick}: live ${entry.liveRoot}`);
    console.log(`  ${tick}: replay ${entry.replayRoot} (${entry.match ? 'match' : 'MISMATCH'})`);
  }
  if (result.note) console.log(`  (${result.note})`);
  // QD-09: unverified (e.g. empty journal) is a failure, not a MATCH.
  if (!result.match || result.status === 'unverified') process.exitCode = 1;
}

async function cmdRebuild(flags) {
  const chainId = parseIntFlag(env('QDECAY_CHAIN_ID', '11155111'), 'QDECAY_CHAIN_ID');
  const rpc = requireRpc();
  const dataFile = flags['data-file'] ?? env('QDECAY_DATA_FILE');
  let liveState = null;
  if (dataFile && existsSync(dataFile)) {
    liveState = IndexerState.loadFromFile(dataFile, chainId, {
      genesisPins: genesisPinsFromEnv(),
      bridgeOpen: bridgeOpenFromEnv(),
    });
    if (liveState.chainId !== chainId) {
      throw new Error(`data file chainId ${liveState.chainId} != configured ${chainId}`);
    }
  } else if (flags['data-file']) {
    throw new Error(`data file not found: ${flags['data-file']}`);
  }
  const fromBlock = flags['from-block'] ?? env('QDECAY_START_BLOCK');
  if (fromBlock === undefined || fromBlock === '') {
    throw new Error('usage: rebuild --from-block N [--to-block M] [--data-file FILE]');
  }
  // Reuse the production start-block gate (mainnet needs a verified
  // deploy block, not genesis, unless explicitly overridden).
  const { startBlock } = resolveScanConfig({
    chainId,
    startBlock: fromBlock,
    confirmations: 12,
    allowZeroStartBlock: Boolean(
      flags['allow-zero-start-block'] ?? flags['allow-genesis-start']
    ),
  });
  const toBlock =
    flags['to-block'] !== undefined
      ? parseIntFlag(flags['to-block'], 'to-block')
      : liveState && liveState.lastBlock >= startBlock
        ? liveState.lastBlock
        : undefined;
  const result = await rebuildFromChain({
    rpc,
    chainId,
    genesisPins: genesisPinsFromEnv(),
    fromBlock: startBlock,
    toBlock,
    liveState,
    bridgeOpen: bridgeOpenFromEnv(),
  });
  const { coverage } = result;
  console.log(
    `rebuild: status=${result.status} match=${result.match} ` +
      `coverage from=${coverage.from} to=${coverage.to} blocks=${coverage.blocks} ` +
      `applied=${result.applied}`
  );
  for (const [tick, entry] of Object.entries(result.tokens)) {
    console.log(`  ${tick}: rebuilt ${entry.rebuiltRoot}`);
    console.log(
      `  ${tick}: live ${entry.liveRoot ?? 'unavailable'} ` +
        `(${entry.match === null ? 'unverified' : entry.match ? 'match' : 'MISMATCH'})`
    );
  }
  if (!liveState) {
    console.log('  (no live data file supplied: rebuilt roots only, nothing compared)');
  }
  if (result.status === 'mismatch' || result.status === 'unverified') {
    process.exitCode = 1;
  }
}

async function cmdSelftest() {
  const checks = [];
  checks.push(['keccak256 empty vector', keccak256Hex('') === '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470']);
  checks.push([
    'address derivation vector',
    privateKeyToAddress('0x' + '0'.repeat(63) + '1') === '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf',
  ]);
  const ctx = {
    chainId: 11155111,
    tick: 'QDCY',
    amt: '1000',
    miner: '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf',
    anchor: 100,
    anchorHash: '0x' + '11'.repeat(32),
    txNonce: 0,
  };
  const result = await mineProof({ ctx, bits: 8, subs: 4, threads: 2 });
  checks.push(['sha256 proof generate + verify', verifyMintProof(ctx, result.qnonces, 8, 4)]);
  const quantumResult = await mineProof({ ctx, ppm: 20000, proofType: 'quantum', subs: 4, threads: 2 });
  checks.push([
    'quantum proof generate + verify',
    verifyQuantumMintProof(ctx, quantumResult.qnonces, 20000, 4).valid,
  ]);
  let ok = true;
  for (const [name, passed] of checks) {
    console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`);
    ok = ok && passed;
  }
  if (!ok) process.exitCode = 1;
}

function printHelp() {
  console.log(`QDECAY CLI
  wallet:new                 generate a dedicated hot wallet
  balance [address]          ETH + inscription balances
  deploy [--broadcast]       deploy inscription (dry-run by default)
  mine --offline [--proof quantum|sha256] [--ppm N] [--bits N]
                             offline proof benchmark (default proof: quantum)
  mine [--count N] [--threads N] [--max-gwei G] [--broadcast]
                             mine against live RPC anchor (dry-run unless
                             --broadcast; --count defaults to 1 lot; on
                             mainnet waits/polls until genesis is deployed
                             and minting is open, then starts by itself)
  mine --gpu [--gpu-bin PATH] [--gpu-batch N] [--gpu-device N]
                             search with the native CUDA miner (gpu/cuda);
                             same anchor/difficulty refresh + dry-run safety
  transfer --to 0x.. --amt N [--broadcast]
  split --amts N,N,... [--broadcast]
                             split fungible balance into tranches
  merge --ids tr_..,... [--broadcast]
                             merge owned tranches back to balance
  transfer-tranche --id tr_.. --to 0x.. [--broadcast]
  deposit (--amt N | --tranche tr_..) --custody 0x.. --dep ID [--broadcast]
                             bridge deposit to custody (dry-run default;
                             broadcast refused unless QDECAY_BRIDGE_OPEN=1)
  redeem-release --dep ID --rid ID --to 0x.. [--broadcast]
                             custody releases a locked deposit (dry-run default)
  tranches [0xAddress]       list tranches from indexer API
  reserve --custody 0x.. [--wrapped-supply N | --wrapper 0x..]
                             reserve check: server on-chain read preferred;
                             --wrapped-supply is manual/unverified only
  holders [--tick QDCY]      holder leaderboard from indexer API
  indexer [--port 8787] [--host 127.0.0.1] [--start-block N]
          [--confirmations N] [--allow-zero-confirmations]
          [--allow-zero-start-block]
                             run indexer scanner + API + dashboard
                             (confirmations default 12; mainnet refuses
                             zero confirmations / genesis start)
  checkpoint [--tick QDCY] [--height N] [--broadcast]
                             state-root checkpoint inscription (dry-run default)
  verify [--data-file FILE]  replay indexer journal, print status/coverage
                             (exit non-zero on mismatch or unverified)
  rebuild --from-block N [--to-block M] [--data-file FILE]
                             rebuild from deploy/start block into a fresh
                             state and compare roots with the live state
  selftest                   quick local checks`);
}

const [command, ...rest] = process.argv.slice(2);
const { flags, positional } = parseFlags(rest);

try {
  switch (command) {
    case 'wallet:new':
      cmdWalletNew();
      break;
    case 'balance':
      await cmdBalance(positional);
      break;
    case 'deploy':
      await cmdDeploy(flags);
      break;
    case 'mine':
      await cmdMine(flags);
      break;
    case 'transfer':
      await cmdTransfer(flags);
      break;
    case 'split':
      await cmdSplit(flags);
      break;
    case 'merge':
      await cmdMerge(flags);
      break;
    case 'transfer-tranche':
      await cmdTransferTranche(flags);
      break;
    case 'deposit':
      await cmdDeposit(flags);
      break;
    case 'redeem-release':
      await cmdRedeemRelease(flags);
      break;
    case 'tranches':
      await cmdTranches(flags, positional);
      break;
    case 'reserve':
      await cmdReserve(flags);
      break;
    case 'holders':
      await cmdHolders(flags);
      break;
    case 'indexer':
      await cmdIndexer(flags);
      break;
    case 'checkpoint':
      await cmdCheckpoint(flags);
      break;
    case 'verify':
      await cmdVerify(flags);
      break;
    case 'rebuild':
      await cmdRebuild(flags);
      break;
    case 'selftest':
      await cmdSelftest();
      break;
    default:
      printHelp();
  }
} catch (err) {
  console.error(`error: ${err.message}`);
  process.exitCode = 1;
}
