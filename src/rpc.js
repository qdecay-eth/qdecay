// Minimal JSON-RPC client over fetch (Node 24 global fetch, zero deps).
//
// QD-12 production hardening: multiple endpoints with failover and health
// tracking. `createRpcClient` accepts a single URL, a comma-separated list
// of URLs (e.g. QDECAY_RPC_URL=https://a.example,https://b.example), or an
// array of URLs. On any failure (network, HTTP status, JSON-RPC error) the
// next endpoint is tried. A single endpoint keeps the historical behaviour
// of up to 3 attempts with backoff; with N > 1 endpoints each endpoint is
// tried once per call, in order, so a dead primary fails over immediately
// instead of burning retries first. Callers that poll (the scanner) retry
// on their next tick.
//
// Health is exposed as rpc.health(). Endpoint URLs can carry API keys, so
// health output contains only the host, never the full URL or query string.

export function parseRpcEndpoints(endpoint) {
  const list = Array.isArray(endpoint)
    ? endpoint
    : String(endpoint ?? '').split(',');
  const endpoints = list.map((entry) => String(entry).trim()).filter(Boolean);
  if (endpoints.length === 0) {
    throw new Error('RPC endpoint must be an http(s) URL');
  }
  for (const entry of endpoints) {
    if (!/^https?:\/\//i.test(entry)) {
      throw new Error('RPC endpoint must be an http(s) URL');
    }
    // Validate parseability without echoing the (possibly secret) URL.
    try {
      new URL(entry);
    } catch {
      throw new Error('RPC endpoint must be a valid http(s) URL');
    }
  }
  return endpoints;
}

export function createRpcClient(endpoint, { timeoutMs = 15000, retryDelayMs = 300, fetchImpl } = {}) {
  const endpoints = parseRpcEndpoints(endpoint);
  const doFetch = fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== 'function') throw new Error('no fetch implementation available');
  let id = 0;
  const health = endpoints.map((entry, index) => ({
    index,
    host: new URL(entry).host,
    successes: 0,
    failures: 0,
    consecutiveFailures: 0,
    lastError: null,
    lastSuccessAt: null,
    lastFailureAt: null,
  }));

  async function rpc(method, params = []) {
    const attempts = endpoints.length > 1 ? endpoints.length : 3;
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const index = attempt % endpoints.length;
      const entry = endpoints[index];
      const record = health[index];
      try {
        const res = await doFetch(entry, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
        const json = await res.json();
        if (json.error) throw new Error(`RPC ${method}: ${json.error.message ?? 'error'}`);
        record.successes++;
        record.consecutiveFailures = 0;
        record.lastSuccessAt = new Date().toISOString();
        return json.result;
      } catch (err) {
        lastError = err;
        record.failures++;
        record.consecutiveFailures++;
        // Keep only the message; never store the endpoint URL (may carry a key).
        record.lastError = String(err?.message ?? err).slice(0, 300);
        record.lastFailureAt = new Date().toISOString();
        if (attempt < attempts - 1 && retryDelayMs > 0) {
          await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
        }
      }
    }
    throw lastError;
  }

  rpc.health = () => ({
    endpoints: health.map((record) => ({ ...record })),
    healthyEndpoints: health.filter((record) => record.consecutiveFailures === 0).length,
    totalEndpoints: health.length,
  });
  rpc.endpointCount = endpoints.length;
  return rpc;
}

export const hexToBigInt = (hex) => BigInt(hex ?? '0x0');
export const toHex = (value) => '0x' + BigInt(value).toString(16);

/**
 * QD-12 chain-id gate: refuse to scan / attest against an RPC endpoint that
 * reports a different chain than the one configured. Returns the actual
 * chain id on success, throws on mismatch or a malformed response.
 */
export async function assertRpcChainId(rpc, expectedChainId) {
  if (typeof rpc !== 'function') throw new Error('rpc function required');
  const expected = Number(expectedChainId);
  if (!Number.isSafeInteger(expected) || expected <= 0) {
    throw new Error(`invalid expected chainId: ${expectedChainId}`);
  }
  const raw = await rpc('eth_chainId', []);
  let actual;
  try {
    actual = Number(hexToBigInt(raw));
  } catch {
    throw new Error(`RPC eth_chainId returned malformed value: ${raw}`);
  }
  if (actual !== expected) {
    throw new Error(`RPC chainId mismatch: configured ${expected}, RPC reports ${actual}`);
  }
  return actual;
}
