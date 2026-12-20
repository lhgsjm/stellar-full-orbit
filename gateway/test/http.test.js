import { before, after, test } from "node:test";
import { once } from "node:events";
import assert from "node:assert/strict";
import { server } from "../server.js";

let base;
before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "http://127.0.0.1:" + server.address().port;
});
after(() => {
  server.close();
  server.closeAllConnections?.();
});

async function post(path, body, expected) {
  const res = await fetch(base + "/api/" + path, {
    method: "POST", signal: AbortSignal.timeout(5000), headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const data = await res.json();
  if (expected) assert.equal(res.status, expected, JSON.stringify(data));
  return { status: res.status, ...data };
}
const state = async () => (await fetch(base + "/api/state")).json();
const create = (agent, budget = "5000000") => post("policies", {
  agent, owner: "owner", budget, maxPerCall: "4000000", expiryLedger: 1000001,
}, 201);

test("dashboard assets, health and static 404", async () => {
  for (const path of ["/", "/app.js", "/style.css"]) {
    assert.ok((await (await fetch(base + path)).text()).length > 100);
  }
  assert.equal((await fetch(base + "/server.js")).status, 404);
  assert.equal((await (await fetch(base + "/api/health")).json()).mode, "local-simulator");
});
test("fresh recording flow and exact reclaim", async () => {
  const agent = "GAGENT_RESEARCH_BOT_DEMO";
  const first = await post("demo/summarize", { agent }, 200);
  assert.equal(first.receipt.remainingDisplay, "4.85");
  const blocked = await post("demo/deep-audit", { agent }, 402);
  assert.equal(blocked.error, "PerCallCapExceeded");
  assert.equal(blocked.toolOutput, undefined);
  await post("policies/pause", { agent, paused: true, caller: "GOWNER_SIMULATOR_DEMO_ACCOUNT" }, 200);
  assert.equal((await post("demo/research", { agent }, 402)).error, "PolicyPaused");
  assert.equal((await post("policies/withdraw", { agent, caller: "GOWNER_SIMULATOR_DEMO_ACCOUNT" }, 200)).reclaimedDisplay, "4.85");
  assert.equal((await state()).receipts.filter(r => r.agent === agent).length, 1);
});
for (const [path, body, status] of [
  ["demo/summarize", "{", 400], ["demo/summarize", "null", 400],
  ["demo/research", [], 400], ["demo/research", { agent: "" }, 400],
  ["demo/research", { agent: "missing" }, 404], ["demo/constructor", {}, 404],
  ["demo/research", { note: "界".repeat(22000) }, 413],
  ["demo/research", { note: "x".repeat(260000) }, 413],
  ["ledger/advance", { delta: -1 }, 400], ["ledger/advance", { delta: null }, 400],
  ["policies/pause", { agent: "GAGENT_RESEARCH_BOT_DEMO", paused: "false", caller: "GOWNER_SIMULATOR_DEMO_ACCOUNT" }, 400],
  ["policies/top-up", { agent: "GAGENT_RESEARCH_BOT_DEMO", amount: Number.MAX_SAFE_INTEGER + 1, caller: "GOWNER_SIMULATOR_DEMO_ACCOUNT" }, 400],
  ["policies/withdraw", { agent: "GAGENT_RESEARCH_BOT_DEMO", caller: "other" }, 403],
]) {
  test(path + " rejects " + JSON.stringify(body).slice(0, 60), async () => {
    const before = await state();
    await post(path, body, status);
    assert.deepEqual(await state(), before);
  });
}
test("concurrent repeated calls each charge once until budget runs out", async () => {
  const agent = "burst";
  await create(agent, "6000000");
  const results = await Promise.all(Array.from({ length: 20 }, () => post("demo/summarize", { agent })));
  const paid = results.filter(r => r.status === 200);
  assert.equal(paid.length, 4);
  assert.equal(new Set(paid.map(r => r.receipt.id)).size, 4);
  assert.equal(results.filter(r => r.status === 402 && r.error === "BudgetExceeded").length, 16);
  assert.equal((await state()).policies.find(p => p.agent === agent).remaining, "0");
});
test("HTTP expiry, renewal, top-up, cap change and close", async () => {
  const agent = "renew";
  await create(agent);
  await post("ledger/advance", { delta: 2 }, 200);
  assert.equal((await post("demo/research", { agent }, 402)).error, "PolicyExpired");
  await post("policies/renew", { agent, newExpiryLedger: 1000003, caller: "owner" }, 200);
  await post("policies/top-up", { agent, amount: "7000000", caller: "owner" }, 200);
  await post("policies/cap", { agent, maxPerCall: "12000000", caller: "owner" }, 200);
  assert.equal((await post("demo/deep-audit", { agent }, 200)).policy.remaining, "0");
  assert.equal((await post("policies/close", { agent, caller: "owner" }, 200)).closed, true);
});
