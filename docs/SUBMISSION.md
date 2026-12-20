# AgentMeter · DoraHacks draft

**Draft only.** No publication or submission. Confirm organizer fields, track and eligibility before use.

| Field | Draft entry |
| --- | --- |
| BUIDL name | AgentMeter |
| Event | Stellar Hacks Full Orbit |
| Suggested category | AI agent payments on Stellar |
| Tagline | Give a bot a spending limit and a receipt for each purchase. |
| Problem | An autonomous tool loop can keep buying calls after the owner intended it to stop. |
| Solution | Owners predefine a budget, per-call cap and expiry. Agents choose providers within those limits. Owners can pause spending and reclaim the unused amount. |
| How it works | A Node gateway simulates tool purchases in integer stroops. A separate signed demo shows safe retries. The Soroban source describes dual consent, escrow, token payouts and receipt events. |
| Stack and license | JavaScript, Node.js, Rust, Soroban SDK, MIT |
| Evidence | 88 gateway tests passed. A local 76,800-request run exhausted 1,200 budgets exactly. See [results](LOAD.md). |
| Stage | Local prototype with fixture outputs. Rust uncompiled. No deployed address, live payments or transaction evidence. |
| Team and contact | Pending maintainer details |
| Repository and video | Public links pending. Local instructions in [README](../README.md). |
| Roadmap | Verify contract authorization, TTL and rollback, then add durable reconciliation and provider controls. |

## Final video script · 150 seconds

Start a fresh dashboard and prepare a second terminal at repository root. Keep the simulator label visible.

| Time | Screen and narration |
| --- | --- |
| 0–20 s | Frame the policy. “What happens when a research bot buys one more call than you intended? Here it starts with five demo units, a one-unit ceiling per call and a ledger deadline.” |
| 20–42 s | Click Summarize Document and point to receipt 1. “The summary costs fifteen hundredths. The receipt identifies the provider and the balance falls to 4.85.” |
| 42–62 s | Click Deep Security Audit. “This tool costs 1.20. We have enough left, but the per-call cap blocks it. The gateway returns 402 and the receipt count stays at one.” |
| 62–85 s | Pause and try Market Research, then withdraw unused funds. “The owner can stop even an affordable call. Now I reclaim the remaining 4.85. The first receipt stays visible.” |
| 85–113 s | Run `node scripts/sign-demo.mjs`. “In a separate local session the server checks a signed purchase. Replaying the same message gets 409. Signing again with a fresh nonce and the same payment key returns receipt one without charging twice.” |
| 113–135 s | Show the longer row of the load report. “Thirty-two workers competed for each allowance. Every agent paid for ten calls, even with retries. All twelve hundred test budgets finished exactly at zero.” |
| 135–150 s | Show contract source and audit heading. “You saw a local simulation. The Soroban source adds owner and agent consent and token transfers. Compilation and on-chain verification are still ahead.” |

## Screenshot list to capture

1. Fresh policy showing budget, cap, expiry and simulator badge.
2. Summary output with receipt 1 and 4.85 remaining.
3. Over-cap 402 with unchanged history.
4. Paused denial and subsequent withdrawal with zero remaining.
5. Terminal showing 200, 409, 200 and matching receipt IDs.
6. Load report and gateway test totals. Crop out unrelated terminal content.
