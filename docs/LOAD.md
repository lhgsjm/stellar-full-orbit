# Local signed payment load results

2026-12-19, Node v24.24.0, standard library only. Run from the repository root. Each command starts and closes its own loopback gateway in the client process.

| Command | Requests | Payment seconds | Requests/s | p95 ms | Unique charges | HTTP 402 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `node scripts/load.mjs 100 24` | 6,400 | 3.279 | 1,952 | 19.74 | 1,000 | 4,400 |
| `node scripts/load.mjs 1200 32` | 76,800 | 38.126 | 2,014 | 34.91 | 12,000 | 52,800 |

Arguments select rounds and concurrent workers. Each round gives a fresh agent 15,000,000 stroops. Workers race 32 purchase keys twice each at 1,500,000 stroops with fresh signatures. Both runs passed all assertions. Each round produced ten distinct receipts, ten cached successes and 44 BudgetExceeded responses. Final state showed exactly ten calls, 15,000,000 spent and zero remaining per test agent. Receipt IDs came from responses because dashboard history rolls over at 200.

Throughput divides all payment attempts by summed batch wall time, excluding setup and final state checks. Nearest-rank p95 includes signing, loopback HTTP and JSON decoding for all outcomes. No warmup discarded. The longer run is a short soak with growing process state. These single runs measure local contention only and cannot predict chain latency, distributed correctness or long-term memory stability.
