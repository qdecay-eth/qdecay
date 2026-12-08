// Native GPU miner bridge: spawns the CUDA binary (gpu/cuda) for proof
// search and returns the same result shape as mineProof() in miner.js,
// so the CLI anchor/difficulty/nonce refresh loop and dry-run/broadcast
// safety are unchanged. The binary holds no keys and never broadcasts;
// it searches qnonces and prints one JSON line. The proof is re-verified
// here with the JS evaluator before it is trusted, on top of the
// binary's own host re-verification.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyQuantumMintProof } from './quantum.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export function defaultGpuBin() {
  const candidates = [
    process.env.QDECAY_GPU_BIN,
    join(ROOT, 'gpu', 'cuda', 'build', 'qdecay-gpu-miner'),
    join(ROOT, 'gpu', 'cuda', 'build', 'Release', 'qdecay-gpu-miner.exe'),
    join(ROOT, 'gpu', 'cuda', 'qdecay-gpu-miner'),
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  return candidates[1];
}

/**
 * Search for a quantum mint proof on the native GPU miner.
 * ctx: { chainId, tick, amt, miner, anchor, anchorHash, txNonce }
 * options: { bin, batch, blockThreads, device, signal, onProgress }
 * Aborting kills the child and rejects with AbortError, matching
 * mineProof() semantics for anchor-expiry restarts.
 */
export function mineProofGpu({ ctx, ppm, subs, bin, batch, blockThreads, device, signal, onProgress }) {
  const exe = bin || defaultGpuBin();
  const args = [
    '--search', '--json',
    '--chain-id', String(ctx.chainId),
    '--tick', String(ctx.tick),
    '--amt', String(ctx.amt),
    '--miner', String(ctx.miner),
    '--anchor', String(ctx.anchor),
    '--anchor-hash', String(ctx.anchorHash),
    '--tx-nonce', String(ctx.txNonce),
    '--ppm', String(ppm),
    '--subs', String(subs),
  ];
  if (batch) args.push('--batch', String(batch));
  if (blockThreads) args.push('--block-threads', String(blockThreads));
  if (device !== undefined && device !== null) args.push('--device', String(device));

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('mining aborted');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const startedAt = Date.now();
    const child = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderrTail = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      fn(value);
    };
    const onAbort = () => {
      child.kill('SIGTERM');
      const err = new Error('mining aborted');
      err.name = 'AbortError';
      finish(reject, err);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => {
      stderrTail = (stderrTail + d).slice(-4096);
      if (onProgress) {
        const text = String(d);
        const matches = [...text.matchAll(/sub-proofs (\d+)\/(\d+) tries=(\d+) best=(\d+) ppm/g)];
        const last = matches[matches.length - 1];
        if (last) {
          onProgress({
            tries: Number(last[3]),
            found: Number(last[1]),
            bestPpm: Number(last[4]),
            elapsedSec: (Date.now() - startedAt) / 1000,
          });
        }
      }
    });
    child.on('error', (err) => {
      finish(reject, new Error(
        `failed to start GPU miner (${exe}): ${err.message}. ` +
        'Build it first: cmake -S gpu/cuda -B gpu/cuda/build && cmake --build gpu/cuda/build (see gpu/cuda/README.md)'
      ));
    });
    child.on('close', (code) => {
      if (settled) return;
      if (code !== 0) {
        finish(reject, new Error(`GPU miner exited ${code}: ${stderrTail.trim().split('\n').pop() || ''}`));
        return;
      }
      let parsed;
      try {
        const lines = stdout.trim().split('\n').filter(Boolean);
        parsed = JSON.parse(lines[lines.length - 1]);
      } catch {
        finish(reject, new Error(`GPU miner returned unparseable output: ${stdout.slice(0, 200)}`));
        return;
      }
      const qnonces = parsed.qnonces;
      if (!Array.isArray(qnonces) || qnonces.length !== subs ||
          new Set(qnonces).size !== subs) {
        finish(reject, new Error('GPU miner returned malformed qnonces'));
        return;
      }
      // Independent JS re-verification; never trust the child blindly.
      const verification = verifyQuantumMintProof(ctx, qnonces, ppm, subs);
      if (!verification.valid) {
        finish(reject, new Error('GPU miner proof failed JS re-verification'));
        return;
      }
      const elapsedSec = Math.max(0.001, (Date.now() - startedAt) / 1000);
      finish(resolve, {
        qnonces,
        peaks: verification.peaks,
        tries: parsed.tries ?? 0,
        elapsedSec,
        evalPerSec: Math.round((parsed.tries ?? 0) / elapsedSec),
        threads: 0,
        backend: parsed.backend || 'cuda',
      });
    });
  });
}
