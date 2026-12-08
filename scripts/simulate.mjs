#!/usr/bin/env node
// Offline simulation of time decay + FOMO activity decay + extreme-FOMO
// epoch quota burn + dynamic difficulty with RTX 4070-class GPU miners
// (~150,000 eval/s each, ~30s/lot at the 135,000 ppm base with 128
// sub-proofs). Model: each machine mints 120 lots/hour at base difficulty;
// aggregate capacity scales inversely with expected tries per sub-proof at
// the required ppm (calibrated table in src/quantum.js). Time steps are
// 30-block epochs (~6 min). At each epoch start (epoch >= 1) the epoch
// quota burn destroys burnBps of the remaining quota; mints in the epoch
// additionally burn alpha x amount; then time decay destroys 21 lots
// (21,000,000/hour). Alpha and burnBps come from the rolling window of
// previous epochs exactly as the indexer computes them (src/protocol.js).
// Planning estimate only — real miner behavior, gas limits, and
// tail-calibration uncertainty will move these numbers.

import {
  DEFAULT_TOKEN,
  epochBurnBps,
  fomoAlpha,
  requiredPpm,
} from '../src/protocol.js';
import { expectedQuantumTriesPerSubProof } from '../src/quantum.js';

const LOT = Number(DEFAULT_TOKEN.lim); // 100,000
const MAX_LOTS = Number(DEFAULT_TOKEN.max) / LOT; // 210,000
const EPOCHS_PER_HOUR = 300 / DEFAULT_TOKEN.epochBlocks; // ~10
const DECAY_LOTS_PER_EPOCH =
  Number(DEFAULT_TOKEN.decayPerHour) / LOT / EPOCHS_PER_HOUR; // 21
const BASE_TRIES = expectedQuantumTriesPerSubProof(DEFAULT_TOKEN.ppm);
const LOTS_PER_MACHINE_HOUR_AT_BASE = 120; // 30s/lot

function simulate(machines) {
  const token = { ...DEFAULT_TOKEN, deployBlock: 0, epochMints: {} };
  let mintedLots = 0;
  let timeDecayedLots = 0;
  let activityDecayedLots = 0;
  let epochBurnedLots = 0;
  let epoch = 0;
  let firstEpochLots = 0;
  let ppmMaxSeen = 0;
  let alphaMaxMilli = 0;
  let burnBpsMax = 0;
  const remainingLots = () =>
    MAX_LOTS - mintedLots - timeDecayedLots - activityDecayedLots - epochBurnedLots;
  while (remainingLots() > 1e-9 && epoch < 1000000) {
    const block = epoch * token.epochBlocks;
    const { ppm } = requiredPpm(
      BigInt(Math.round(mintedLots)) * BigInt(LOT),
      token,
      block
    );
    ppmMaxSeen = Math.max(ppmMaxSeen, ppm);
    const { alphaMilli } = fomoAlpha(token, block);
    alphaMaxMilli = Math.max(alphaMaxMilli, alphaMilli);
    const alpha = alphaMilli / 1000;
    if (epoch >= 1) {
      const { burnBps } = epochBurnBps(token, block);
      burnBpsMax = Math.max(burnBpsMax, burnBps);
      epochBurnedLots += Math.min(remainingLots(), (remainingLots() * burnBps) / 10000);
    }
    const capacityPerEpoch =
      (machines * LOTS_PER_MACHINE_HOUR_AT_BASE * (BASE_TRIES / expectedQuantumTriesPerSubProof(ppm))) /
      EPOCHS_PER_HOUR;
    const mintedThisEpoch = Math.min(capacityPerEpoch, remainingLots() / (1 + alpha));
    if (epoch === 0) firstEpochLots = mintedThisEpoch;
    mintedLots += mintedThisEpoch;
    activityDecayedLots += alpha * mintedThisEpoch;
    token.epochMints[epoch] = Math.round(mintedThisEpoch);
    timeDecayedLots += Math.min(DECAY_LOTS_PER_EPOCH, remainingLots());
    epoch++;
  }
  const hours = epoch / EPOCHS_PER_HOUR;
  const fmt = (lots) => Math.round(lots * LOT).toLocaleString('en-US');
  return {
    machines,
    hours: hours.toFixed(1),
    days: (hours / 24).toFixed(1),
    minted: fmt(mintedLots),
    mintedPct: ((mintedLots / MAX_LOTS) * 100).toFixed(1),
    timeDecayed: fmt(timeDecayedLots),
    activityDecayed: fmt(activityDecayedLots),
    epochBurned: fmt(epochBurnedLots),
    firstEpochLots: Math.round(firstEpochLots).toLocaleString('en-US'),
    ppmMaxSeen,
    alphaMax: alphaMaxMilli / 1000,
    burnBpsMax,
  };
}

console.log(
  `QDECAY simulation: max ${DEFAULT_TOKEN.max}, lot ${LOT}, time decay ${DEFAULT_TOKEN.decayPerHour}/h ` +
    `(210 lots/h), epoch ${DEFAULT_TOKEN.epochBlocks} blocks, target ${DEFAULT_TOKEN.targetLotsPerEpoch} lots/epoch ` +
    `(200/h) over rolling ${DEFAULT_TOKEN.windowEpochs}-epoch window, ppm ${DEFAULT_TOKEN.ppm}->` +
    `${DEFAULT_TOKEN.ppm + DEFAULT_TOKEN.ppmCurve} curve, bounds ${DEFAULT_TOKEN.ppmMin}-${DEFAULT_TOKEN.ppmMax}, ` +
    `subs ${DEFAULT_TOKEN.subs}, alpha=clamp(0.4*log2(R/${DEFAULT_TOKEN.fomoRate})^2,0,${DEFAULT_TOKEN.fomoAlphaCapMilli / 1000}), ` +
    `epoch burn above ${DEFAULT_TOKEN.fomoBurnRate} lots/h: ${DEFAULT_TOKEN.fomoBurnBaseBps}bps + ` +
    `${DEFAULT_TOKEN.fomoBurnSlopeBps}bps/doubling, cap ${DEFAULT_TOKEN.fomoBurnCapBps}bps of remaining/epoch`
);
for (const machines of [1, 2, 6, 100, 300, 500]) {
  const r = simulate(machines);
  console.log(
    `${r.machines} RTX4070-class machine(s) -> ${r.hours}h (${r.days}d), minted ${r.minted} (${r.mintedPct}%), ` +
      `timeDecayed ${r.timeDecayed}, activityDecayed ${r.activityDecayed}, epochBurned ${r.epochBurned}, ` +
      `first-epoch burst ${r.firstEpochLots} lots, max ppm ${r.ppmMaxSeen}, max alpha ${r.alphaMax}, max epoch burn ${r.burnBpsMax}bps`
  );
}
console.log(
  'Normal regime (rolling rate <= 200 lots/hour): alpha = 0 and epoch burn = 0, ' +
    'only the 21,000,000/hour time decay applies. At exactly the 200 lots/hour ' +
    'target pace vs 210 lots/hour decay: quota exhausts in ~512h (21.3d), ' +
    'minting ~48.8% (~10.24B) and time-decaying ~51.2%.'
);
