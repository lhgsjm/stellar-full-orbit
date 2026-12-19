#!/usr/bin/env bash
set -euo pipefail

# Safe testnet deployment helper for AgentQuotaVault.
# Requires a user-managed stellar-cli identity; this script NEVER generates,
# reads, or writes secret keys, seed phrases, or wallet files.

STELLAR_NETWORK="${STELLAR_NETWORK:-testnet}"
STELLAR_IDENTITY="${STELLAR_IDENTITY:-}"
WASM_PATH="target/wasm32v1-none/release/agent_quota_vault.wasm"

if [[ -z "${STELLAR_IDENTITY}" ]]; then
  echo "Error: STELLAR_IDENTITY is required."
  echo "Example: STELLAR_IDENTITY=my-testnet-alias ./scripts/deploy-testnet.sh"
  exit 1
fi

echo "==> Building Soroban contract..."
stellar contract build

if [[ ! -f "${WASM_PATH}" ]]; then
  WASM_PATH="target/wasm32-unknown-unknown/release/agent_quota_vault.wasm"
fi

if [[ ! -f "${WASM_PATH}" ]]; then
  echo "Error: Compiled WASM not found."
  exit 1
fi

echo "==> Deploying ${WASM_PATH} to ${STELLAR_NETWORK} using identity '${STELLAR_IDENTITY}'..."
CONTRACT_ID=$(stellar contract deploy \
  --wasm "${WASM_PATH}" \
  --source-account "${STELLAR_IDENTITY}" \
  --network "${STELLAR_NETWORK}")

echo ""
echo "Deployed AgentQuotaVault!"
echo "  Network:     ${STELLAR_NETWORK}"
echo "  Contract ID: ${CONTRACT_ID}"
echo ""
echo "Next steps:"
echo "  1. Record CONTRACT_ID in README.md and export STELLAR_CONTRACT_ID=${CONTRACT_ID}"
echo "  2. Run a testnet smoke invocation (create_policy / spend) and record the tx hash."
