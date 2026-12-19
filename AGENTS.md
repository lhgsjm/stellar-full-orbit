# AGENTS.md

Machine-readable guide for judges and AI developer tools cloning **AgentMeter**.

## One-command local demo (Node.js >= 18, zero npm dependencies)

```bash
cd gateway && npm test && npm start
```

- Default URL: `http://localhost:3000`
- Health endpoint: `GET http://localhost:3000/api/health`
- Testnet RPC status (read-only): `GET http://localhost:3000/api/testnet/status`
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
STELLAR_IDENTITY=<alias> ./scripts/deploy-testnet.sh
```
