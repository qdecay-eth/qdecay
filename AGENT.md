# Mining QDCY with an agent / bot / rented GPU

Repo: https://github.com/zsf196921-cmyk/qdecay
Site: https://qdecay.com · API: https://qdecay.com/api/overview

## Quick start (CPU)
```bash
git clone https://github.com/zsf196921-cmyk/qdecay && cd qdecay
export QDECAY_RPC_URL=https://ethereum-rpc.publicnode.com
export QDECAY_PRIVATE_KEY=0x...   # dedicated hot wallet, small ETH for gas
export QDECAY_CHAIN_ID=1
node src/cli.js mine --broadcast
```

## Rented GPU (CUDA)
```bash
git clone https://github.com/zsf196921-cmyk/qdecay && cd qdecay/gpu/cuda
cmake -B build && cmake --build build -j
./build/qdecay_gpu_miner --selftest
cd ../..
export QDECAY_RPC_URL=https://ethereum-rpc.publicnode.com
export QDECAY_PRIVATE_KEY=0x...
export QDECAY_CHAIN_ID=1
node src/cli.js mine --gpu --broadcast
```

The miner loops automatically: solve 128 sub-proofs, send one mint
inscription (0-value self-transfer), repeat. Proof is bound to your
address, anchor block and tx nonce. Minting opens 1 hour after
genesis; decay starts 2 hours after genesis. 0% reserve, 100% mined.
