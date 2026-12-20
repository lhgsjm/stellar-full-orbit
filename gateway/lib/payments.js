import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

const valid = value => typeof value === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(value);
const windowMs = 60_000;

export function createPayments(signed) {
  const secret = signed ? randomBytes(32) : null;
  const nonces = new Map();
  const payments = new Map();
  let sweep = 0;

  function mac(path, body, key, time, nonce) {
    return createHmac("sha256", secret)
      .update(["POST", path, key, time, nonce, ""].join("\n"))
      .update(body).digest();
  }

  function sign(path, body, key, nonce = randomUUID(), time = String(Date.now())) {
    return {
      "idempotency-key": key, "x-timestamp": time, "x-nonce": nonce,
      "x-signature": mac(path, body, key, time, nonce).toString("hex"),
    };
  }

  function pay({ headers, url }, raw, spend) {
    const key = headers["idempotency-key"];
    const time = headers["x-timestamp"];
    const nonce = headers["x-nonce"];
    const signature = headers["x-signature"];
    if (signed || [time, nonce, signature].some(v => v !== undefined)) {
      const now = Date.now();
      if (!signed || !valid(key) || !valid(nonce) || !/^\d{13}$/.test(time) ||
          Math.abs(now - Number(time)) > windowMs || !/^[a-f0-9]{64}$/.test(signature) ||
          !timingSafeEqual(mac(url, raw, key, time, nonce), Buffer.from(signature, "hex"))) {
        return [401, { error: "InvalidSignature" }];
      }
      if (now >= sweep) {
        for (const [id, expiry] of nonces) if (expiry < now) nonces.delete(id);
        sweep = now + 1000;
      }
      if (nonces.has(nonce)) return [409, { error: "Replay" }];
      nonces.set(nonce, Number(time) + windowMs);
    }
    if (key === undefined) return [200, spend()];
    if (!valid(key)) return [400, { error: "InvalidIdempotencyKey" }];
    const fingerprint = createHash("sha256").update(url + "\n").update(raw).digest("hex");
    const prior = payments.get(key);
    if (prior) return prior.fingerprint === fingerprint
      ? [200, prior.result] : [409, { error: "IdempotencyConflict" }];
    // No await between lookup, debit and publication. Never evict a successful key.
    if (payments.size >= 50_000) return [503, { error: "PaymentCacheFull" }];
    const result = spend();
    payments.set(key, { fingerprint, result });
    return [200, result];
  }
  return { pay, sign: signed ? sign : undefined };
}
