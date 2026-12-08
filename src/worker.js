// Mining worker: searches only its assigned sub-proof indices (QD-06
// sharding). The parent merges partial results from all workers, so
// `threads` workers split the `subs` sub-proofs instead of each repeating
// the whole proof. Qnonces encode (candidate * subs + subIndex), which
// guarantees distinct qnonces across sub-proofs and workers: workers stride
// the candidate space, sub-indices occupy disjoint residue classes.
// Supports both proof types: 'quantum' (peak detector ppm threshold) and
// 'sha256' (leading zero bits).
import { parentPort, workerData } from 'node:worker_threads';
import { checkSubProof } from './protocol.js';
import { QuantumEvaluator, quantumPreimage } from './quantum.js';

const { ctx, bits, ppm, proofType, subs, subIndices, start, step } = workerData;
const evaluator = proofType === 'quantum' ? new QuantumEvaluator() : null;

let bestPpm = 0;
let tries = 0;
const startedAt = Date.now();
let lastReport = startedAt;

for (const subIndex of subIndices) {
  let candidate = start;
  for (;;) {
    const qnonce = candidate * subs + subIndex;
    let ok = false;
    let peak = null;
    if (evaluator) {
      peak = evaluator.peakPpm(quantumPreimage(ctx, subIndex, qnonce));
      if (peak > bestPpm) bestPpm = peak;
      ok = peak >= ppm;
    } else {
      ok = checkSubProof(ctx, subIndex, qnonce, bits);
    }
    tries++;
    if (ok) {
      parentPort.postMessage({
        type: 'subproof',
        subIndex,
        qnonce,
        peak,
        tries,
        bestPpm,
      });
      break;
    }
    candidate += step;
    if ((tries & 0x3ff) === 0) {
      const now = Date.now();
      if (now - lastReport >= 1000) {
        lastReport = now;
        parentPort.postMessage({ type: 'progress', tries, bestPpm });
      }
    }
  }
}

parentPort.postMessage({
  type: 'done',
  tries,
  bestPpm,
  elapsedSec: (Date.now() - startedAt) / 1000,
});
