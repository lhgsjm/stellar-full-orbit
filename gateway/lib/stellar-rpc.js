/**
 * Read-only Stellar Testnet Soroban RPC helper.
 * Never reads, accepts, or stores secret keys or signing material.
 */

const DEFAULT_RPC_URL = "https://soroban-testnet.stellar.org";

export async function getTestnetStatus({
  rpcUrl = process.env.STELLAR_RPC_URL || DEFAULT_RPC_URL,
  contractId = process.env.STELLAR_CONTRACT_ID || "",
  timeoutMs = 5000,
} = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getLatestLedger",
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        connected: false,
        rpcUrl,
        contractId: contractId || null,
        error: `HTTP ${res.status}`,
      };
    }

    const json = await res.json();
    const result = json.result || {};
    if (json.error || !Number.isInteger(result.sequence) || result.sequence <= 0) {
      throw new Error("RPC returned no valid ledger");
    }
    return {
      connected: true,
      rpcUrl,
      contractId: contractId || null,
      latestLedger: result.sequence ?? null,
      protocolVersion: result.protocolVersion ?? null,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      connected: false,
      rpcUrl,
      contractId: contractId || null,
      error: err.name === "AbortError" ? "timeout" : err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}
