# QDECAY GPU miner (CUDA + host reference)

Native proof search for QDECAY's 14-qubit interference proof: 32
sub-proofs per lot, 120,000 ppm starting difficulty rising toward
135,000 ppm with minted progress (dynamic bounds 120,000–170,000 ppm),
25,000 / 50,000 mint amounts. Same mining flow as the browser/CLI miners —
search qnonces until every sub-proof index locks a peak at or above
the threshold (`qnonce = candidate*subs + subIndex`, distinct by
construction), then the Node CLI sends one anchor-bound inscription
transaction and indexers verify. QDECAY's distinguishing decay /
FOMO / dynamic-difficulty rules are indexer-side and unchanged.

This binary holds **no keys** and never broadcasts. It only searches
and prints the proof (JSON with `--json`). Every reported proof is
re-verified on the host with the exact reference evaluator, and the
Node CLI re-verifies again in JS before sending anything.

## Exactness

`qdecay_quantum.h` is the single shared core: it compiles for CUDA
device, CUDA host, and plain g++, and mirrors `src/quantum.js`
bit-for-bit — fixed-point Int32 amplitudes (scale 2^24), SHA-256 seed
over the canonical preimage, sfc32 PRNG, integer CORDIC coefficients,
truncating gate updates with the fused RyRz terms kept separate,
exact integer peak ppm. `--selftest` checks the JS consensus vectors
(including QD-05 peaks 16159/11787/5861/13853/12471) on host and
device, then runs a low-threshold multi-subproof search.

Parallel layout: one thread block cooperatively evaluates one
candidate. The 128 KiB state vector lives in a bounded global-memory
scratch batch (default `--batch 256` candidates = 32 MiB, sized to
stay L2-resident on RTX 4070-class parts) rather than per-thread
local memory. Tune `--batch` / `--block-threads` per card and measure
with `--benchmark`; larger batches spill out of L2 and can be slower.

## Build on a rented NVIDIA GPU

Requirements: NVIDIA driver, CUDA toolkit (nvcc), CMake ≥ 3.18, g++.

```bash
cmake -S gpu/cuda -B gpu/cuda/build -DCMAKE_BUILD_TYPE=Release
cmake --build gpu/cuda/build -j
```

Without a CUDA toolkit only the host-reference binary
(`qdecay-host-test`) is built — that is expected on CPU-only machines
and is how consensus vectors are tested in CI (`npm test`).

## Run

Always selftest and benchmark first on a new machine:

```bash
gpu/cuda/build/qdecay-gpu-miner --selftest
gpu/cuda/build/qdecay-gpu-miner --benchmark --evals 200000
gpu/cuda/build/qdecay-gpu-miner --benchmark --evals 200000 --batch 128
gpu/cuda/build/qdecay-gpu-miner --benchmark --evals 200000 --batch 512
```

Mine through the Node CLI (recommended; it handles anchor/difficulty/
nonce refresh and dry-run safety). Requires Node.js >= 24 and the
environment from `AGENT.md` (`QDECAY_CHAIN_ID=1`, `QDECAY_RPC_URL`,
`QDECAY_SERVER_URL=https://qdecay.com`, dedicated hot-wallet
`QDECAY_PRIVATE_KEY` kept only in your local env). `--count` defaults
to 1 lot; pass a large number to keep mining:

```bash
node src/cli.js mine --gpu --count 1                              # dry-run
node src/cli.js mine --gpu --count 100000 --max-gwei 30 --broadcast
npm run mine -- --offline --gpu --ppm 20000 --subs 4   # offline check
```

Or standalone (JSON handoff; you are responsible for anchor freshness):

```bash
gpu/cuda/build/qdecay-gpu-miner --search --json \
  --chain-id 1 --tick QDCY --amt 50000 \
  --miner 0xYourAddress --anchor <block> --anchor-hash 0x<hash> \
  --tx-nonce <pending nonce> --ppm 120000 --subs 32
```

Options: `--batch N` candidates per launch, `--block-threads N`
(32–1024, power of two), `--device N`, `--start-candidate N`,
`--max-candidates N` per sub-proof.

## Security

- Use a **dedicated hot wallet** for mining with only gas money on it.
  Never paste a main wallet key into a rented GPU machine, a shell
  history, or this binary (it never asks for one).
- The proof is bound to miner address + anchor + tx nonce, so a stolen
  proof cannot be re-credited to another address.
- Verify the binary you run: build from source and run `--selftest`
  before pointing it at a live anchor.

## Performance status

**Unverified on real GPU hardware in the development environment**
(no nvcc/GPU there; host-reference vectors and search are verified).
Benchmark on the actual card (`--benchmark`) before relying on any
throughput estimate; live difficulty comes from the indexer API
(`GET https://qdecay.com/api/tokens/QDCY`).
