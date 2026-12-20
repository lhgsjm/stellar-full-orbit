import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createGateway } from "../server.js";

const path = "/api/demo/summarize";
const key = "order-1";

async function setup(t, signed = true) {
  const { server, sign } = createGateway({ signed });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  async function post(headers, body = "{}", route = path) {
    const res = await fetch(base + route, { method: "POST", headers, body });
    return [res.status, await res.json()];
  }
  const state = async () => (await fetch(base + "/api/state")).json();
  return { sign, post, state };
}

for (const field of ["idempotency-key", "x-nonce", "x-signature", "x-timestamp"]) {
  for (const action of ["omit", "change"]) {
    test(action + " " + field, async t => {
      const { sign, post, state } = await setup(t);
      const headers = sign(path, "{}", key);
      if (action === "omit") delete headers[field];
      else headers[field] = field === "x-signature" ? "0".repeat(64)
        : field === "x-timestamp" ? String(Number(headers[field]) + 1) : "different";
      assert.equal((await post(headers))[0], 401);
      assert.equal((await state()).receipts.length, 0);
    });
  }
}

for (const [name, make, body, route] of [
  ["unsigned", () => ({})],
  ["foreign signer", () => createGateway({ signed: true }).sign(path, "{}", key)],
  ["past", s => s(path, "{}", key, "nonce", String(Date.now() - 90000))],
  ["future", s => s(path, "{}", key, "nonce", String(Date.now() + 90000))],
  ["bad nonce", s => s(path, "{}", key, "bad nonce")],
  ["short signature", () => ({ "x-signature": "ab" })],
  ["body bytes", s => s(path, "{}", key), "{ }"],
  ["agent", s => s(path, "{}", key), '{"agent":"other"}'],
  ["tool", s => s(path, "{}", key), "{}", "/api/demo/research"],
  ["query", s => s(path, "{}", key), "{}", path + "?x"],
]) {
  test("reject " + name, async t => {
    const { sign, post, state } = await setup(t);
    assert.equal((await post(make(sign), body, route))[0], 401);
    assert.equal((await state()).receipts.length, 0);
  });
}

test("replay before cache lookup, fresh signature returns original snapshot", async t => {
  const { sign, post } = await setup(t);
  const headers = sign(path, "{}", key);
  const first = await post(headers);
  assert.equal(first[0], 200);
  assert.deepEqual(await post(headers), [409, { error: "Replay" }]);
  await post(sign(path, "{}", "other"));
  assert.deepEqual(await post(sign(path, "{}", key)), first);
});

test("nonce also consumed on denial", async t => {
  const { sign, post } = await setup(t);
  const route = "/api/demo/deep-audit";
  assert.equal((await post(sign(route, "{}", key, "once"), "{}", route))[0], 402);
  assert.equal((await post(sign(path, "{}", "another", "once")))[0], 409);
});

test("tampering cannot consume nonce", async t => {
  const { sign, post } = await setup(t);
  const headers = sign(path, "{}", key);
  assert.equal((await post(headers, "{ }"))[0], 401);
  assert.equal((await post(headers))[0], 200);
});

for (const signed of [true, false]) {
  test("parallel duplicate payments signed=" + signed, async t => {
    const { sign, post, state } = await setup(t, signed);
    const results = await Promise.all(Array.from({ length: 20 }, () =>
      post(signed ? sign(path, "{}", key) : { "idempotency-key": key })));
    assert.equal(results[0][0], 200);
    for (const result of results) assert.deepEqual(result, results[0]);
    const snapshot = await state();
    assert.equal(snapshot.receipts.length, 1);
    assert.equal(snapshot.policies[0].spent, "1500000");
  });
}
for (const [body, route] of [['{"agent":"new"}', path], ["{}", "/api/demo/research"]]) {
  test("conflict " + body + route, async t => {
    const { sign, post } = await setup(t);
    await post(sign(path, "{}", key));
    assert.deepEqual(await post(sign(route, body, key), body, route),
      [409, { error: "IdempotencyConflict" }]);
  });
}
for (const invalid of ["", "two words", "a".repeat(129)]) {
  test("invalid key length " + invalid.length, async t => {
    const { post } = await setup(t, false);
    assert.equal((await post({ "idempotency-key": invalid }))[0], 400);
  });
}
test("unsigned gateway refuses signature headers", async t => {
  const { post } = await setup(t, false);
  assert.equal((await post({ "x-nonce": "a" }))[0], 401);
});
