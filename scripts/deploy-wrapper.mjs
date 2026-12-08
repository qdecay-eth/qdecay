#!/usr/bin/env node
// Deploy contracts/WrappedQDCY.sol to Ethereum mainnet (chainId 1).
//
// Safety model:
// - Dry-run by default: read-only RPC checks (chainId, deployer balance,
//   nonce, base fee, eth_estimateGas) and a funding report. Nothing is
//   signed or broadcast without an explicit --broadcast flag.
// - --broadcast additionally requires the deployer balance to cover the
//   worst-case cost (gasLimit x maxFeePerGas) before signing.
// - The deployer private key is read from QDECAY_PRIVATE_KEY or from a
//   JSON key file (--key-file, default ~/workspace/.proofmint-deployer.json)
//   and is never printed.
//
// Constructor defaults come from contracts/artifacts/WrappedQDCY.json
// (name "Wrapped QDECAY", symbol "wQDCY", owner/attester = deployer,
// cap = 21,000,000,000 inscription units). The attester starts as the
// deployer EOA and MUST be rotated to a multisig (setAttester) before
// deposits are enabled; see README bridge trust model.

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { privateKeyToAddress, signEip1559Transaction, isAddress } from '../src/evm.js';
import { createRpcClient, hexToBigInt, toHex } from '../src/rpc.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACT = join(ROOT, 'contracts', 'artifacts', 'WrappedQDCY.json');
const DEPLOYMENT_RECORD = join(ROOT, 'contracts', 'artifacts', 'deployment-mainnet.json');
const EXPECTED_CHAIN_ID = 1;
const DEFAULT_RPC = 'https://ethereum.publicnode.com';

function parseFlags(args) {
  const flags = {};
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
    }
  }
  return flags;
}

// ---- minimal ABI encoding for (string,string,address,address,uint256) ----
const word = (value) => BigInt(value).toString(16).padStart(64, '0');
const addressWord = (address) =>
  String(address).toLowerCase().replace(/^0x/, '').padStart(64, '0');
function stringTail(value) {
  const bytes = Buffer.from(String(value), 'utf8');
  const padded = Buffer.alloc(Math.ceil(bytes.length / 32) * 32);
  bytes.copy(padded);
  return word(bytes.length) + padded.toString('hex');
}
export function encodeConstructorArgs({ name, symbol, owner, attester, maxInscriptionSupply }) {
  const headSize = 5 * 32;
  const nameTail = stringTail(name);
  const symbolTail = stringTail(symbol);
  return (
    word(headSize) +
    word(headSize + nameTail.length / 2) +
    addressWord(owner) +
    addressWord(attester) +
    word(maxInscriptionSupply) +
    nameTail +
    symbolTail
  );
}

function loadDeployerKey(flags) {
  const envKey = process.env.QDECAY_PRIVATE_KEY;
  if (envKey && !envKey.includes('your_')) return envKey;
  const keyFile = flags['key-file'] ?? join(homedir(), 'workspace', '.proofmint-deployer.json');
  if (existsSync(keyFile)) {
    const parsed = JSON.parse(readFileSync(keyFile, 'utf8'));
    if (parsed.privateKey) return parsed.privateKey;
  }
  return null;
}

const formatEth = (wei) => (Number(wei) / 1e18).toFixed(8);

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const artifact = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
  const defaults = artifact.constructorDefaults;
  const privateKey = loadDeployerKey(flags);
  const deployer = privateKey
    ? privateKeyToAddress(privateKey)
    : (flags.deployer ?? defaults.owner);
  const constructorArgs = {
    name: flags.name ?? defaults.name,
    symbol: flags.symbol ?? defaults.symbol,
    owner: flags.owner ?? deployer,
    attester: flags.attester ?? process.env.QDECAY_ATTESTER_ADDRESS ?? deployer,
    maxInscriptionSupply: flags.cap ?? defaults.maxInscriptionSupply,
  };
  for (const field of ['owner', 'attester']) {
    if (!isAddress(constructorArgs[field])) throw new Error(`invalid ${field} address`);
  }
  const initCode = artifact.bytecode + encodeConstructorArgs(constructorArgs);

  const plan = {
    contract: artifact.contractName,
    compiler: artifact.compiler,
    sourceSha256: artifact.sourceSha256,
    chainId: EXPECTED_CHAIN_ID,
    deployer,
    constructorArgs,
    initCodeBytes: (initCode.length - 2) / 2,
    broadcast: Boolean(flags.broadcast),
  };

  if (flags.offline) {
    // No RPC: report the plan with a placeholder gas estimate so tests and
    // reviewers can inspect constructor encoding without network access.
    plan.mode = 'offline';
    plan.estimatedGas = null;
    console.log(JSON.stringify(plan, null, 2));
    console.log('offline dry-run: no RPC calls, nothing signed or broadcast');
    return;
  }

  const rpcUrl = flags.rpc ?? process.env.QDECAY_RPC_URL ?? DEFAULT_RPC;
  const rpc = createRpcClient(rpcUrl);
  const chainId = Number(hexToBigInt(await rpc('eth_chainId', [])));
  if (chainId !== EXPECTED_CHAIN_ID) {
    throw new Error(`chainId mismatch: RPC reports ${chainId}, expected ${EXPECTED_CHAIN_ID} (mainnet)`);
  }
  const [balanceWei, nonce, block] = await Promise.all([
    rpc('eth_getBalance', [deployer, 'latest']).then(hexToBigInt),
    rpc('eth_getTransactionCount', [deployer, 'pending']).then((h) => Number(hexToBigInt(h))),
    rpc('eth_getBlockByNumber', ['latest', false]),
  ]);
  const baseFee = block?.baseFeePerGas ? hexToBigInt(block.baseFeePerGas) : 1000000000n;
  const priority = 1000000n; // 0.001 gwei
  const maxGwei = Number(flags['max-gwei'] ?? process.env.QDECAY_MAX_GWEI ?? 30);
  const cap = BigInt(Math.round(maxGwei * 1e9));
  if (baseFee > cap) {
    throw new Error(`base fee ${Number(baseFee) / 1e9} gwei exceeds --max-gwei ${maxGwei}`);
  }
  const maxFeePerGas = baseFee * 2n + priority < cap ? baseFee * 2n + priority : cap;

  let estimatedGas;
  try {
    estimatedGas = hexToBigInt(
      await rpc('eth_estimateGas', [{ from: deployer, data: initCode }])
    );
  } catch (err) {
    // eth_estimateGas fails when the deployer cannot cover the cost
    // (balance 0). Fall back to a bytecode-size heuristic and say so.
    estimatedGas = 1200000n;
    plan.estimateNote = `eth_estimateGas failed (${err.message}); using fallback 1,200,000 gas`;
  }
  const gasLimit = (estimatedGas * 12n) / 10n; // +20% headroom
  const worstCaseWei = gasLimit * maxFeePerGas;
  const expectedWei = estimatedGas * (baseFee + priority);
  const recommendedWei = (worstCaseWei * 15n) / 10n; // 1.5x buffer for fee spikes

  Object.assign(plan, {
    mode: flags.broadcast ? 'broadcast' : 'dry-run',
    rpc: rpcUrl,
    deployerBalanceWei: balanceWei.toString(),
    deployerBalanceEth: formatEth(balanceWei),
    nonce,
    baseFeeGwei: Number(baseFee) / 1e9,
    maxFeePerGasGwei: Number(maxFeePerGas) / 1e9,
    estimatedGas: estimatedGas.toString(),
    gasLimit: gasLimit.toString(),
    expectedCostEth: formatEth(expectedWei),
    worstCaseCostEth: formatEth(worstCaseWei),
    recommendedFundingEth: formatEth(recommendedWei),
    sufficientBalance: balanceWei >= worstCaseWei,
  });
  console.log(JSON.stringify(plan, null, 2));

  if (!flags.broadcast) {
    console.log(
      plan.sufficientBalance
        ? 'dry-run: balance covers worst-case cost; add --broadcast to deploy'
        : `dry-run: deployer needs at least ${plan.worstCaseCostEth} ETH ` +
            `(recommend ${plan.recommendedFundingEth} ETH with buffer); nothing broadcast`
    );
    return;
  }

  if (!privateKey) throw new Error('no deployer key available (QDECAY_PRIVATE_KEY or --key-file)');
  if (balanceWei < worstCaseWei) {
    throw new Error(
      `insufficient balance: have ${plan.deployerBalanceEth} ETH, need ${plan.worstCaseCostEth} ETH worst-case`
    );
  }
  const signed = signEip1559Transaction(
    {
      chainId: EXPECTED_CHAIN_ID,
      nonce,
      maxPriorityFeePerGas: priority,
      maxFeePerGas,
      gasLimit,
      to: '0x', // contract creation
      value: 0n,
      dataHex: initCode,
    },
    privateKey
  );
  const hash = await rpc('eth_sendRawTransaction', [signed.rawTransactionHex]);
  console.log(`broadcast ${hash}, waiting for confirmation...`);
  let receipt = null;
  for (let i = 0; i < 60 && !receipt; i++) {
    receipt = await rpc('eth_getTransactionReceipt', [hash]);
    if (!receipt) await new Promise((r) => setTimeout(r, 3000));
  }
  if (!receipt) throw new Error(`timed out waiting for receipt: ${hash}`);
  if (receipt.status !== '0x1') throw new Error(`deployment reverted: ${hash}`);
  const record = {
    contract: artifact.contractName,
    chainId: EXPECTED_CHAIN_ID,
    address: receipt.contractAddress,
    deployTx: hash,
    deployer,
    constructorArgs,
    blockNumber: Number(hexToBigInt(receipt.blockNumber)),
    gasUsed: Number(hexToBigInt(receipt.gasUsed)),
    sourceSha256: artifact.sourceSha256,
    deployedAt: new Date().toISOString(),
  };
  const tmp = `${DEPLOYMENT_RECORD}.tmp`;
  writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n');
  renameSync(tmp, DEPLOYMENT_RECORD);
  console.log(`deployed WrappedQDCY at ${record.address} (block ${record.blockNumber})`);
  console.log(`record written to contracts/artifacts/deployment-mainnet.json`);
  console.log('next: rotate attester to multisig via setAttester before enabling deposits');
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((err) => {
    console.error(`error: ${err.message}`);
    process.exitCode = 1;
  });
}
