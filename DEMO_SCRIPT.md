# AgentMeter — Demo Video Script (2:30)

**Target**: Stellar Hacks: Full Orbit (DoraHacks) submission video (recorded after review & testnet deployment).

## 0:00 – 0:25 | The Problem
- **Visual**: Show repo README + architecture slide (`Owner → AgentQuotaVault (Soroban) → AI Agent → Paid API Provider`).
- **Narration**:
  > "AI agents are starting to pay for APIs, data, and compute on their own. But giving an autonomous agent your main wallet key is dangerous — one prompt injection or retry loop can drain everything. AgentMeter solves this on Stellar Soroban with pre-funded, cap-enforced, revocable micropayment vaults."

## 0:25 – 0:55 | Smart Contract Walkthrough
- **Visual**: Scroll through `contracts/agent-quota-vault/src/lib.rs` highlighting `create_policy`, `spend`, `set_paused`, and `withdraw_unused`.
- **Narration**:
  > "The core contract, `AgentQuotaVault`, runs on `soroban-sdk 29.0.1`. Owners lock a bounded token budget for an agent address with a strict per-call cap and an expiration ledger. Every `spend` call verifies auth, checks pause and expiry, enforces both per-call and total budget caps with checked arithmetic, transfers tokens to the provider, and logs an immutable receipt event."

## 0:55 – 1:35 | Live Metered Gateway Demo
- **Visual**: Open `http://localhost:3000` (AgentMeter dashboard).
  1. Point to **Research Agent** policy (5.00 budget, 1.00 cap) and live **Testnet RPC** status pill.
  2. Click **Summarize Document (0.15)** → show Receipt #1 logged and remaining budget drop to `4.85`.
  3. Click **Deep Security Audit (1.20)** → show **HTTP 402 `PerCallCapExceeded`** blocking the over-cap call.
  4. Click **Pause Policy**, retry a call → show **HTTP 402 `PolicyPaused`**.
  5. Click **Reclaim Unused** → show unspent budget returned to owner.
- **Narration**:
  > "Here is the zero-dependency demo gateway enforcing the exact same policy rules. Normal calls settle immediately with receipts. When an agent requests more than its per-call cap, it gets blocked with HTTP 402 `PerCallCapExceeded`. And if anything looks wrong, the owner can pause or reclaim all unused funds in a single click."

## 1:35 – 2:05 | On-Chain Testnet Proof
- **Visual**: Show Stellar Testnet Explorer page for the deployed `CONTRACT_ID` and sample `spend` transaction hash (filled in after deployment).
- **Narration**:
  > "Here is the live `AgentQuotaVault` contract deployed on Stellar Testnet, along with a verifiable transaction showing a metered agent spend."

## 2:05 – 2:30 | Tests & Closing
- **Visual**: Run `npm test` (and `cargo test` once executed locally/in CI) showing passing tests, then return to the GitHub repository link.
- **Narration**:
  > "Everything is open-source under MIT with unit tests for both the Soroban contract and the gateway mirror, plus a one-command local demo for judges. That's AgentMeter — safer autonomous payments on Stellar."
