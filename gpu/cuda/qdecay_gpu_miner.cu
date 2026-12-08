// QDECAY native CUDA miner for rented NVIDIA GPUs.
//
// Same mining flow as the browser/CLI miners, adapted to QDECAY
// consensus: search qnonces until every sub-proof index locks a peak
// >= threshold ppm (128 sub-proofs, 135k-165k ppm dynamic difficulty),
// qnonce = candidate*subs + subIndex so qnonces are distinct by
// construction. The caller (Node CLI) then sends one anchor-bound
// inscription transaction; indexers verify. This binary holds no keys
// and never broadcasts — it only searches and prints the proof.
//
// Parallel layout: one thread block cooperatively evaluates ONE
// candidate. The 128 KiB state vector (16384 complex Int32) lives in a
// bounded global-memory scratch batch (default 256 candidates = 32 MiB,
// sized to stay resident in L2 on RTX 4070-class parts) instead of
// per-thread local memory. Gate layers stride amplitude pairs across
// the block with __syncthreads() between layers; coefficients are
// derived by thread 0 into shared memory. Peak comparison uses an exact
// integer threshold (thresholdPeakInt), and every reported proof is
// re-verified on the host with the reference evaluator before output.
//
// Exactness: the evaluator is qdecay_quantum.h, shared verbatim with
// the g++ host-reference binary and mirroring src/quantum.js bit-for-bit
// (fixed-point Int32, integer CORDIC, truncating gate updates).
//
// Modes: --search (default), --selftest, --benchmark. See README.md.

#include <chrono>
#include <cstdio>
#include <cstring>
#include <vector>

#include <cuda_runtime.h>

#include "qdecay_miner_common.h"

using namespace qdecay;

#define CUDA_CHECK(expr)                                                     \
  do {                                                                       \
    cudaError_t err_ = (expr);                                               \
    if (err_ != cudaSuccess) {                                               \
      fprintf(stderr, "CUDA error %s at %s:%d: %s\n", #expr, __FILE__,       \
              __LINE__, cudaGetErrorString(err_));                           \
      return 1;                                                              \
    }                                                                        \
  } while (0)

static double nowSec() {
  using namespace std::chrono;
  return duration_cast<duration<double>>(steady_clock::now().time_since_epoch())
      .count();
}

// One block = one candidate. scratch holds batch * 2 * DIM int32.
__global__ void evaluateBatchKernel(const char* prefix, int prefixLen,
                                    uint64_t startCandidate, int subs,
                                    int subIndex, int32_t* scratch,
                                    uint64_t* peakInts) {
  const int tid = (int)threadIdx.x;
  const int nthreads = (int)blockDim.x;
  const uint64_t candidate = startCandidate + (uint64_t)blockIdx.x;
  const uint64_t qnonce = candidate * (uint64_t)subs + (uint64_t)subIndex;

  __shared__ Coeffs cf;
  if (tid == 0) computeCoeffs(prefix, prefixLen, qnonce, &cf);
  __syncthreads();

  int32_t* re = scratch + (size_t)blockIdx.x * 2 * DIM;
  int32_t* im = re + DIM;
  simulate(re, im, cf, tid, nthreads);

  __shared__ uint64_t reduce[1024];
  reduce[tid] = peakIntLocal(re, im, tid, nthreads);
  __syncthreads();
  for (int stride = nthreads / 2; stride > 0; stride >>= 1) {
    if (tid < stride && reduce[tid + stride] > reduce[tid])
      reduce[tid] = reduce[tid + stride];
    __syncthreads();
  }
  if (tid == 0) peakInts[blockIdx.x] = reduce[0];
}

struct GpuContext {
  int32_t* scratch = nullptr;
  uint64_t* peakInts = nullptr;
  char* prefix = nullptr;
  int batch = 0;
  int blockThreads = 0;

  int init(const SearchParams& p) {
    CUDA_CHECK(cudaSetDevice(p.device));
    cudaDeviceProp prop;
    CUDA_CHECK(cudaGetDeviceProperties(&prop, p.device));
    if (!p.quiet)
      fprintf(stderr, "device %d: %s (sm_%d%d, %.1f GiB)\n", p.device,
              prop.name, prop.major, prop.minor,
              prop.totalGlobalMem / 1073741824.0);
    batch = p.batch;
    blockThreads = p.blockThreads;
    CUDA_CHECK(cudaMalloc(&scratch, (size_t)batch * 2 * DIM * sizeof(int32_t)));
    CUDA_CHECK(cudaMalloc(&peakInts, (size_t)batch * sizeof(uint64_t)));
    CUDA_CHECK(cudaMalloc(&prefix, MAX_PREFIX_LEN));
    return 0;
  }

  // Evaluate `count` (<= batch) candidates for one sub-proof index.
  // Fills hostPeaks[0..count). Returns 0 on success.
  int evaluate(const std::string& prefixStr, uint64_t startCandidate,
               int subs, int subIndex, int count,
               std::vector<uint64_t>* hostPeaks) {
    CUDA_CHECK(cudaMemcpy(prefix, prefixStr.data(), prefixStr.size(),
                          cudaMemcpyHostToDevice));
    evaluateBatchKernel<<<count, blockThreads>>>(
        prefix, (int)prefixStr.size(), startCandidate, subs, subIndex,
        scratch, peakInts);
    CUDA_CHECK(cudaGetLastError());
    hostPeaks->resize(count);
    CUDA_CHECK(cudaMemcpy(hostPeaks->data(), peakInts,
                          (size_t)count * sizeof(uint64_t),
                          cudaMemcpyDeviceToHost));
    return 0;
  }

  ~GpuContext() {
    if (scratch) cudaFree(scratch);
    if (peakInts) cudaFree(peakInts);
    if (prefix) cudaFree(prefix);
  }
};

// Search all sub-proof indices sequentially; each batch races `batch`
// candidates for the current index. Returns 0 and fills qnonces/tries.
static int gpuSearch(GpuContext& gpu, const SearchParams& p,
                     std::vector<uint64_t>* qnonces, uint64_t* triesOut,
                     uint32_t* bestPpmOut) {
  const uint64_t threshold = thresholdPeakInt(p.ppm);
  uint64_t tries = 0;
  uint64_t bestPeakInt = 0;
  const double t0 = nowSec();
  double lastReport = t0;
  qnonces->clear();
  std::vector<uint64_t> peaks;
  for (int s = 0; s < p.subs; s++) {
    const std::string prefix = buildPrefix(p, s);
    bool found = false;
    for (uint64_t candidate = p.startCandidate;; candidate += (uint64_t)p.batch) {
      if (p.maxCandidates && candidate - p.startCandidate >= p.maxCandidates)
        break;
      int count = p.batch;
      if (p.maxCandidates) {
        const uint64_t left = p.maxCandidates - (candidate - p.startCandidate);
        if (left < (uint64_t)count) count = (int)left;
      }
      if (gpu.evaluate(prefix, candidate, p.subs, s, count, &peaks)) return 1;
      tries += (uint64_t)count;
      for (int i = 0; i < count; i++) {
        if (peaks[i] > bestPeakInt) bestPeakInt = peaks[i];
        if (!found && peaks[i] >= threshold) {
          qnonces->push_back((candidate + (uint64_t)i) * (uint64_t)p.subs +
                             (uint64_t)s);
          found = true;
        }
      }
      const double now = nowSec();
      if (!p.quiet && now - lastReport >= 1.0) {
        lastReport = now;
        fprintf(stderr,
                "\rsub-proofs %d/%d tries=%llu best=%u ppm eval/s=%.0f   ",
                s, p.subs, (unsigned long long)tries,
                peakPpmFromPeakInt(bestPeakInt),
                tries / (now - t0 > 0 ? now - t0 : 1));
        fflush(stderr);
      }
      if (found) break;
    }
    if (!found) {
      fprintf(stderr, "\nno sub-proof for index %d within max-candidates\n", s);
      return 1;
    }
  }
  if (!p.quiet) fprintf(stderr, "\n");
  *triesOut = tries;
  *bestPpmOut = peakPpmFromPeakInt(bestPeakInt);
  return 0;
}

static int runSelftest(GpuContext& gpu, const SearchParams& p) {
  int failures = runHostVectors(p.quiet);
  // Device vectors: subs=1 encoding makes candidate == qnonce while the
  // prefix still carries the vector's real sub-proof index.
  std::vector<uint64_t> peaks;
  for (const Vector& v : consensusVectors()) {
    const std::string prefix = buildPrefix(v.p, v.subIndex);
    if (gpu.evaluate(prefix, v.qnonce, 1, 0, 1, &peaks)) return 1;
    const uint32_t peak = peakPpmFromPeakInt(peaks[0]);
    const bool ok = peak == v.peak;
    if (!ok) failures++;
    if (!p.quiet)
      printf("%s device vector sub=%d qnonce=%llu peak=%u expected=%u\n",
             ok ? "PASS" : "FAIL", v.subIndex,
             (unsigned long long)v.qnonce, peak, v.peak);
  }
  // Low-threshold multi-subproof search on device + host re-verification.
  SearchParams sp;
  sp.chainId = 1; sp.tick = "QDCY"; sp.amt = "100000";
  sp.miner = "0x7e5f4552091a69125d5dfcb7b8c2659029395bdf";
  sp.anchor = 100;
  sp.anchorHash = "0x" + std::string(64, '1');
  sp.txNonce = 0;
  sp.ppm = 20000;
  sp.subs = 4;
  sp.batch = p.batch;
  sp.quiet = true;
  std::vector<uint64_t> qnonces;
  uint64_t tries = 0;
  uint32_t best = 0;
  if (gpuSearch(gpu, sp, &qnonces, &tries, &best)) return 1;
  const std::vector<uint32_t> verified = hostReverify(sp, qnonces);
  const bool ok = (int)verified.size() == sp.subs;
  if (!ok) failures++;
  if (!p.quiet)
    printf("%s device low-threshold search subs=%d ppm=%u tries=%llu\n",
           ok ? "PASS" : "FAIL", sp.subs, sp.ppm, (unsigned long long)tries);
  if (!p.quiet) printf("selftest %s\n", failures ? "FAIL" : "PASS");
  return failures ? 1 : 0;
}

static int runBenchmark(GpuContext& gpu, const SearchParams& p) {
  SearchParams sp = p;
  if (sp.miner.empty()) sp.miner = "0x7e5f4552091a69125d5dfcb7b8c2659029395bdf";
  if (sp.anchorHash.empty()) sp.anchorHash = "0x" + std::string(64, '1');
  const uint64_t evals = p.benchEvals ? p.benchEvals : 100000;
  const std::string prefix = buildPrefix(sp, 0);
  std::vector<uint64_t> peaks;
  // Warm-up launch (module load / clock ramp) is not timed.
  if (gpu.evaluate(prefix, 0, sp.subs, 0, p.batch, &peaks)) return 1;
  uint64_t done = 0;
  uint64_t bestPeakInt = 0;
  const double t0 = nowSec();
  while (done < evals) {
    int count = p.batch;
    if (evals - done < (uint64_t)count) count = (int)(evals - done);
    if (gpu.evaluate(prefix, done, sp.subs, 0, count, &peaks)) return 1;
    for (int i = 0; i < count; i++)
      if (peaks[i] > bestPeakInt) bestPeakInt = peaks[i];
    done += (uint64_t)count;
  }
  const double elapsed = nowSec() - t0;
  printf("cuda benchmark evals=%llu batch=%d blockThreads=%d elapsed=%.3fs "
         "eval/s=%.1f best=%u ppm\n",
         (unsigned long long)done, p.batch, p.blockThreads, elapsed,
         elapsed > 0 ? (double)done / elapsed : 0,
         peakPpmFromPeakInt(bestPeakInt));
  return 0;
}

static int runSearch(GpuContext& gpu, const SearchParams& p) {
  if (p.miner.empty() || p.anchorHash.empty()) {
    fprintf(stderr, "--search requires --miner and --anchor-hash\n");
    return 2;
  }
  std::vector<uint64_t> qnonces;
  uint64_t tries = 0;
  uint32_t best = 0;
  const double t0 = nowSec();
  if (gpuSearch(gpu, p, &qnonces, &tries, &best)) return 1;
  // Host re-verification with the exact reference evaluator: a GPU result
  // is never reported unless the host independently confirms every peak.
  const std::vector<uint32_t> peaks = hostReverify(p, qnonces);
  if (peaks.empty()) {
    fprintf(stderr, "host re-verification failed\n");
    return 1;
  }
  const double elapsed = nowSec() - t0;
  if (p.json) {
    printProofJson("cuda", qnonces, peaks, tries, elapsed);
  } else {
    printf("qnonces=");
    for (size_t i = 0; i < qnonces.size(); i++)
      printf("%s%llu", i ? "," : "", (unsigned long long)qnonces[i]);
    printf(" tries=%llu elapsed=%.2fs eval/s=%.1f best=%u ppm\n",
           (unsigned long long)tries, elapsed,
           elapsed > 0 ? (double)tries / elapsed : 0, best);
  }
  return 0;
}

int main(int argc, char** argv) {
  SearchParams p;
  std::string mode, err;
  if (!parseArgs(argc, argv, &p, &mode, &err)) {
    fprintf(stderr, "%s\n", err.c_str());
    printUsage(argv[0]);
    return 2;
  }
  GpuContext gpu;
  if (gpu.init(p)) return 1;
  if (mode == "selftest") return runSelftest(gpu, p);
  if (mode == "benchmark") return runBenchmark(gpu, p);
  return runSearch(gpu, p);
}
