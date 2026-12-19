# AgentMeter

**Pre-funded, cap-enforced, revocable micropayment allowances for autonomous AI agents on Stellar Soroban.**

Built for [Stellar Hacks: Full Orbit (DoraHacks)](https://dorahacks.io/hackathon/stellar-hacks-full-orbit).

## Problem

AI agents need to pay for metered APIs, data feeds, and compute tools autonomously. Giving an agent your main wallet key creates unbounded financial risk if the agent loops, hallucinates, or gets prompt-injected.

## Solution

**AgentMeter** splits spending authority into a minimal Soroban smart contract (`AgentQuotaVault`):

1. **Pre-funded escrow**: The owner locks a bounded budget (e.g., 5.00 USDC) for a specific agent address.
2. **Per-call spending cap**: Even if compromised, an agent cannot spend more than `max_per_call` in a single invocation.
3. **Ledger expiry**: Policies automatically stop working after `expiry_ledger`.
4. **Instant circuit breaker**: The owner can call `set_paused(agent, true)` or `withdraw_unused(agent)` at any time to reclaim remaining funds.
5. **On-chain receipts**: Every `spend` records an immutable `Receipt` (`id`, `agent`, `provider`, `amount`, `ledger`, `memo`) and emits typed `#[contractevent]` events.

## Repository Layout

```text
.
├── Cargo.toml                           # Rust workspace manifest
├── contracts/
│   └── agent-quota-vault/
│       ├── Cargo.toml                   # soroban-sdk = "29.0.1"
│       └── src/
│           ├── lib.rs                   # AgentQuotaVault smart contract
│           └── test.rs                  # Unit tests (happy path, caps, expiry, pause, withdraw)
├── gateway/
│   ├── package.json                     # Zero-dependency Node.js >= 18 gateway
│   ├── server.js                        # HTTP server + metered tool demo API
│   ├── lib/
│   │   ├── policy-engine.js             # Deterministic JS mirror (BigInt stroops)
│   │   └── stellar-rpc.js               # Read-only Soroban Testnet RPC status checker
│   ├── public/                          # Interactive dashboard (HTML/CSS/JS)
│   └── test/policy-engine.test.js       # Automated node:test suite
├── scripts/
│   └── deploy-testnet.sh                # Safe deploy helper (no key handling)
├── AGENTS.md                            # Machine-readable setup/verify guide
└── DEMO_SCRIPT.md                       # 2–3 minute demo video script
```

## How to Run (Zero-Dependency Demo)

No external npm packages, no wallet keys, and no `.env` secrets are required to run the interactive demo locally:

```bash
cd gateway
npm test
npm start
```

Open `http://localhost:3000` in your browser to:
- Inspect the pre-seeded **Research Agent** policy (5.00 budget, 1.00 per-call cap).
- Trigger metered tool calls (`0.15`, `0.40`, and an intentionally blocked `1.20` call returning **HTTP 402 `PerCallCapExceeded`**).
- Test `Pause/Resume`, `Top Up`, `Raise Cap`, `Advance Ledger`, and `Reclaim Unused`.
- View live read-only **Stellar Testnet RPC** connectivity (`getLatestLedger`).

## Soroban Contract: Build, Test & Deploy

Prerequisites: Rust (`stable` + `wasm32v1-none` target) and `stellar-cli`.

```bash
# Run Soroban unit tests
cargo test

# Build optimized WASM
stellar contract build
```

### Deploy to Stellar Testnet (User-Approved Wallet Only)

This repository **never** generates, stores, or commits secret keys. To deploy using your own funded testnet identity alias in `stellar-cli`:

```bash
STELLAR_IDENTITY=<your-testnet-identity-alias> ./scripts/deploy-testnet.sh
```

After deployment, pass the returned contract ID as an environment variable (public, not a secret):

```bash
STELLAR_CONTRACT_ID=<contract-id> npm start
```

## Testnet Verification Status

- **Status**: *Pending user-approved testnet wallet deployment* (branch `feat/mvp` awaiting review before deployment and formal hackathon submission).
- **Contract ID**: `<pending-deployment>`
- **Sample Invocation TX Hash**: `<pending-deployment>`

## Security & Red Lines

- Uses checked arithmetic (`checked_add` / `checked_sub`) across all balance and counter updates.
- Enforces `owner.require_auth()` for funding/admin calls and `agent.require_auth()` for `spend`.
- Uses `soroban-sdk = "29.0.1"` (above early-2026 patched CVEs).
- Zero hardcoded keys, mnemonics, or wallet files anywhere in the repo.
- **Honest WIP note**: The local gateway uses a deterministic JS mirror of `AgentQuotaVault` so judges without Rust installed can run the demo immediately. On-chain testnet deployment and demo video recording are intentionally paused pending maintainer review and user wallet approval.

## License

MIT
