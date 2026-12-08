// Browser mining worker: searches qnonces for an assigned shard of the 128
// sub-proofs. Each sub-proof index s only tries qnonces ≡ s (mod subs), so
// qnonces are guaranteed distinct across sub-proofs within one mint.
// Messages in:  {type:'start', ctx, thresholdPpm, subs, subIndices, base}
//               {type:'stop'}
// Messages out: {type:'progress', tries, bestPpm}
//               {type:'found', subIndex, qnonce, peakPpm, tries}
//               {type:'done', tries}
import { QuantumEvaluator, quantumPreimage } from './quantum.js';

let stopped = false;

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  if (msg.type === 'stop') { stopped = true; return; }
  if (msg.type !== 'start') return;
  stopped = false;
  const { ctx, thresholdPpm, subs, subIndices, base } = msg;
  const evaluator = new QuantumEvaluator();
  let tries = 0;
  let bestPpm = 0;
  let lastReport = Date.now();

  for (const subIndex of subIndices) {
    let counter = 0;
    let found = false;
    while (!found) {
      // Small chunks so a 'stop' message can land between them.
      for (let chunk = 0; chunk < 8 && !found; chunk++) {
        if (stopped) return;
        const qnonce = base + counter * subs + subIndex;
        counter++;
        tries++;
        const peak = evaluator.peakPpm(quantumPreimage(ctx, subIndex, qnonce));
        if (peak > bestPpm) bestPpm = peak;
        if (peak >= thresholdPpm) {
          found = true;
          self.postMessage({ type: 'found', subIndex, qnonce, peakPpm: peak, tries });
        }
      }
      const now = Date.now();
      if (!found && now - lastReport >= 250) {
        lastReport = now;
        self.postMessage({ type: 'progress', tries, bestPpm });
      }
      if (!found) await new Promise((r) => setTimeout(r, 0));
    }
    if (stopped) return;
  }
  self.postMessage({ type: 'done', tries, bestPpm });
};
