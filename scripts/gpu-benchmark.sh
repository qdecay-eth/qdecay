#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

command -v nvidia-smi >/dev/null || { echo "nvidia-smi not found"; exit 1; }
command -v nvcc >/dev/null || { echo "nvcc not found; install CUDA toolkit"; exit 1; }
command -v cmake >/dev/null || { echo "cmake not found"; exit 1; }

nvidia-smi
nvcc --version
cmake -S gpu/cuda -B gpu/cuda/build -DCMAKE_BUILD_TYPE=Release
cmake --build gpu/cuda/build -j

BIN=gpu/cuda/build/qdecay-gpu-miner
"$BIN" --selftest
for batch in 128 256 512; do
  echo "=== batch $batch ==="
  "$BIN" --benchmark --evals 200000 --batch "$batch"
done
