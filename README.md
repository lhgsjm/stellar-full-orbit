# AgentMeter

Give a research bot five units to buy API calls, cap each payment at one, and recover what it leaves behind. AgentMeter pairs a Soroban escrow contract with a local simulator for [Stellar Hacks Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit).



## Testnet evidence

Deployed and exercised on Stellar testnet.

- Contract: `CDJNCRQACDS53VF5YRGGIRXVTN2RYHMJBJCOJM6YKPHFM2ZH772QM25J`
- Deploy TX: `bd1e309e8220972625c7d70a775d29ffca88e98f7d4196751ea94b7183664a49`
- `create_policy` TX: `fca50afbcde2112a79b4a0269473413b4034f0fbeb3689152be0cb6d5db6cb45`
- `spend` TX: `12b9d83d9151787c05b3337a88020802ecf22d3ff217b48779642bc95d0fb545`
- Demo video: https://youtu.be/zhvOEMBdUJA 

## Run the demo

From the repository root with Node.js 18+ and npm, run

```bash
cd gateway
npm test
npm start
```

Open [the dashboard](http://127.0.0.1:3000). There are no npm dependencies. Set `PORT` to change the port. Restart the process to reset all state. Refreshing the page preserves the current session.

| Action on a fresh server | Expected result |
| --- | --- |
| Check Research Agent | Budget 5, cap 1, expiry ledger 1,050,000 |
| Call Summarize Document | Receipt #1 charges 0.15, leaving 4.85 |
| Call Deep Security Audit | HTTP 402 with `PerCallCapExceeded` for 1.20. No receipt |
| Pause Policy, then call Market Research | HTTP 402 with `PolicyPaused` |
| Reclaim Unused | 4.85 reclaimed in simulation, zero remaining, still paused |

To try a recovery, top up by 2, raise the cap to 1.50, resume and retry Deep Security Audit. The new receipt leaves 0.80. See the [150-second walkthrough](DEMO_SCRIPT.md).

For a terminal demo, use a fresh server and a second terminal. The second call returns 402. The final command moves one ledger beyond expiry.

```bash
api=http://127.0.0.1:3000/api
curl -sS "$api/health"
curl -i -H 'Content-Type: application/json' -d '{}' "$api/demo/summarize"
curl -i -H 'Content-Type: application/json' -d '{}' "$api/demo/deep-audit"
curl -i -H 'Content-Type: application/json' -d '{"delta":50001}' "$api/ledger/advance"
```

## Architecture

```mermaid
flowchart TB
  subgraph Local simulator
    UI[Dashboard or curl] --> G[Node HTTP gateway]
    G --> P[BigInt policy engine]
    P --> R[In-memory receipts]
    G -->|getLatestLedger only| RPC[Testnet RPC]
  end
  subgraph Soroban contract design
    O[Owner] -->|fund and administer| V[AgentQuotaVault]
    A[Agent] -->|authorize creation and spend| V
    V -->|transfer via token contract| D[Provider]
    V -->|withdraw unused| O
    V --> S[Persistent receipts and typed events]
  end
```

The [gateway](gateway/server.js) serves canned tools at fixed server-side prices. `GET /api/state` returns policies, tools, recent receipts and selected lifecycle events. `GET /api/testnet/status` queries `STELLAR_RPC_URL` (default `https://soroban-testnet.stellar.org`). The status reflects a ledger response only. Setting `STELLAR_CONTRACT_ID` adds public metadata to API responses. Neither setting connects tool calls to the contract.

### Security model and limits

- In the [Rust contract](contracts/agent-quota-vault/src/lib.rs), owner and agent both authorize creation. Each agent can have one open policy. The owner funds escrow and controls top-up, pause, cap changes, renewal, withdrawal and closure. The agent authorizes each spend.
- Spending is valid through the expiry ledger inclusive. Pause blocks future spends once applied. Renewal extends expiry without resetting spend. Withdrawal reduces budget to spent and pauses. Closure requires zero remaining and frees the agent slot.
- Checked i128 balances and u64 counters bound contract arithmetic. The contract stores receipts and publishes events. Persistent storage has a lifetime and may need restoration. Plan for archival, instance maintenance and event indexing.
- A compromised agent can choose any provider and drain the allowance through repeated small calls. There is no provider allowlist, rate limit, delivery verification or retry deduplication. Use trusted token contracts. Review token behavior and authorization before handling value.
- The [simulator](gateway/lib/policy-engine.js) trusts local callers. Authorization flags default to true and owner checks accept an omitted caller. It has no signatures, token transfers, durable storage or x402 negotiation. Keep it on loopback. The latest 200 receipts and 200 lifecycle events are held per process. Retries are new charges.
- Send amounts as quoted integer stroops (10,000,000 per demo unit) to preserve precision. Ledger fields are unsigned 32-bit JSON numbers. Send JSON objects up to 64,000 bytes. Tool denials use 402, invalid input 400, simulated authorization failures 403, missing policies or tools 404 and oversized bodies 413.

## Testnet readiness

Run from the repository root. These checks are offline and require Bash.

```bash
./scripts/deploy-testnet.sh --help
./scripts/deploy-testnet.sh --dry-run
./scripts/test-deploy.sh
```

For maintainers with Rust, Cargo, the wasm32v1-none target and a compatible [Stellar CLI](https://developers.stellar.org/docs/tools/cli/stellar-cli), verify the SDK dependency and build first.

```bash
cargo test
stellar contract build
export STELLAR_IDENTITY=my-testnet-alias
./scripts/deploy-testnet.sh --check
```

Replace the sample alias with an existing Testnet CLI identity. Never supply signing material. The check resolves the alias and calls network health on the pinned Testnet endpoint. It does not verify signing capability or balances.

**Maintainer only, after explicit approval** — `./scripts/deploy-testnet.sh --deploy` rebuilds, expects a nonempty `target/wasm32v1-none/release/agent_quota_vault.wasm` and submits a Testnet deployment that may consume test tokens. The helper pins the RPC and Testnet passphrase. Record the public contract ID and verify it independently on Testnet.

A successful run stores a single C-prefixed ID in ignored `.agentmeter-testnet/contract-id`. Validation checks shape only. Later runs reuse the local ID even if source changes. An interrupted attempt leaves the directory reserved. Inspect Testnet history before manually archiving that directory for a deliberate new deployment. Separate checkouts do not share this guard.

## Judging guide

This mapping follows the [published competition summary](https://competehub.dev/en/competitions/dorahacksstellar-hacks-full-orbit). Confirm the final rubric with the organizers.

| Criterion | What to inspect |
| --- | --- |
| Working product | Run the dashboard flow and inspect HTTP receipts and denials. Testnet proof is recorded in this README |
| Innovation | Dual consent binds the agent to a revocable escrow with a per-call ceiling and renewable ledger deadline |
| Market fit | A team buying research APIs can bound the cost of a looping bot and reclaim unused credit. Customer demand remains a hypothesis |
| Code quality | Compare [contract tests](contracts/agent-quota-vault/src/test.rs), [gateway regressions](gateway/test) and [offline deployment checks](scripts/test-deploy.sh) |

[MIT license](LICENSE)
