# AgentMeter · 2 minute 30 second recording

Before recording, run the gateway tests and keep the summary visible in another terminal. Start a fresh gateway, open the dashboard and check that the receipt log is empty. Keep the Rust source open at create_policy and spend. Hide personal information and wallet configuration.

| Time | Screen and action | Suggested narration |
| --- | --- | --- |
| 0:00–0:15 | Frame the budget and cap together | “A research bot can get stuck retrying a paid API. I want it to spend at most five units in total and one per request, without giving it my wallet key.” |
| 0:15–0:40 | Show both require_auth calls, then the spend guards | “The owner and agent agree to open one policy. The owner deposits tokens. Each payment needs the agent’s authorization and must pass pause, expiry, cap and balance checks.” |
| 0:40–1:00 | Return to the local simulator. Click Summarize once. Hold on receipt #1 | “This dashboard simulates the rules locally. A summary costs fifteen hundredths. We have 4.85 left. The receipt shows the provider, amount and simulated ledger.” |
| 1:00–1:20 | Click Deep Security Audit. Zoom to HTTP 402 and the unchanged log | “The audit costs 1.20. We can afford it, but it exceeds the cap. The gateway refuses the call and the receipt count stays at one.” |
| 1:20–1:45 | Pause, try Market Research, then reclaim | “Even a cheaper call now fails. The owner reclaims 4.85. The policy stays paused with zero available.” |
| 1:45–2:10 | Choose one evidence track below | Leave the evidence readable for at least five seconds. |
| 2:10–2:30 | Show actual test summary, then README quickstart | “The tests cover the last allowed ledger, one-stroop precision and concurrent calls. Try the same demo with npm test and npm start in gateway.” |

**Local evidence track** — Show the HTTP concurrency test and its result. “Twenty requests compete for four payments. Four succeed and sixteen hit the budget limit. The RPC badge only checks connectivity. Deployment is still pending.”

**Verified Testnet track** — Only after independent verification, show the public explorer network label, contract ID, successful spend hash and matching receipt event. Describe the actual amount and provider. Keep the local dashboard and this separate transaction clearly distinguished.
