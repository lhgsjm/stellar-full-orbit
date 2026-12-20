import { createGateway } from "../gateway/server.js";
import { once } from "node:events";
import assert from "node:assert/strict";

const [rounds = 100, concurrency = 24] = process.argv.slice(2).map(Number);
assert(Number.isSafeInteger(rounds) && rounds > 0 && rounds <= 5000);
assert(Number.isSafeInteger(concurrency) && concurrency >= 2 && concurrency <= 128);
const { server, sign } = createGateway({ signed: true });
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = "http://127.0.0.1:" + server.address().port;
const path = "/api/demo/summarize";
const times = [];
let elapsed = 0;
let denied = 0;
const receipts = new Set();
try {
  for (let i = 0; i < rounds; i++) {
    const agent = "load-" + i;
    const setup = await fetch(base + "/api/policies", {
      method: "POST", body: JSON.stringify({ agent, owner: "local", budget: 15000000,
        maxPerCall: 1500000, expiryLedger: 1000100 }),
    });
    assert.equal(setup.status, 201);
    await setup.json();
    const body = JSON.stringify({ agent });
    let next = 0;
    const start = performance.now();
    await Promise.all(Array.from({ length: concurrency }, async () => {
      while (next < 64) {
        const key = agent + "-" + (next++ % 32);
        const t = performance.now();
        const res = await fetch(base + path, { method: "POST", body, headers: sign(path, body, key) });
        const data = await res.json();
        times.push(performance.now() - t);
        if (res.status === 402) {
          assert.equal(data.error, "BudgetExceeded");
          denied++;
        } else {
          assert.equal(res.status, 200);
          assert.equal(data.receipt.agent, agent);
          receipts.add(data.receipt.id);
        }
      }
    }));
    elapsed += performance.now() - start;
    assert.equal(receipts.size, (i + 1) * 10);
    assert.equal(denied, (i + 1) * 44);
  }
  const state = await (await fetch(base + "/api/state")).json();
  assert.equal(state.policies.length, rounds + 1);
  for (const p of state.policies.slice(1)) {
    assert.deepEqual([p.callCount, p.spent, p.remaining], [10, "15000000", "0"]);
  }
  times.sort((a,b) => a-b);
  console.log({ rounds, concurrency, requests: times.length, denied, charges: receipts.size,
    seconds: elapsed / 1000, requestsPerSecond: times.length * 1000 / elapsed,
    p95ms: times[Math.ceil(times.length * .95) - 1] });
} finally {
  server.close();
  server.closeAllConnections();
}
