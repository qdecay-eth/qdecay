// Multi-thread proof search pool (QD-06): workers shard the sub-proof
// indices between them and the parent merges partial results, so total
// work divides across threads instead of every worker repeating the whole
// proof. Supports AbortSignal so callers can stop/restart when the anchor
// is about to expire or difficulty changes mid-search.

import { Worker } from 'node:worker_threads';
import { availableParallelism } from 'node:os';

export function defaultThreads() {
  try {
    return Math.max(1, availableParallelism());
  } catch {
    return 1;
  }
}

/**
 * Search for a mint proof.
 * ctx: { chainId, tick, amt, miner, anchor, anchorHash, txNonce }
 * proofType 'quantum' uses the ppm threshold; 'sha256' uses bits.
 * options.signal: AbortSignal; aborting terminates workers and rejects
 * with an AbortError (name === 'AbortError').
 * Returns { qnonces, peaks, tries, elapsedSec, evalPerSec, threads } with
 * qnonces/peaks ordered by sub-proof index.
 */
export function mineProof({
  ctx, bits, ppm, proofType = 'sha256', subs, threads, onProgress, timeoutMs, signal,
}) {
  const threadCount = Math.max(1, Math.min(64, subs, threads ?? defaultThreads()));
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('mining aborted');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const workers = [];
    const triesByWorker = new Array(threadCount).fill(0);
    const qnonces = new Array(subs).fill(null);
    const peaks = new Array(subs).fill(null);
    let found = 0;
    let bestPpm = 0;
    const startedAt = Date.now();
    let settled = false;
    let timer = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      for (const w of workers) w.terminate().catch(() => {});
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    const onAbort = () => {
      const err = new Error('mining aborted');
      err.name = 'AbortError';
      finish(reject, err);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    if (timeoutMs) {
      timer = setTimeout(() => finish(reject, new Error('mining timed out')), timeoutMs);
    }

    // Shard sub-indices round-robin so each worker gets a balanced subset.
    const shards = Array.from({ length: threadCount }, () => []);
    for (let i = 0; i < subs; i++) shards[i % threadCount].push(i);

    for (let i = 0; i < threadCount; i++) {
      const worker = new Worker(new URL('./worker.js', import.meta.url), {
        workerData: {
          ctx, bits, ppm, proofType, subs,
          subIndices: shards[i], start: i, step: threadCount,
        },
      });
      workers.push(worker);
      worker.on('message', (msg) => {
        triesByWorker[i] = msg.tries ?? triesByWorker[i];
        if (msg.bestPpm > bestPpm) bestPpm = msg.bestPpm;
        const totalTries = triesByWorker.reduce((a, b) => a + b, 0);
        if (msg.type === 'subproof') {
          if (qnonces[msg.subIndex] === null) {
            qnonces[msg.subIndex] = msg.qnonce;
            peaks[msg.subIndex] = msg.peak;
            found++;
          }
          if (found >= subs) {
            const elapsedSec = Math.max(0.001, (Date.now() - startedAt) / 1000);
            finish(resolve, {
              qnonces,
              peaks,
              tries: totalTries,
              elapsedSec,
              evalPerSec: Math.round(totalTries / elapsedSec),
              threads: threadCount,
            });
            return;
          }
        }
        if (onProgress) {
          onProgress({
            tries: totalTries,
            found,
            bestPpm,
            elapsedSec: (Date.now() - startedAt) / 1000,
          });
        }
      });
      worker.on('error', (err) => finish(reject, err));
    }
  });
}
