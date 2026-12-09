# Mining QDCY with a bot / agent / rented GPU

QDECAY (QDCY) is an inscription mining token on Ethereum mainnet: no
ERC-20 contract, balances are tracked by the indexer at
https://qdecay.com. Each mint is one 0-value self-transfer carrying a
`data:,` JSON inscription; the proof is bound to your address, an
anchor block, and your transaction nonce.

- Repo: https://github.com/zsf196921-cmyk/qdecay
- Site / indexer API: https://qdecay.com
- Parameters: max supply 21,000,000,000 QDCY; per mint 50,000 (full
  lot) or 25,000 (half lot); 32 sub-proofs per mint; difficulty starts
  at 120,000 ppm and rises toward 135,000 ppm with minted progress,
  plus dynamic adjustment (bounds 120,000-170,000 ppm). At the start a
  browser multi-worker / multi-thread CPU miner needs roughly
  1-4 minutes per lot; expect it to slow as difficulty adjusts.
- Minting opens 1 hour after the genesis deploy inscription; unminted
  quota decays 21,000,000/hour starting 2 hours after deploy. 0%
  reserve, no premine: 100% mined.

## Requirements

- Node.js >= 24 (`node --version`). No install step: zero dependencies.
- An Ethereum mainnet RPC URL (your own provider, or a public one).
- A **dedicated hot wallet** funded with only a small amount of ETH
  for gas. Never use a main/cold wallet key, never share the key, and
  keep it only in your local environment / `.env` file (never commit
  it).

## Setup

```bash
git clone https://github.com/zsf196921-cmyk/qdecay && cd qdecay
node --version   # must be >= 24

export QDECAY_CHAIN_ID=1
export QDECAY_RPC_URL=https://ethereum-rpc.publicnode.com
export QDECAY_SERVER_URL=https://qdecay.com
export QDECAY_PRIVATE_KEY=0x...   # dedicated hot wallet, small gas ETH only
```

Notes:

- `QDECAY_SERVER_URL` is the indexer API the miner reads live
  difficulty/quota from. On mainnet (`QDECAY_CHAIN_ID=1`) it defaults
  to `https://qdecay.com` when unset; setting it explicitly is fine.
- Instead of `export`, you can put the same variables in a `.env` file
  in the repo root (see `.env.example`). Keep `.env` out of git.
- Need a fresh hot wallet? `node src/cli.js wallet:new` prints one;
  fund it with a little ETH, then put its key in your local env only.

## Check the indexer before mining

```bash
curl -s https://qdecay.com/api/config
curl -s https://qdecay.com/api/tokens/QDCY
```

`/api/config` should show `"chainId":1` and `"genesisDeployed":true`
once genesis is live. In `/api/tokens/QDCY` check `token.lim`
(50000), `token.subs` (32), `token.ppm` (current required
difficulty), `token.remaining`, `token.maxMintAmount`, and
`token.mintOpensAt` (unix seconds when minting opens).

You may start the miner before genesis or before minting opens: on
mainnet it polls the indexer about every 30 seconds, prints why it is
waiting, does not search or broadcast, and starts by itself once
minting is open. It exits normally when the mintable quota is
exhausted.

## Mine (CPU)

Dry-run first - finds a real proof, sends nothing:

```bash
node src/cli.js mine --count 1
```

Then broadcast. `--count` defaults to **1 lot only**; pass a large
number to keep mining lot after lot:

```bash
node src/cli.js mine --count 100000 --max-gwei 30 --broadcast
```

- `--threads N` - CPU worker threads (default: based on your cores).
- `--amt 25000` - mine half lots instead of full 50,000 lots
  (default: full lot, dropping to half/final partial near exhaustion
  per the indexer's `maxMintAmount`).
- `--max-gwei G` - refuse to broadcast if the base fee exceeds `G`
  gwei (default 30; also settable via `QDECAY_MAX_GWEI`).
- Without `--broadcast` every run is a dry-run.

Quick offline sanity check (no RPC, no key, no funds):

```bash
node src/cli.js mine --offline --ppm 65000 --subs 4 --threads 1
```

## Mine (GPU, CUDA)

Requires an NVIDIA GPU, CUDA toolkit (nvcc), CMake >= 3.18, g++.

```bash
git clone https://github.com/zsf196921-cmyk/qdecay && cd qdecay
cmake -S gpu/cuda -B gpu/cuda/build -DCMAKE_BUILD_TYPE=Release
cmake --build gpu/cuda/build -j
gpu/cuda/build/qdecay-gpu-miner --selftest
gpu/cuda/build/qdecay-gpu-miner --benchmark --evals 200000

export QDECAY_CHAIN_ID=1
export QDECAY_RPC_URL=https://ethereum-rpc.publicnode.com
export QDECAY_SERVER_URL=https://qdecay.com
export QDECAY_PRIVATE_KEY=0x...   # dedicated hot wallet, small gas ETH only

node src/cli.js mine --gpu --count 1                              # dry-run
node src/cli.js mine --gpu --count 100000 --max-gwei 30 --broadcast
```

The CLI finds `gpu/cuda/build/qdecay-gpu-miner` automatically (override
with `--gpu-bin PATH`; `--gpu-batch N` / `--gpu-device N` tune the
search). The GPU binary holds no keys and never broadcasts; the Node
CLI re-verifies every proof before sending.

## Balances and stopping

```bash
node src/cli.js balance 0xYourAddress        # ETH + QDCY balances
curl -s https://qdecay.com/api/address/0xYourAddress
node src/cli.js holders                      # holder leaderboard
```

Stop mining with Ctrl+C. The miner also stops on its own when
`--count` lots are done or the mintable quota is exhausted. A mint
counts once the indexer has scanned it (it indexes with a
confirmation lag), so balances can lag the chain by a few blocks.
