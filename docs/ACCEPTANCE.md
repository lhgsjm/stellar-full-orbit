# AgentMeter acceptance record

Reviewed 2026-12-19 from feat/mvp at b50e6f4. Target deadline supplied by the team is 2026-12-30 04:00 Asia/Shanghai (2026-12-29 20:00 UTC). Local simulator checks pass. On-chain acceptance remains open.

## Verified here

- [x] Reviewed all 18 original tracked files, including both test suites, manifests, static UI, license, setup guide and deployment script.
- [x] Node v24.24.0 and npm 11.21.3. Original gateway suite passed 19/19. Expanded suite passed 59/59 repeatedly with zero skipped or cancelled. Reproduce from root with `(cd gateway && npm test)`.
- [x] Tested exact large balances, one-stroop differences, signed i128 bounds, expiry equality, overflow rollback, pause, cap, top-up, renewal, withdrawal, closure and invalid caller handling.
- [x] Exercised real loopback HTTP requests, static assets, malformed JSON, byte limits, unknown tools and unchanged state on denial. Twenty simultaneous calls at 0.15 against 0.60 produced four unique receipts and sixteen HTTP 402 budget denials. Repeated requests are separate purchases.
- [x] Ran `npm start` in gateway. Health returned 200, summary left 4.85, audit returned 402 PerCallCapExceeded, then advancing by 50,001 produced 402 PolicyExpired on research. Stopped the server after verification.
- [x] Checked dashboard JavaScript syntax with `node --check gateway/public/app.js`. RPC tests use local data URLs for success, missing ledger and JSON-RPC failure.
- [x] Reviewed Bash quoting, strict mode, command failures, repo-relative paths, network pinning, alias restrictions and stdout parsing. Both scripts passed `bash -n`. Help and offline dry run succeeded. Real preflight stopped at “stellar CLI missing from PATH.”
- [x] Ran `./scripts/test-deploy.sh` with an isolated fake CLI. Covered argument and network rejection, identity and RPC failures, missing WASM, build failure, uncertain submission, extra stdout, malformed IDs, incomplete attempts, successful recording and rerun suppression.

## README claims checked against source

| Claim | Finding |
| --- | --- |
| Escrow and revocation | Rust invokes token transfers for creation, top-up, spend and withdrawal. Pause alone moves no tokens. Transaction ordering affects when revocation takes effect. |
| Authorization | Creation requires both addresses. The simulator defaults to consent and accepts omitted caller fields. Simulated flags cannot prove signatures. |
| Arithmetic and expiry | Rust uses checked balance and counter operations. Spend rejects ledgers strictly greater than expiry. JS uses BigInt balances and Number counters. |
| Receipts | Rust writes persistent entries with TTL extension and publishes QuotaSpent. Permanent availability is unproven. JS keeps a rolling local log. |
| Live tools and Testnet | Tool outputs are fixtures. A ledger query cannot attest to a deployed contract. The HTTP 402 response is a policy denial only. |
| SDK security | Cargo.toml declares version requirement 29.0.1. No lockfile was supplied. Dependency resolution, advisory status and compatibility remain unverified. |

## Open checks and human handoff

- [ ] Cargo, rustc, stellar and shellcheck were absent from PATH. Both `cargo --version` and `stellar --version` returned command not found. No toolchains installed. Run ShellCheck, resolve the SDK, review the dependency lock and run `cargo test` (11 Rust tests found, zero run) and `stellar contract build` in a prepared environment.
- [ ] Verify Rust authorization with actual signing flows. The owner-only negative test also omits nested token transfer authorization, so that failure alone cannot isolate missing agent consent. Verify token balances, access controls, TTL handling and rollback under failed transfers.
- [ ] Check the dashboard in a browser on the recording device, including offline RPC behavior. Confirm the supported Node minimum separately. Only Node 24 was exercised here.
- [ ] With an approved existing Testnet identity, run the README preflight and review the target network, WASM and local deployment record. Confirm live CLI behavior and network health. No credentials or network submission were used in deployment tests.
- [ ] If separately authorized, deploy on Testnet and verify the public ID against the deployed code. Using an approved test asset and separate owner and agent, create a small dual-authorized policy, spend within cap, compare provider balance and receipt, reject an over-cap spend, pause, reclaim and close. Record public transaction hashes, ledger, receipt ID, event and explorer links. Confirm failed spends do not change balances.
- [ ] Confirm current organizer rules and eligibility, review the final diff, record the timed demo with the appropriate evidence track, and have the maintainer handle publication and contest submission. No push or submission was performed.
