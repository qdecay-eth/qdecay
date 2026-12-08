import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mineProofGpu } from '../src/gpu-miner.js';
import { verifyQuantumMintProof } from '../src/quantum.js';

const ROOT = new URL('..', import.meta.url).pathname;

function compileHostReference() {
  const which = spawnSync('which', ['g++'], { encoding: 'utf8' });
  if (which.status !== 0) return null;
  const dir = mkdtempSync(join(tmpdir(), 'qdecay-gpu-'));
  const bin = join(dir, 'qdecay-host-test');
  const build = spawnSync('g++', [
    '-O2', '-std=c++17', '-Wall', '-Wextra', '-o', bin,
    join(ROOT, 'gpu/cuda/host_reference.cpp'),
  ], { encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  return bin;
}

test('GPU shared core matches JS consensus vectors (host reference)', () => {
  const bin = compileHostReference();
  if (!bin) return; // no g++ on this machine; source checks below still run
  const run = spawnSync(bin, ['--selftest'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /peak=16159 expected=16159/);
  assert.match(run.stdout, /selftest PASS/);
});

test('native miner JSON handoff verifies through src/gpu-miner.js', async () => {
  const bin = compileHostReference();
  if (!bin) return;
  const ctx = {
    chainId: 1, tick: 'QDCY', amt: '100000',
    miner: '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf',
    anchor: 100, anchorHash: '0x' + '11'.repeat(32), txNonce: 0,
  };
  const result = await mineProofGpu({ ctx, ppm: 20000, subs: 4, bin });
  assert.equal(result.qnonces.length, 4);
  assert.equal(new Set(result.qnonces).size, 4);
  assert.equal(verifyQuantumMintProof(ctx, result.qnonces, 20000, 4).valid, true);
  assert.ok(result.peaks.every((p) => p >= 20000));
});

test('GPU miner sources preserve consensus structure', () => {
  const core = readFileSync(join(ROOT, 'gpu/cuda/qdecay_quantum.h'), 'utf8');
  assert.match(core, /DIM = 1 << QUBITS/);
  assert.match(core, /macTrunc/);
  assert.match(core, /thresholdPeakInt/);
  const cuda = readFileSync(join(ROOT, 'gpu/cuda/qdecay_gpu_miner.cu'), 'utf8');
  assert.match(cuda, /evaluateBatchKernel/);
  assert.match(cuda, /hostReverify/);
  assert.ok(existsSync(join(ROOT, 'gpu/cuda/CMakeLists.txt')));

  const webgpu = readFileSync(join(ROOT, 'public/gpu-miner.js'), 'utf8');
  assert.match(webgpu, /fn mulProd/); // exact 64-bit product emulation
  assert.match(webgpu, /storageBarrier/);
  assert.match(webgpu, /CPU re-verification/);
  const app = readFileSync(join(ROOT, 'public/app.js'), 'utf8');
  assert.match(app, /mineEngine/);
  assert.match(app, /falling back to CPU/);
});
