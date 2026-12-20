#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
tmp=$(mktemp -d "$PWD/.deploy-tests.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp/bin" "$tmp/scripts"
cp scripts/deploy-testnet.sh "$tmp/scripts/"
cd "$tmp"
export STELLAR_IDENTITY=demo
unset STELLAR_NETWORK STELLAR_NETWORK_PASSPHRASE STELLAR_RPC_URL
printf -v id 'C%055d' 0
export ID=${id//0/A}
cat >bin/stellar <<'MOCK'
#!/usr/bin/env bash
set -eu
echo "$1 $2" >> calls
case "$1 $2" in
  'keys public-key') [[ $3 == demo && ${FAIL:-} != identity ]]; exit ;;
  'network health'|'contract deploy')
    [[ "$*" == *"--rpc-url https://soroban-testnet.stellar.org --network-passphrase Test SDF Network ; September 2015" ]] || exit 2
    if [[ $1 == network ]]; then [[ ${FAIL:-} != rpc ]]; exit; fi
    [[ $5 == --source-account && $6 == demo && -s $4 ]] || exit 2
    case ${FAIL:-} in
      deploy) exit 1 ;;
      noisy) printf 'log\n%s\n' "$ID" ;;
      malformed) echo C123 ;;
      *) echo "$ID" ;;
    esac ;;
  'contract build')
    [[ ${FAIL:-} != build ]] || exit 1
    if [[ ${FAIL:-} != wasm ]]; then
      mkdir -p target/wasm32v1-none/release
      echo mock >target/wasm32v1-none/release/agent_quota_vault.wasm
    fi ;;
  *) exit 2 ;;
esac
MOCK
chmod +x bin/stellar
ln -s /bin/true bin/cargo
export PATH="$PWD/bin:$PATH"
run() { ./scripts/deploy-testnet.sh "$@"; }
reject() {
  local expected=$1
  shift
  if run "$@" >output 2>&1 || ! grep -q "$expected" output; then
    echo "Expected failure containing $expected" >&2
    exit 1
  fi
}
run --help >/dev/null
run | grep -q 'Dry run'
run --dry-run >/dev/null
reject 'Unknown option' --typo
reject 'one option' --deploy --check
STELLAR_NETWORK=other reject 'Only STELLAR' --deploy
STELLAR_RPC_URL=https://invalid.example reject 'conflicting' --check
STELLAR_IDENTITY='' reject 'alias' --deploy
STELLAR_IDENTITY='bad alias' reject 'alias' --deploy
[[ ! -e calls ]]
FAIL=identity reject 'resolve' --check
FAIL=rpc reject 'RPC health' --deploy
run --check
! grep -q contract calls || exit 1
FAIL=build reject 'build failed' --deploy
FAIL=wasm reject 'Missing or empty' --deploy
FAIL=deploy reject 'uncertain' --deploy
reject 'Incomplete' --deploy
mv .agentmeter-testnet failed
for scenario in noisy malformed; do
  FAIL=$scenario reject 'one contract ID' --deploy
  [[ ! -e .agentmeter-testnet/contract-id ]]
  mv .agentmeter-testnet "$scenario"
done
run --deploy | grep -q "$ID"
run --deploy | grep -q 'Reusing'
[[ $(grep -c 'contract deploy' calls) == 4 ]]
echo invalid >.agentmeter-testnet/contract-id
reject 'Invalid saved' --deploy
echo 'Mock Testnet deployment checks passed.'
