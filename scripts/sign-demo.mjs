import { createGateway } from "../gateway/server.js";
import { once } from "node:events";
import assert from "node:assert/strict";

const { server, sign } = createGateway({ signed: true });
server.listen(0, "127.0.0.1");
await once(server, "listening");
const path = "/api/demo/summarize";
const url = "http://127.0.0.1:" + server.address().port + path;
const body = "{}";
const fresh = () => sign(path, body, "demo-payment");
const original = fresh();
try {
  for (const [headers, expected] of [[original, 200], [original, 409], [fresh(), 200]]) {
    const response = await fetch(url, { method: "POST", headers, body });
    const result = await response.json();
    assert.equal(response.status, expected);
    if (expected === 200) assert.equal(result.receipt.id, 1);
    else assert.equal(result.error, "Replay");
    console.log(response.status, result.error ?? "Receipt #" + result.receipt.id);
  }
} finally {
  server.close();
  server.closeAllConnections();
}
