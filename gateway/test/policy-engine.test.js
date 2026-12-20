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
    engine.setPaused("GAGENT_DEMO", true, {caller:"GOWNER_DEMO"});
    assert.throws(
      () => engine.spend({ agent: "GAGENT_DEMO", provider: "GP", amount: 1_000_000n, memo: "x" }),
      (err) => err instanceof VaultRuleError && err.code === VaultError.PolicyPaused
    );

    engine.setPaused("GAGENT_DEMO", false, {caller:"GOWNER_DEMO"});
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
    engine.topUp("GAGENT_DEMO", 2n * UNIT, {caller:"GOWNER_DEMO"});
    engine.updateCap("GAGENT_DEMO", 2n * UNIT, {caller:"GOWNER_DEMO"});
    engine.spend({ agent: "GAGENT_DEMO", provider: "GP", amount: 2n * UNIT, memo: "batch" });

    const out = engine.withdrawUnused("GAGENT_DEMO", {caller:"GOWNER_DEMO"});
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

  describe("P1 Regression: Renewal & Close Lifecycle (R01-R11)", () => {
    it("R01: owner can renew before expiry", () => {
      const engine = createSeededEngine();
      const renewed = engine.renewPolicy("GAGENT_DEMO", 3_000, { caller: "GOWNER_DEMO" });
      assert.equal(renewed.expiryLedger, 3_000);
      assert.equal(renewed.expired, false);
    });

    it("R02: owner can renew after expiry and restore spending", () => {
      const engine = createSeededEngine();
      engine.setLedger(2_500);
      assert.throws(
        () => engine.spend({ agent: "GAGENT_DEMO", provider: "GP", amount: 1_000_000n, memo: "expired" }),
        (err) => err.code === VaultError.PolicyExpired
      );

      engine.renewPolicy("GAGENT_DEMO", 3_500, { caller: "GOWNER_DEMO" });
      const { receipt } = engine.spend({ agent: "GAGENT_DEMO", provider: "GP", amount: 1_000_000n, memo: "after-renew" });
      assert.equal(receipt.id, 1);
    });

    it("R03: non-owner cannot renew policy", () => {
      const engine = createSeededEngine();
      assert.throws(
        () => engine.renewPolicy("GAGENT_DEMO", 3_000, { caller: "GATTACKER" }),
        (err) => err.code === VaultError.Unauthorized
      );
      assert.equal(engine.getPolicy("GAGENT_DEMO").expiryLedger, 2_000);
    });

    it("R04 & R05: rejects new expiry <= current ledger or <= old expiry", () => {
      const engine = createSeededEngine();
      assert.throws(
        () => engine.renewPolicy("GAGENT_DEMO", 1_000, { caller: "GOWNER_DEMO" }),
        (err) => err.code === VaultError.InvalidExpiry
      );
      assert.throws(
        () => engine.renewPolicy("GAGENT_DEMO", 1_999, { caller: "GOWNER_DEMO" }),
        (err) => err.code === VaultError.ExpiryNotExtended
      );
      assert.throws(
        () => engine.renewPolicy("GAGENT_DEMO", 2_000, { caller: "GOWNER_DEMO" }),
        (err) => err.code === VaultError.ExpiryNotExtended
      );
    });

    it("R06 & R11: renew does not reset spent or restore exhausted budget", () => {
      const engine = new PolicyEngine({ currentLedger: 1_000 });
      engine.createPolicy({
        owner: "GO",
        agent: "GA",
        budget: 1n * UNIT,
        maxPerCall: 1n * UNIT,
        expiryLedger: 2_000,
      });
      engine.spend({ agent: "GA", provider: "GP", amount: 1n * UNIT, memo: "drain" });
      engine.setLedger(2_500);

      const renewed = engine.renewPolicy("GA", 3_000, { caller: "GO" });
      assert.equal(renewed.spent, (1n * UNIT).toString());
      assert.equal(renewed.remaining, "0");
      assert.throws(
        () => engine.spend({ agent: "GA", provider: "GP", amount: 1n, memo: "over" }),
        (err) => err.code === VaultError.BudgetExceeded
      );
    });

    it("R07, R08, R09, R10: close requires zero balance, releases slot, allows recreate, double close fails", () => {
      const engine = createSeededEngine();
      // R07: cannot close with non-zero balance
      assert.throws(
        () => engine.closePolicy("GAGENT_DEMO", { caller: "GOWNER_DEMO" }),
        (err) => err.code === VaultError.NonZeroBalance
      );
      assert.equal(engine.getPolicy("GAGENT_DEMO").remainingDisplay, "5");

      // R08: withdraw unused then close
      engine.withdrawUnused("GAGENT_DEMO", { caller: "GOWNER_DEMO" });
      const closed = engine.closePolicy("GAGENT_DEMO", { caller: "GOWNER_DEMO" });
      assert.equal(closed.closed, true);

      // R10: duplicate close returns PolicyNotFound
      assert.throws(
        () => engine.closePolicy("GAGENT_DEMO", { caller: "GOWNER_DEMO" }),
        (err) => err.code === VaultError.PolicyNotFound
      );

      // R09: recreate after close with fresh dual authorization
      const recreated = engine.createPolicy({
        owner: "GOWNER_NEW",
        agent: "GAGENT_DEMO",
        budget: 2n * UNIT,
        maxPerCall: 500_000n,
        expiryLedger: 5_000,
        ownerAuthorized: true,
        agentAuthorized: true,
      });
      assert.equal(recreated.owner, "GOWNER_NEW");
      assert.equal(recreated.spent, "0");
    });
  });

  describe("P1 Regression: Dual Authorization (A01-A11)", () => {
    it("A01-A04: requires both owner and agent authorization on create", () => {
      const engine = new PolicyEngine({ currentLedger: 1_000 });
      assert.throws(
        () =>
          engine.createPolicy({
            owner: "GO",
            agent: "GA",
            budget: 1n * UNIT,
            maxPerCall: 1n * UNIT,
            expiryLedger: 2_000,
            ownerAuthorized: true,
            agentAuthorized: false,
          }),
        (err) => err.code === VaultError.Unauthorized
      );
      assert.throws(
        () =>
          engine.createPolicy({
            owner: "GO",
            agent: "GA",
            budget: 1n * UNIT,
            maxPerCall: 1n * UNIT,
            expiryLedger: 2_000,
            ownerAuthorized: false,
            agentAuthorized: true,
          }),
        (err) => err.code === VaultError.Unauthorized
      );
      assert.throws(
        () =>
          engine.createPolicy({
            owner: "GO",
            agent: "GA",
            budget: 1n * UNIT,
            maxPerCall: 1n * UNIT,
            expiryLedger: 2_000,
            ownerAuthorized: false,
            agentAuthorized: false,
          }),
        (err) => err.code === VaultError.Unauthorized
      );
      assert.equal(engine.listPolicies().length, 0);

      const ok = engine.createPolicy({
        owner: "GO",
        agent: "GA",
        budget: 1n * UNIT,
        maxPerCall: 1n * UNIT,
        expiryLedger: 2_000,
        ownerAuthorized: true,
        agentAuthorized: true,
      });
      assert.equal(ok.owner, "GO");
    });

    it("A06 & A07: prevents duplicate or cross-owner binding of an active agent", () => {
      const engine = createSeededEngine();
      assert.throws(
        () =>
          engine.createPolicy({
            owner: "GOWNER_OTHER",
            agent: "GAGENT_DEMO",
            budget: 1n * UNIT,
            maxPerCall: 1n * UNIT,
            expiryLedger: 3_000,
            ownerAuthorized: true,
            agentAuthorized: true,
          }),
        (err) => err.code === VaultError.PolicyAlreadyExists
      );
      assert.equal(engine.getPolicy("GAGENT_DEMO").owner, "GOWNER_DEMO");
    });

    it("A09 & A10: re-binding after close requires new agent auth", () => {
      const engine = createSeededEngine();
      engine.withdrawUnused("GAGENT_DEMO", { caller: "GOWNER_DEMO" });
      engine.closePolicy("GAGENT_DEMO", { caller: "GOWNER_DEMO" });

      assert.throws(
        () =>
          engine.createPolicy({
            owner: "GOWNER_B",
            agent: "GAGENT_DEMO",
            budget: 1n * UNIT,
            maxPerCall: 1n * UNIT,
            expiryLedger: 3_000,
            ownerAuthorized: true,
            agentAuthorized: false,
          }),
        (err) => err.code === VaultError.Unauthorized
      );

      const rebound = engine.createPolicy({
        owner: "GOWNER_B",
        agent: "GAGENT_DEMO",
        budget: 1n * UNIT,
        maxPerCall: 1n * UNIT,
        expiryLedger: 3_000,
        ownerAuthorized: true,
        agentAuthorized: true,
      });
      assert.equal(rebound.owner, "GOWNER_B");
    });
  });

  describe("Combined Lifecycle Scenarios", () => {
    it("Scenario 1: complete lifecycle across Owner A and Owner B", () => {
      const engine = new PolicyEngine({ currentLedger: 1_000 });
      engine.createPolicy({
        owner: "OWNER_A",
        agent: "AGENT_X",
        budget: 1_000n,
        maxPerCall: 500n,
        expiryLedger: 2_000,
        ownerAuthorized: true,
        agentAuthorized: true,
      });
      engine.spend({ agent: "AGENT_X", provider: "P1", amount: 300n, memo: "s1" });
      assert.equal(engine.getRemaining("AGENT_X"), 700n);

      engine.setLedger(2_001);
      assert.throws(
        () => engine.spend({ agent: "AGENT_X", provider: "P1", amount: 100n, memo: "s2" }),
        (err) => err.code === VaultError.PolicyExpired
      );

      const renewed = engine.renewPolicy("AGENT_X", 3_000, { caller: "OWNER_A" });
      assert.equal(renewed.remaining, "700");
      assert.equal(renewed.spent, "300");

      engine.spend({ agent: "AGENT_X", provider: "P1", amount: 200n, memo: "s3" });
      assert.equal(engine.getRemaining("AGENT_X"), 500n);

      const wd = engine.withdrawUnused("AGENT_X", { caller: "OWNER_A" });
      assert.equal(wd.reclaimed, "500");
      engine.closePolicy("AGENT_X", { caller: "OWNER_A" });

      const p2 = engine.createPolicy({
        owner: "OWNER_B",
        agent: "AGENT_X",
        budget: 2_000n,
        maxPerCall: 1_000n,
        expiryLedger: 5_000,
        ownerAuthorized: true,
        agentAuthorized: true,
      });
      assert.equal(p2.owner, "OWNER_B");
      assert.equal(p2.spent, "0");
      assert.equal(p2.remaining, "2000");

      // Owner A cannot manage Owner B's policy
      assert.throws(
        () => engine.renewPolicy("AGENT_X", 6_000, { caller: "OWNER_A" }),
        (err) => err.code === VaultError.Unauthorized
      );
    });

    it("Scenario 2: ownership protection during policy expiry", () => {
      const engine = new PolicyEngine({ currentLedger: 1_000 });
      engine.createPolicy({
        owner: "OWNER_A",
        agent: "AGENT_X",
        budget: 1_000n,
        maxPerCall: 500n,
        expiryLedger: 2_000,
      });
      engine.setLedger(2_500);

      // Owner B cannot rebind, withdraw, or renew
      assert.throws(
        () =>
          engine.createPolicy({
            owner: "OWNER_B",
            agent: "AGENT_X",
            budget: 1_000n,
            maxPerCall: 500n,
            expiryLedger: 4_000,
          }),
        (err) => err.code === VaultError.PolicyAlreadyExists
      );
      assert.throws(
        () => engine.withdrawUnused("AGENT_X", { caller: "OWNER_B" }),
        (err) => err.code === VaultError.Unauthorized
      );
      assert.throws(
        () => engine.renewPolicy("AGENT_X", 4_000, { caller: "OWNER_B" }),
        (err) => err.code === VaultError.Unauthorized
      );

      // Owner A safely withdraws and closes
      engine.withdrawUnused("AGENT_X", { caller: "OWNER_A" });
      engine.closePolicy("AGENT_X", { caller: "OWNER_A" });

      // Owner B unilateral bind rejected; dual auth succeeds
      assert.throws(
        () =>
          engine.createPolicy({
            owner: "OWNER_B",
            agent: "AGENT_X",
            budget: 1_000n,
            maxPerCall: 500n,
            expiryLedger: 4_000,
            ownerAuthorized: true,
            agentAuthorized: false,
          }),
        (err) => err.code === VaultError.Unauthorized
      );
      const rebound = engine.createPolicy({
        owner: "OWNER_B",
        agent: "AGENT_X",
        budget: 1_000n,
        maxPerCall: 500n,
        expiryLedger: 4_000,
        ownerAuthorized: true,
        agentAuthorized: true,
      });
      assert.equal(rebound.owner, "OWNER_B");
    });
  });
});
