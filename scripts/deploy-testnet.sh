#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
umask 077

fail() { printf 'Error: %s\n' "$1" >&2; exit 1; }
usage() {
  cat <<'HELP'
Usage: ./scripts/deploy-testnet.sh [--help | --dry-run | --check | --deploy]
  --dry-run  Print the offline plan (default). No CLI, wallet or writes.
  --check    Check CLI, existing STELLAR_IDENTITY alias and Testnet RPC.
  --deploy   Check, build and submit to Testnet. May consume test tokens.
Only Testnet is supported. Supply an alias only, never signing material.
Existing .agentmeter-testnet/contract-id is reused. Reconcile incomplete
attempts on Testnet before manually archiving the deployment directory.
HELP
}
(( $# <= 1 )) || fail "Expected one option. See --help."
mode=${1:---dry-run}
case "$mode" in
  -h|--help) usage; exit 0 ;;
  --dry-run|--check|--deploy) ;;
  *) fail "Unknown option. See --help." ;;
esac
cd -- "$(dirname -- "$0")/.."
rpc=https://soroban-testnet.stellar.org
passphrase='Test SDF Network ; September 2015'
[[ ${STELLAR_NETWORK:-testnet} == testnet ]] || fail "Only STELLAR_NETWORK=testnet is allowed."
[[ ${STELLAR_RPC_URL:-$rpc} == "$rpc" && ${STELLAR_NETWORK_PASSPHRASE:-$passphrase} == "$passphrase" ]] ||
  fail "Remove conflicting network overrides. Only Stellar Testnet is allowed."
unset STELLAR_NETWORK STELLAR_RPC_URL STELLAR_NETWORK_PASSPHRASE
network=(--rpc-url "$rpc" --network-passphrase "$passphrase")
state=.agentmeter-testnet
valid_id() { [[ $1 =~ ^C[A-Z2-7]{55}$ ]]; }

if [[ $mode == --dry-run ]]; then
  printf '%s\n' "Dry run only. Target Testnet ($rpc)." \
    "Plan: reuse recorded ID or check identity and network, build agent_quota_vault.wasm, deploy once, record contract-id."
  exit 0
fi
if [[ $mode == --deploy && -e $state ]]; then
  [[ -f $state/contract-id ]] || fail "Incomplete or concurrent deploy. Check Testnet before retrying."
  id=$(cat "$state/contract-id")
  valid_id "$id" || fail "Invalid saved ID. Reconcile with Testnet before retrying."
  printf 'Reusing local Testnet record (unverified): %s\n' "$id"
  exit 0
fi

command -v stellar >/dev/null || fail "stellar CLI missing from PATH."
identity=${STELLAR_IDENTITY:-}
[[ $identity =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$ ]] ||
  fail "Set STELLAR_IDENTITY to an existing short CLI alias (letters, digits, _ or -)."
stellar keys public-key "$identity" >/dev/null 2>&1 || fail "Cannot resolve CLI identity alias."
stellar network health "${network[@]}" >/dev/null 2>&1 || fail "Testnet RPC health check failed. Check connectivity and CLI version."
echo "Testnet preflight passed."
[[ $mode == --deploy ]] || exit 0

command -v cargo >/dev/null || fail "cargo missing from PATH."
stellar contract build || fail "Contract build failed. Check Rust and WASM target."
wasm=target/wasm32v1-none/release/agent_quota_vault.wasm
[[ -s $wasm ]] || fail "Missing or empty $wasm. Check build target."
# Atomic reservation survives interruptions and ambiguous CLI failures.
mkdir "$state" || fail "Cannot reserve deployment directory. Check concurrent runs and permissions."
id=$(stellar contract deploy --wasm "$wasm" --source-account "$identity" "${network[@]}") ||
  fail "Deployment outcome uncertain. Check Testnet before retrying."
valid_id "$id" || fail "Expected one contract ID on stdout. Check Testnet before retrying."
printf '%s\n' "$id" > "$state/id.tmp"
mv "$state/id.tmp" "$state/contract-id"
printf 'Testnet contract ID: %s\n' "$id"
