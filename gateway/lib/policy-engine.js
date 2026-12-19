/**
 * Deterministic JavaScript mirror of contracts/agent-quota-vault/src/lib.rs.
 * Uses BigInt for Stellar 7-decimal (stroop) arithmetic so judges can run and
 * test the exact policy rules locally without installing Rust/Cargo.
 */

export const DECIMALS = 7;
export const UNIT = 10_000_000n;

export const VaultError = Object.freeze({
  PolicyAlreadyExists: "PolicyAlreadyExists",
  PolicyNotFound: "PolicyNotFound",
  PolicyPaused: "PolicyPaused",
  PolicyExpired: "PolicyExpired",
  InvalidAmount: "InvalidAmount",
  InvalidCap: "InvalidCap",
  InvalidExpiry: "InvalidExpiry",
  PerCallCapExceeded: "PerCallCapExceeded",
  BudgetExceeded: "BudgetExceeded",
  NoRemainingBudget: "NoRemainingBudget",
  ExpiryNotExtended: "ExpiryNotExtended",
  NonZeroBalance: "NonZeroBalance",
  Unauthorized: "Unauthorized",
});

export class VaultRuleError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "VaultRuleError";
    this.code = code;
  }
}

export function toBigIntAmount(value) {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    return BigInt(value.trim());
  }
  throw new VaultRuleError(VaultError.InvalidAmount, "Amount must be an integer stroop value");
}

export function formatUnits(stroops) {
  const n = BigInt(stroops);
  const whole = n / UNIT;
  const frac = (n % UNIT).toString().padStart(DECIMALS, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export class PolicyEngine {
  constructor({ currentLedger = 1_000_000 } = {}) {
    this.currentLedger = Number(currentLedger);
    this.policies = new Map();
    this.receipts = [];
    this.receiptCounter = 0;
    this.events = [];
  }

  setLedger(ledger) {
    this.currentLedger = Number(ledger);
  }

  advanceLedger(delta = 1) {
    this.currentLedger += Number(delta);
    return this.currentLedger;
  }

  recordEvent(type, payload) {
    this.events.unshift({
      type,
      ledger: this.currentLedger,
      timestamp: new Date().toISOString(),
      ...payload,
    });
    if (this.events.length > 200) this.events.pop();
  }

  assertOwner(policy, caller) {
    if (caller !== undefined && caller !== policy.owner) {
      throw new VaultRuleError(VaultError.Unauthorized, `Caller ${caller} is not the policy owner`);
    }
  }

  createPolicy({
    owner,
    agent,
    token = "USDC-TESTNET",
    budget,
    maxPerCall,
    expiryLedger,
    label = "",
    ownerAuthorized = true,
    agentAuthorized = true,
  }) {
    if (!owner || !agent) {
      throw new VaultRuleError(VaultError.InvalidAmount, "owner and agent are required");
    }
    // Dual authorization: mirrors owner.require_auth() + agent.require_auth()
    if (!ownerAuthorized) {
      throw new VaultRuleError(VaultError.Unauthorized, "Owner authorization is required");
    }
    if (!agentAuthorized) {
      throw new VaultRuleError(VaultError.Unauthorized, "Agent authorization is required");
    }
    if (this.policies.has(agent)) {
      throw new VaultRuleError(VaultError.PolicyAlreadyExists, `Policy already exists for ${agent}`);
    }

    const budgetBI = toBigIntAmount(budget);
    const capBI = toBigIntAmount(maxPerCall);
    const expiry = Number(expiryLedger);

    if (budgetBI <= 0n) {
      throw new VaultRuleError(VaultError.InvalidAmount, "Budget must be positive");
    }
    if (capBI <= 0n || capBI > budgetBI) {
      throw new VaultRuleError(VaultError.InvalidCap, "maxPerCall must be in (0, budget]");
    }
    if (!Number.isInteger(expiry) || expiry <= this.currentLedger) {
      throw new VaultRuleError(VaultError.InvalidExpiry, "expiryLedger must be in the future");
    }

    const policy = {
      owner,
      agent,
      token,
      budget: budgetBI,
      spent: 0n,
      maxPerCall: capBI,
      expiryLedger: expiry,
      paused: false,
      callCount: 0,
      label: String(label || "").slice(0, 64),
    };
    this.policies.set(agent, policy);
    this.recordEvent("PolicyCreated", {
      owner,
      agent,
      token,
      budget: budgetBI.toString(),
      maxPerCall: capBI.toString(),
      expiryLedger: expiry,
    });
    return this.serializePolicy(policy);
  }

  renewPolicy(agent, newExpiryLedger, { caller } = {}) {
    const policy = this.getPolicyRaw(agent);
    this.assertOwner(policy, caller);

    const newExpiry = Number(newExpiryLedger);
    if (!Number.isInteger(newExpiry) || newExpiry <= this.currentLedger) {
      throw new VaultRuleError(VaultError.InvalidExpiry, "newExpiryLedger must be in the future");
    }
    if (newExpiry <= policy.expiryLedger) {
      throw new VaultRuleError(
        VaultError.ExpiryNotExtended,
        `newExpiryLedger (${newExpiry}) must be greater than current expiryLedger (${policy.expiryLedger})`
      );
    }

    const oldExpiry = policy.expiryLedger;
    policy.expiryLedger = newExpiry;
    this.recordEvent("PolicyRenewed", {
      agent,
      oldExpiryLedger: oldExpiry,
      newExpiryLedger: newExpiry,
    });
    return this.serializePolicy(policy);
  }

  closePolicy(agent, { caller } = {}) {
    const policy = this.getPolicyRaw(agent);
    this.assertOwner(policy, caller);

    const remaining = policy.budget - policy.spent;
    if (remaining !== 0n) {
      throw new VaultRuleError(
        VaultError.NonZeroBalance,
        `Cannot close policy with remaining balance ${formatUnits(remaining)}`
      );
    }

    this.policies.delete(agent);
    this.recordEvent("PolicyClosed", {
      owner: policy.owner,
      agent,
    });
    return { closed: true, owner: policy.owner, agent };
  }

  getPolicyRaw(agent) {
    const policy = this.policies.get(agent);
    if (!policy) {
      throw new VaultRuleError(VaultError.PolicyNotFound, `Policy not found for ${agent}`);
    }
    return policy;
  }

  getPolicy(agent) {
    return this.serializePolicy(this.getPolicyRaw(agent));
  }

  listPolicies() {
    return Array.from(this.policies.values()).map((p) => this.serializePolicy(p));
  }

  getRemaining(agent) {
    const policy = this.getPolicyRaw(agent);
    return policy.budget - policy.spent;
  }

  topUp(agent, amount, { caller } = {}) {
    const amountBI = toBigIntAmount(amount);
    if (amountBI <= 0n) {
      throw new VaultRuleError(VaultError.InvalidAmount, "Top-up amount must be positive");
    }
    const policy = this.getPolicyRaw(agent);
    this.assertOwner(policy, caller);
    policy.budget += amountBI;
    return this.serializePolicy(policy);
  }

  setPaused(agent, paused, { caller } = {}) {
    const policy = this.getPolicyRaw(agent);
    this.assertOwner(policy, caller);
    policy.paused = Boolean(paused);
    return this.serializePolicy(policy);
  }

  updateCap(agent, newMaxPerCall, { caller } = {}) {
    const policy = this.getPolicyRaw(agent);
    this.assertOwner(policy, caller);
    const capBI = toBigIntAmount(newMaxPerCall);
    if (capBI <= 0n || capBI > policy.budget) {
      throw new VaultRuleError(VaultError.InvalidCap, "newMaxPerCall must be in (0, budget]");
    }
    policy.maxPerCall = capBI;
    return this.serializePolicy(policy);
  }

  spend({ agent, provider, amount, memo = "" }) {
    const amountBI = toBigIntAmount(amount);
    if (amountBI <= 0n) {
      throw new VaultRuleError(VaultError.InvalidAmount, "Spend amount must be positive");
    }

    const policy = this.getPolicyRaw(agent);
    if (policy.paused) {
      throw new VaultRuleError(VaultError.PolicyPaused, "Policy is currently paused");
    }
    if (this.currentLedger > policy.expiryLedger) {
      throw new VaultRuleError(VaultError.PolicyExpired, "Policy has expired");
    }
    if (amountBI > policy.maxPerCall) {
      throw new VaultRuleError(
        VaultError.PerCallCapExceeded,
        `Requested ${formatUnits(amountBI)} exceeds per-call cap ${formatUnits(policy.maxPerCall)}`
      );
    }
    if (policy.spent + amountBI > policy.budget) {
      throw new VaultRuleError(
        VaultError.BudgetExceeded,
        `Requested ${formatUnits(amountBI)} exceeds remaining budget ${formatUnits(policy.budget - policy.spent)}`
      );
    }

    policy.spent += amountBI;
    policy.callCount += 1;
    this.receiptCounter += 1;

    const receipt = {
      id: this.receiptCounter,
      agent,
      provider,
      token: policy.token,
      amount: amountBI.toString(),
      amountDisplay: formatUnits(amountBI),
      remainingDisplay: formatUnits(policy.budget - policy.spent),
      ledger: this.currentLedger,
      memo: String(memo || "").slice(0, 128),
      timestamp: new Date().toISOString(),
    };
    this.receipts.unshift(receipt);
    if (this.receipts.length > 200) this.receipts.pop();

    return {
      receipt,
      policy: this.serializePolicy(policy),
    };
  }

  withdrawUnused(agent, { caller } = {}) {
    const policy = this.getPolicyRaw(agent);
    this.assertOwner(policy, caller);
    const remaining = policy.budget - policy.spent;
    if (remaining <= 0n) {
      throw new VaultRuleError(VaultError.NoRemainingBudget, "No unspent budget to reclaim");
    }
    policy.budget = policy.spent;
    policy.paused = true;
    return {
      reclaimed: remaining.toString(),
      reclaimedDisplay: formatUnits(remaining),
      policy: this.serializePolicy(policy),
    };
  }

  serializePolicy(policy) {
    const remaining = policy.budget - policy.spent;
    return {
      owner: policy.owner,
      agent: policy.agent,
      token: policy.token,
      budget: policy.budget.toString(),
      spent: policy.spent.toString(),
      remaining: remaining.toString(),
      maxPerCall: policy.maxPerCall.toString(),
      budgetDisplay: formatUnits(policy.budget),
      spentDisplay: formatUnits(policy.spent),
      remainingDisplay: formatUnits(remaining),
      maxPerCallDisplay: formatUnits(policy.maxPerCall),
      expiryLedger: policy.expiryLedger,
      expired: this.currentLedger > policy.expiryLedger,
      paused: policy.paused,
      callCount: policy.callCount,
      label: policy.label,
    };
  }
}
