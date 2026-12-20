import assert from "node:assert/strict";
import { test } from "node:test";
import { PolicyEngine, formatUnits, toBigIntAmount } from "../lib/policy-engine.js";
import { getTestnetStatus } from "../lib/stellar-rpc.js";

const max = (1n << 127n) - 1n;
function seed(budget = 10n, maxPerCall = 5n) {
  const engine = new PolicyEngine({ currentLedger: 8 });
  engine.createPolicy({ agent: "a", owner: "o", budget, maxPerCall, expiryLedger: 10 });
  return engine;
}
const spend = (e, amount) => e.spend({ agent: "a", provider: "p", amount });

test("one stroop survives beyond safe Number precision", () => {
  const e = seed("9007199254740993", "9007199254740992");
  assert.equal(spend(e, "9007199254740992").receipt.remainingDisplay, "0.0000001");
  assert.equal(e.topUp("a", 1, {caller:"o"}).remaining, "2");
  assert.equal(e.withdrawUnused("a", {caller:"o"}).reclaimed, "2");
});
test("signed display preserves leading fractional zeros", () => {
  assert.equal(formatUnits(-1n), "-0.0000001");
  assert.equal(formatUnits(-10000001n), "-1.0000001");
});
for (const value of [Number.MAX_SAFE_INTEGER + 1, Infinity, NaN, 1.5, false, null, "1e3", "0.1", ""]) {
  test("reject invalid stroops " + JSON.stringify(String(value)), () => {
    assert.throws(() => toBigIntAmount(value), { code: "InvalidAmount" });
  });
}
test("signed i128 boundaries", () => {
  assert.equal(toBigIntAmount(String(max)), max);
  assert.equal(toBigIntAmount(-max - 1n), -max - 1n);
  for (const n of [max + 1n, -max - 2n]) assert.throws(() => toBigIntAmount(n), { code: "ArithmeticOverflow" });
});
test("overflow rolls back top-up and spend", () => {
  const e = seed(max, max);
  spend(e, max);
  assert.throws(() => e.topUp("a", 1, {caller:"o"}), { code: "ArithmeticOverflow" });
  assert.throws(() => spend(e, 1), { code: "ArithmeticOverflow" });
  assert.equal(e.getRemaining("a"), 0n);
  assert.equal(e.receipts.length, 1);
});
test("last valid ledger and first expired ledger", () => {
  const e = seed();
  e.advanceLedger(2);
  assert.equal(spend(e, 5).receipt.ledger, 10);
  e.advanceLedger();
  assert.throws(() => spend(e, 1), { code: "PolicyExpired" });
  assert.equal(e.withdrawUnused("a", {caller:"o"}).reclaimed, "5");
});
test("ledger cannot rewind, overflow or be coerced", () => {
  const e = seed();
  for (const delta of [-1, null, false, "2", 1.2, 0xffffffff, NaN]) {
    assert.throws(() => e.advanceLedger(delta));
    assert.equal(e.currentLedger, 8);
  }
  assert.throws(() => e.setLedger(7));
  assert.throws(() => e.renewPolicy("a", 2 ** 32, {caller:"o"}), { code: "InvalidExpiry" });
});
test("paused takes precedence over expiry and cap through renewal and top-up", () => {
  const e = seed();
  e.setPaused("a", true, {caller:"o"});
  e.advanceLedger(3);
  assert.throws(() => spend(e, 6), { code: "PolicyPaused" });
  e.renewPolicy("a", 12, {caller:"o"});
  e.topUp("a", 1, {caller:"o"});
  assert.throws(() => spend(e, 1), { code: "PolicyPaused" });
  e.setPaused("a", false, {caller:"o"});
  assert.throws(() => spend(e, 6), { code: "PerCallCapExceeded" });
  assert.equal(spend(e, 5).receipt.id, 1);
});
test("reclaim cannot repeat and refund does not reset spent", () => {
  const e = seed();
  spend(e, 3);
  assert.equal(e.withdrawUnused("a", {caller:"o"}).reclaimed, "7");
  assert.throws(() => e.withdrawUnused("a", {caller:"o"}), { code: "NoRemainingBudget" });
  assert.equal(e.topUp("a", 2, {caller:"o"}).spent, "3");
  assert.throws(() => spend(e, 1), { code: "PolicyPaused" });
  e.setPaused("a", false, {caller:"o"});
  assert.equal(spend(e, 2).policy.remaining, "0");
});
test("invalid admin calls leave state unchanged", () => {
  const e = seed();
  const before = e.getPolicy("a");
  const other = { caller: "other" };
  for (const fn of [() => e.topUp("a", 1, other), () => e.updateCap("a", 1, other),
    () => e.setPaused("a", true, other), () => e.closePolicy("a", other)]) {
    assert.throws(fn, { code: "Unauthorized" });
  }
  for (const n of [0, -1]) {
    assert.throws(() => e.topUp("a", n, {caller:"o"}), { code: "InvalidAmount" });
    assert.throws(() => spend(e, n), { code: "InvalidAmount" });
  }
  assert.throws(() => e.updateCap("a", 11, {caller:"o"}), { code: "InvalidCap" });
  assert.deepEqual(e.getPolicy("a"), before);
});
test("receipt window rolls over without resetting IDs", () => {
  const e = seed(201n);
  for (let i = 0; i < 201; i++) spend(e, 1);
  assert.equal(e.receipts.length, 200);
  assert.equal(e.receipts.at(-1).id, 2);
  assert.equal(e.receipts[0].id, 201);
});
for (const payload of [{ error: { code: -1 } }, {}, { result: { sequence: null } }, { result: { sequence: 123 } }]) {
  test("RPC connectivity " + JSON.stringify(payload), async () => {
    const rpcUrl = "data:application/json," + encodeURIComponent(JSON.stringify(payload));
    const status = await getTestnetStatus({ rpcUrl });
    assert.equal(status.connected, payload.result?.sequence === 123);
  });
}
