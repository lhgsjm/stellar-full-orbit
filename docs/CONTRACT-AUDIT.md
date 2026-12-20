# AgentQuotaVault static review

Reviewed 2026-12-19. **Uncompiled.** No Rust tests, WASM build, deployment or live authorization checks. This source review cannot establish runtime safety. Line references cover [lib.rs](../contracts/agent-quota-vault/src/lib.rs) after the two edits below. Release overflow checks are enabled in the workspace.

## Findings and disposition

- **High impact, trust assumption** — All policies using one token share custody. Accounting assumes an exact transfer or failure. A token that credits less than requested can leave aggregate claims underfunded. Restrict assets to reviewed implementations before accepting value. Test two owners sharing an asset and a failed withdrawal. The agent can pay itself or any provider up to the full allowance.
- **Availability, amended at 152–155** — Existing writes extended policy and receipt entries only. Added instance and code renewal to policy saves, including spends, using the same threshold and target. See the [SDK instance API](https://docs.rs/soroban-sdk/latest/soroban_sdk/storage/struct.Instance.html#method.extend_ttl). A threshold of 5,000 means a save above it need not renew anything. Neither expiry nor renewal guarantees storage through the policy term. Monitor each entry independently and plan restoration for idle vaults. Check network limits, rent and archive behavior with the resolved SDK.
- **Low, amended at 358–361** — A saturated call counter previously failed after invoking the token. Check before allocating the receipt or transferring. Still verify rollback of the instance counter, balances, policy, receipt and events when a transfer or subsequent write fails.
- **Integration risk** — Separate authorized spends with identical arguments can both settle. Gateway deduplication cannot cover direct transactions, restarts or multiple processes. Reconcile uncertain outcomes before issuing another authorization. Agent reuse after closure also complicates attribution of old receipts.

## Line review

| Lines | Review |
| --- | --- |
| 1–10 | No standard library. TTL constants count ledgers. The 30-day comment assumes five seconds per ledger. |
| 11–28 | Explicit error codes 1–13. Host authorization and token errors have separate failure paths. |
| 29–43 | Owner, agent and token fixed at creation. Maintain 0 ≤ spent ≤ budget. Cap can exceed remaining after a spend or withdrawal. |
| 44–56 | Receipt includes token and memo, omits owner and policy generation. Label and memo are public with no local size limit. Test resource costs. |
| 57–64 | Separate key variants for agent, receipt and global counter. One policy per agent across tokens. |
| 65–77 | Creation indexes owner and agent and includes token and initial limits. |
| 78–98 | Top-up reports amount and total. Spend indexes agent and provider. Join receipt ID for token. |
| 99–124 | Pause and cap publish new values. Withdrawal indexes both parties and reports amount. Consumers must infer the automatic pause. |
| 125–142 | Renewal includes both ledgers. Closure identifies parties only. Preserve ordered event history across reuse. |
| 143–150 | Persistent lookup returns PolicyNotFound for missing data. No refresh on reads. |
| 151–164 | Save extends instance conditionally, writes policy by stored agent and requests persistent TTL extension. |
| 165–174 | Instance counter defaults to zero. Checked u64 increment precedes write. Global write shared by all spends. |
| 175–193 | Contract entry and creation arguments. Owner and agent both require authorization. Verify each independently with nested transfer consent. |
| 194–207 | Reject duplicate agent, nonpositive budget, invalid cap and expiry at or before current ledger. |
| 208–224 | Owner funds vault before save. Initial spent and count zero, unpaused. No independent balance delta check. |
| 225–237 | Publish creation after save with matching terms. |
| 238–253 | Stored owner authorizes renewal. New ledger must exceed both current and previous expiry. Expired policies can recover. |
| 254–267 | Save new expiry, retain pause and publish transition. |
| 268–279 | Owner-only close checks exact zero via checked subtraction. |
| 280–291 | Remove policy only and emit closure. Receipts and counter survive. |
| 292–304 | Positive top-up, stored owner authorization, checked i128 sum before transfer. |
| 305–320 | Transfer from owner using stored token, save and publish total. No implicit resume or renewal. |
| 321–333 | Agent authorizes spend and positive amount required. No provider allowlist or delivery proof. |
| 334–345 | Pause precedes expiry and cap. Equality at expiry and cap allowed. |
| 346–357 | Checked cumulative spend, budget comparison and checked remaining prevent overdraw. |
| 358–369 | Checked call count and receipt allocation precede payout. Save updated policy after transfer. Test failure ordering. |
| 370–386 | Receipt copies payment fields. Persistent TTL independent of policy and never refreshed by lookup. |
| 387–398 | Spend event follows receipt write. Check returned ID, amount and remaining against stored values. |
| 399–409 | Owner may pause or resume. Repeating a value still emits an event. |
| 410–428 | Owner sets positive cap within total budget. Spend separately checks available balance. Event carries new cap. |
| 429–440 | Owner withdrawal computes checked difference and rejects zero or negative. No expiry prerequisite. |
| 441–457 | Return surplus to stored owner, reduce budget to spent, pause and publish. Later top-up can reuse old cap. |
| 458–469 | Public policy and remaining getters. Checked subtraction assumes valid stored invariant. |
| 470–481 | Optional receipt and instance count are public. Count measures issuance, not currently accessible entries. |
| 482–485 | Test module gated by cfg(test). No execution evidence in this review. |

Before deployment, resolve the SDK and build, run the Rust suite, isolate each missing authorization, exercise i128 and u64 boundaries, advance ledgers across TTL thresholds and expiry, and compare decoded events and token balances on success and failure.
