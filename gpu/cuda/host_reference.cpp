// QDECAY host-reference miner/test binary (plain g++, no CUDA required).
//
// Compiles the identical shared core (qdecay_quantum.h) as the CUDA
// miner, so consensus vectors and low-threshold searches can be verified
// anywhere. This is a correctness reference, not a competitive miner:
// one core evaluates ~hundreds of candidates per second.
//
// Modes:
//   --selftest    consensus vectors + low-threshold multi-subproof search
//   --benchmark   fixed-candidate evaluation rate [--evals N]
//   --search      sequential proof search, JSON with --json

#include <chrono>
#include <cstdio>
#include <vector>

#include "qdecay_miner_common.h"

using namespace qdecay;

static double nowSec() {
  using namespace std::chrono;
  return duration_cast<duration<double>>(steady_clock::now().time_since_epoch())
      .count();
}

static int runSelftest(const SearchParams& p) {
  int failures = runHostVectors(p.quiet);
  // Low-threshold multi-subproof search through the same flow the GPU
  // miner uses: one locked sub-proof per index, distinct qnonces,
  // host re-verification before reporting.
  SearchParams sp;
  sp.chainId = 1; sp.tick = "QDCY"; sp.amt = "100000";
  sp.miner = "0x7e5f4552091a69125d5dfcb7b8c2659029395bdf";
  sp.anchor = 100;
  sp.anchorHash = "0x" + std::string(64, '1');
  sp.txNonce = 0;
  sp.ppm = 20000;
  sp.subs = 4;
  std::vector<int32_t> scratch(2 * DIM);
  std::vector<uint64_t> qnonces;
  uint64_t tries = 0;
  for (int s = 0; s < sp.subs; s++) {
    const std::string prefix = buildPrefix(sp, s);
    for (uint64_t candidate = 0;; candidate++) {
      const uint64_t qnonce = candidate * (uint64_t)sp.subs + (uint64_t)s;
      tries++;
      if (evaluatePeakPpm(prefix.data(), (int)prefix.size(), qnonce,
                          scratch.data()) >= sp.ppm) {
        qnonces.push_back(qnonce);
        break;
      }
    }
  }
  const std::vector<uint32_t> peaks = hostReverify(sp, qnonces);
  const bool ok = (int)peaks.size() == sp.subs;
  if (!ok) failures++;
  if (!p.quiet)
    printf("%s low-threshold search subs=%d ppm=%u tries=%llu\n",
           ok ? "PASS" : "FAIL", sp.subs, sp.ppm, (unsigned long long)tries);
  if (!p.quiet) printf("selftest %s\n", failures ? "FAIL" : "PASS");
  return failures ? 1 : 0;
}

static int runBenchmark(const SearchParams& p) {
  const uint64_t evals = p.benchEvals ? p.benchEvals : 200;
  SearchParams sp = p;
  if (sp.miner.empty()) sp.miner = "0x7e5f4552091a69125d5dfcb7b8c2659029395bdf";
  if (sp.anchorHash.empty()) sp.anchorHash = "0x" + std::string(64, '1');
  const std::string prefix = buildPrefix(sp, 0);
  std::vector<int32_t> scratch(2 * DIM);
  uint32_t best = 0;
  const double t0 = nowSec();
  for (uint64_t i = 0; i < evals; i++) {
    const uint32_t peak = evaluatePeakPpm(
        prefix.data(), (int)prefix.size(),
        i * (uint64_t)sp.subs, scratch.data());
    if (peak > best) best = peak;
  }
  const double elapsed = nowSec() - t0;
  printf("host-reference benchmark evals=%llu elapsed=%.3fs eval/s=%.1f best=%u ppm\n",
         (unsigned long long)evals, elapsed,
         elapsed > 0 ? (double)evals / elapsed : 0, best);
  return 0;
}

static int runSearch(const SearchParams& p) {
  if (p.miner.empty() || p.anchorHash.empty()) {
    fprintf(stderr, "--search requires --miner and --anchor-hash\n");
    return 2;
  }
  std::vector<int32_t> scratch(2 * DIM);
  std::vector<uint64_t> qnonces;
  uint64_t tries = 0;
  const double t0 = nowSec();
  for (int s = 0; s < p.subs; s++) {
    const std::string prefix = buildPrefix(p, s);
    bool found = false;
    for (uint64_t candidate = p.startCandidate;; candidate++) {
      if (p.maxCandidates && candidate - p.startCandidate >= p.maxCandidates)
        break;
      const uint64_t qnonce = candidate * (uint64_t)p.subs + (uint64_t)s;
      tries++;
      if (evaluatePeakPpm(prefix.data(), (int)prefix.size(), qnonce,
                          scratch.data()) >= p.ppm) {
        qnonces.push_back(qnonce);
        found = true;
        break;
      }
    }
    if (!found) {
      fprintf(stderr, "no sub-proof for index %d within max-candidates\n", s);
      return 1;
    }
    if (!p.quiet)
      fprintf(stderr, "\rsub-proofs %d/%d tries=%llu", s + 1, p.subs,
              (unsigned long long)tries);
  }
  if (!p.quiet) fprintf(stderr, "\n");
  const std::vector<uint32_t> peaks = hostReverify(p, qnonces);
  if (peaks.empty()) {
    fprintf(stderr, "host re-verification failed\n");
    return 1;
  }
  const double elapsed = nowSec() - t0;
  if (p.json) {
    printProofJson("host-reference", qnonces, peaks, tries, elapsed);
  } else {
    printf("qnonces=");
    for (size_t i = 0; i < qnonces.size(); i++)
      printf("%s%llu", i ? "," : "", (unsigned long long)qnonces[i]);
    printf(" tries=%llu elapsed=%.2fs eval/s=%.1f\n",
           (unsigned long long)tries, elapsed,
           elapsed > 0 ? (double)tries / elapsed : 0);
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
  if (mode == "selftest") return runSelftest(p);
  if (mode == "benchmark") return runBenchmark(p);
  return runSearch(p);
}
