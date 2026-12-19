import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PolicyEngine,
  UNIT,
  VaultError,
  VaultRuleError,
  formatUnits,
} from "../lib/policy-engine.js";

function createSeededEngine() {
  const engine = new PolicyEngine({ currentLedger: 1_000 });
  engine.createPolicy({
    owner: "GOWNER_DEMO",
    agent: "GAGENT_DEMO",
    token: "USDC-TESTNET",
    budget: 5n * UNIT,
    maxPerCall: 1n * UNIT,
    expiryLedger: 2_000,
    label: "research-agent",
  });
  return engine;
}

describe("PolicyEngine (Soroban AgentQuotaVault mirror)", () => {
  it("formats stroop amounts cleanly", () => {
    assert.equal(formatUnits(0n), "0");
    assert.equal(formatUnits(1_500_000n), "0.15");
    assert.equal(formatUnits(5n * UNIT), "5");
    assert.equal(formatUnits(12_345_678n), "1.2345678");
  });

  it("creates a policy and executes a valid metered spend", () => {
    const engine = createSeededEngine();
    const { receipt, policy } = engine.spend({
      agent: "GAGENT_DEMO",
      provider: "GPROVIDER_API",
      amount: 7_500_000n, // 0.75
      memo: "api:summarize",
    });

    assert.equal(receipt.id, 1);
    assert.equal(receipt.amountDisplay, "0.75");
    assert.equal(policy.remainingDisplay, "4.25");
    assert.equal(policy.callCount, 1);
  });

  it("enforces per-call spending caps", () => {
    const engine = createSeededEngine();
    assert.throws(
      () =>
        engine.spend({
          agent: "GAGENT_DEMO",
          provider: "GPROVIDER_API",
          amount: 1n * UNIT + 1n,
          memo: "too-big",
        }),
      (err) => err instanceof VaultRuleError && err.code === VaultError.PerCallCapExceeded
    );
  });

  it("enforces total budget limits across multiple calls", () => {
    const engine = new PolicyEngine({ currentLedger: 1_000 });
    engine.createPolicy({
      owner: "GOWNER",
      agent: "GAGENT",
      budget: 1n * UNIT,        // 1.00
      maxPerCall: 6_000_000n,   // 0.60
      expiryLedger: 2_000,
    });

    engine.spend({ agent: "GAGENT", provider: "GP", amount: 6_000_000n, memo: "call-1" });
    assert.throws(
      () => engine.spend({ agent: "GAGENT", provider: "GP", amount: 5_000_000n, memo: "call-2" }),
      (err) => err instanceof VaultRuleError && err.code === VaultError.BudgetExceeded
    );
  });

  it("supports pause and resume circuit breaker", () => {
    const engine = createSeededEngine();
    engine.setPaused("GAGENT_DEMO", true);
    assert.throws(
      () => engine.spend({ agent: "GAGENT_DEMO", provider: "GP", amount: 1_000_000n, memo: "x" }),
      (err) => err instanceof VaultRuleError && err.code === VaultError.PolicyPaused
    );

    engine.setPaused("GAGENT_DEMO", false);
    const { receipt } = engine.spend({
      agent: "GAGENT_DEMO",
      provider: "GP",
      amount: 1_000_000n,
      memo: "resumed",
    });
    assert.equal(receipt.id, 1);
  });

  it("blocks spends after expiryLedger", () => {
    const engine = createSeededEngine();
    engine.setLedger(2_001);
    assert.throws(
      () => engine.spend({ agent: "GAGENT_DEMO", provider: "GP", amount: 1_000_000n, memo: "late" }),
      (err) => err instanceof VaultRuleError && err.code === VaultError.PolicyExpired
    );
  });

  it("supports top-up, cap update, and reclaiming unused funds", () => {
    const engine = createSeededEngine();
    engine.topUp("GAGENT_DEMO", 2n * UNIT);
    engine.updateCap("GAGENT_DEMO", 2n * UNIT);
    engine.spend({ agent: "GAGENT_DEMO", provider: "GP", amount: 2n * UNIT, memo: "batch" });

    const out = engine.withdrawUnused("GAGENT_DEMO");
    assert.equal(out.reclaimedDisplay, "5");
    assert.equal(out.policy.remainingDisplay, "0");
    assert.equal(out.policy.paused, true);
  });

  it("rejects invalid policy parameters", () => {
    const engine = new PolicyEngine({ currentLedger: 1_000 });
    assert.throws(
      () =>
        engine.createPolicy({
          owner: "GO",
          agent: "GA1",
          budget: 0n,
          maxPerCall: 0n,
          expiryLedger: 2_000,
        }),
      (err) => err.code === VaultError.InvalidAmount
    );
    assert.throws(
      () =>
        engine.createPolicy({
          owner: "GO",
          agent: "GA2",
          budget: 1n * UNIT,
          maxPerCall: 2n * UNIT,
          expiryLedger: 2_000,
        }),
      (err) => err.code === VaultError.InvalidCap
    );
    assert.throws(
      () =>
        engine.createPolicy({
          owner: "GO",
          agent: "GA3",
          budget: 1n * UNIT,
          maxPerCall: 1n * UNIT,
          expiryLedger: 999,
        }),
      (err) => err.code === VaultError.InvalidExpiry
    );
  });
});
