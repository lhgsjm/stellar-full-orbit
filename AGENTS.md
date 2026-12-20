# AGENTS.md

Machine-readable guide for judges and AI developer tools cloning **AgentMeter**.

## One-command local demo (Node.js >= 18, zero npm dependencies)

```bash
cd gateway && npm test && npm start
```

- Default URL: `http://127.0.0.1:3000`
- Health endpoint: `GET http://127.0.0.1:3000/api/health`
- Testnet RPC status (read-only): `GET http://127.0.0.1:3000/api/testnet/status`
- Environment variables (optional, **no secrets required**):
  - `PORT` (default `3000`)
  - `STELLAR_RPC_URL` (default `https://soroban-testnet.stellar.org`)
  - `STELLAR_CONTRACT_ID` (optional deployed contract address)

## Soroban contract build & test (Rust + stellar-cli)

```bash
cargo test
stellar contract build
```

## Testnet deployment

Never commit or hardcode secret keys. Use a local `stellar-cli` identity alias:

```bash
./scripts/deploy-testnet.sh --dry-run
STELLAR_IDENTITY=my-testnet-alias ./scripts/deploy-testnet.sh --check
```
See README.md for the separate, explicit deployment step and retry safeguards.
