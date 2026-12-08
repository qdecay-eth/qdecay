// Shared host-side plumbing for the QDECAY native miners (CUDA binary and
// g++ host-reference binary): argument parsing, canonical preimage prefix
// construction, host re-verification, and JSON proof output compatible
// with the Node CLI (src/gpu-miner.js consumes it).
//
// Mining flow mirrors the browser/CLI miners: search qnonces until every
// sub-proof index locks a peak >= threshold ppm (qnonce = candidate*subs
// + subIndex, so qnonces are distinct by construction), then the caller
// sends one anchor-bound inscription tx and indexers verify. This binary
// never holds keys and never broadcasts; it only searches.

#pragma once

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "qdecay_quantum.h"

namespace qdecay {

struct SearchParams {
  uint64_t chainId = 1;
  std::string tick = "QDCY";
  std::string amt = "100000";
  std::string miner;
  uint64_t anchor = 0;
  std::string anchorHash;
  uint64_t txNonce = 0;
  uint32_t ppm = 135000;
  int subs = 128;
  int batch = 256;              // candidates per GPU launch (blocks)
  int blockThreads = 256;       // threads cooperating per candidate
  int device = 0;
  uint64_t startCandidate = 0;
  uint64_t maxCandidates = 0;   // 0 = unbounded (per sub-proof)
  uint64_t benchEvals = 0;
  bool json = false;
  bool quiet = false;
};

inline std::string toLower(std::string s) {
  for (char& c : s) if (c >= 'A' && c <= 'Z') c = (char)(c - 'A' + 'a');
  return s;
}

// Canonical preimage prefix for one sub-proof index (see quantumPreimage
// in src/quantum.js). The qnonce decimal is appended by the core.
inline std::string buildPrefix(const SearchParams& p, int subIndex) {
  return "qdecay:q2|" + std::to_string(p.chainId) + "|" + p.tick + "|" +
         p.amt + "|" + toLower(p.miner) + "|" + std::to_string(p.anchor) +
         "|" + toLower(p.anchorHash) + "|" + std::to_string(p.txNonce) +
         "|" + std::to_string(subIndex) + "|";
}

inline bool parseArgs(int argc, char** argv, SearchParams* p,
                      std::string* mode, std::string* err) {
  *mode = "search";
  for (int i = 1; i < argc; i++) {
    std::string a = argv[i];
    auto need = [&](const char* name) -> const char* {
      if (i + 1 >= argc) { *err = std::string("missing value for ") + name; return nullptr; }
      return argv[++i];
    };
    const char* v = nullptr;
    if (a == "--selftest") *mode = "selftest";
    else if (a == "--benchmark") *mode = "benchmark";
    else if (a == "--search") *mode = "search";
    else if (a == "--json") p->json = true;
    else if (a == "--quiet") p->quiet = true;
    else if (a == "--chain-id" && (v = need("--chain-id"))) p->chainId = strtoull(v, nullptr, 10);
    else if (a == "--tick" && (v = need("--tick"))) p->tick = v;
    else if (a == "--amt" && (v = need("--amt"))) p->amt = v;
    else if (a == "--miner" && (v = need("--miner"))) p->miner = v;
    else if (a == "--anchor" && (v = need("--anchor"))) p->anchor = strtoull(v, nullptr, 10);
    else if (a == "--anchor-hash" && (v = need("--anchor-hash"))) p->anchorHash = v;
    else if (a == "--tx-nonce" && (v = need("--tx-nonce"))) p->txNonce = strtoull(v, nullptr, 10);
    else if (a == "--ppm" && (v = need("--ppm"))) p->ppm = (uint32_t)strtoul(v, nullptr, 10);
    else if (a == "--subs" && (v = need("--subs"))) p->subs = atoi(v);
    else if (a == "--batch" && (v = need("--batch"))) p->batch = atoi(v);
    else if (a == "--block-threads" && (v = need("--block-threads"))) p->blockThreads = atoi(v);
    else if (a == "--device" && (v = need("--device"))) p->device = atoi(v);
    else if (a == "--start-candidate" && (v = need("--start-candidate"))) p->startCandidate = strtoull(v, nullptr, 10);
    else if (a == "--max-candidates" && (v = need("--max-candidates"))) p->maxCandidates = strtoull(v, nullptr, 10);
    else if (a == "--evals" && (v = need("--evals"))) p->benchEvals = strtoull(v, nullptr, 10);
    else if (!err->empty()) return false;
    else { *err = "unknown argument: " + a; return false; }
    if (!err->empty()) return false;
  }
  if (p->subs < 1 || p->subs > 4096) { *err = "--subs out of range"; return false; }
  if (p->batch < 1 || p->batch > 65536) { *err = "--batch out of range"; return false; }
  if (p->blockThreads < 32 || p->blockThreads > 1024 ||
      (p->blockThreads & (p->blockThreads - 1)) != 0) {
    *err = "--block-threads must be a power of two in [32,1024]";
    return false;
  }
  return true;
}

inline void printUsage(const char* prog) {
  fprintf(stderr,
      "usage: %s [--search] --miner 0x.. --anchor N --anchor-hash 0x.. "
      "--tx-nonce N [--chain-id 1] [--tick QDCY] [--amt 100000] "
      "[--ppm 135000] [--subs 128] [--batch 256] [--block-threads 256] "
      "[--device 0] [--start-candidate N] [--max-candidates N] [--json]\n"
      "       %s --selftest\n"
      "       %s --benchmark [--evals N] [--batch N] [--device N]\n",
      prog, prog, prog);
}

// Re-verify every found sub-proof on the host with the exact reference
// evaluator before anything is reported. Returns peaks, or empty on
// mismatch. Distinctness is guaranteed by the qnonce encoding and is
// checked anyway.
inline std::vector<uint32_t> hostReverify(const SearchParams& p,
                                          const std::vector<uint64_t>& qnonces) {
  std::vector<uint32_t> peaks;
  if ((int)qnonces.size() != p.subs) return peaks;
  std::vector<int32_t> scratch(2 * DIM);
  for (int s = 0; s < p.subs; s++) {
    if (qnonces[s] % (uint64_t)p.subs != (uint64_t)s) return {};
    for (int t = 0; t < s; t++) if (qnonces[t] == qnonces[s]) return {};
    const std::string prefix = buildPrefix(p, s);
    const uint32_t peak = evaluatePeakPpm(prefix.data(), (int)prefix.size(),
                                          qnonces[s], scratch.data());
    if (peak < p.ppm) return {};
    peaks.push_back(peak);
  }
  return peaks;
}

inline void printProofJson(const char* backend,
                           const std::vector<uint64_t>& qnonces,
                           const std::vector<uint32_t>& peaks, uint64_t tries,
                           double elapsedSec) {
  printf("{\"backend\":\"%s\",\"qnonces\":[", backend);
  for (size_t i = 0; i < qnonces.size(); i++)
    printf("%s%llu", i ? "," : "", (unsigned long long)qnonces[i]);
  printf("],\"peaks\":[");
  for (size_t i = 0; i < peaks.size(); i++)
    printf("%s%u", i ? "," : "", peaks[i]);
  const double rate = elapsedSec > 0 ? (double)tries / elapsedSec : 0;
  printf("],\"tries\":%llu,\"elapsedSec\":%.3f,\"evalPerSec\":%.1f}\n",
         (unsigned long long)tries, elapsedSec, rate);
  fflush(stdout);
}

// Consensus vectors shared by --selftest in both binaries. Peaks produced
// by src/quantum.js (QD-05 vector set plus extra contexts).
struct Vector {
  SearchParams p;
  int subIndex;
  uint64_t qnonce;
  uint32_t peak;
};

inline std::vector<Vector> consensusVectors() {
  std::vector<Vector> out;
  SearchParams base;
  base.chainId = 1; base.tick = "QDCY"; base.amt = "100000";
  base.miner = "0x7e5f4552091a69125d5dfcb7b8c2659029395bdf";
  base.anchor = 100;
  base.anchorHash = "0x" + std::string(64, '1');
  base.txNonce = 0;
  const uint32_t peaks[5] = {16159, 11787, 5861, 13853, 12471};
  for (int q = 0; q < 5; q++) out.push_back({base, 0, (uint64_t)q, peaks[q]});

  SearchParams a = base;
  a.amt = "50000";
  a.miner = "0x0000000000000000000000000000000000000001";
  a.anchor = 26579928;
  a.anchorHash = "0x";
  for (int i = 0; i < 32; i++) a.anchorHash += "ab";
  a.txNonce = 7;
  out.push_back({a, 127, 123456, 6426});

  SearchParams b = base;
  b.chainId = 11155111; b.tick = "TEST"; b.amt = "1000";
  out.push_back({b, 3, 42, 11812});

  SearchParams c = base;
  c.miner = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
  c.anchor = 999999;
  c.anchorHash = "0x" + std::string(64, 'f');
  c.txNonce = 255;
  out.push_back({c, 64, 987654321, 8221});
  return out;
}

// Host-side vector check; returns number of failures.
inline int runHostVectors(bool quiet) {
  std::vector<int32_t> scratch(2 * DIM);
  int failures = 0;
  for (const Vector& v : consensusVectors()) {
    const std::string prefix = buildPrefix(v.p, v.subIndex);
    const uint32_t peak = evaluatePeakPpm(prefix.data(), (int)prefix.size(),
                                          v.qnonce, scratch.data());
    const bool ok = peak == v.peak;
    if (!ok) failures++;
    if (!quiet)
      printf("%s vector sub=%d qnonce=%llu peak=%u expected=%u\n",
             ok ? "PASS" : "FAIL", v.subIndex,
             (unsigned long long)v.qnonce, peak, v.peak);
  }
  return failures;
}

}  // namespace qdecay
