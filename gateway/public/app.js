const UNIT = 10_000_000;
let currentAgent = "GAGENT_RESEARCH_BOT_DEMO";
let currentPaused = false;

const el = (id) => document.getElementById(id);

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json();
  return { ok: res.ok, status: res.status, data };
}

function showCallOutput(message, isError = false) {
  const box = el("callOutput");
  box.textContent = message;
  box.className = `call-output ${isError ? "err" : "ok"}`;
}

function render(state) {
  el("ledgerPill").textContent = `Ledger: ${state.currentLedger.toLocaleString()}`;
  const policy = state.policies.find((p) => p.agent === currentAgent) || state.policies[0];
  if (!policy) return;

  currentAgent = policy.agent;
  currentPaused = policy.paused;

  const statusPill = el("policyStatusPill");
  if (policy.expired) {
    statusPill.textContent = "EXPIRED";
    statusPill.className = "pill pill-expired";
  } else if (policy.paused) {
    statusPill.textContent = "PAUSED";
    statusPill.className = "pill pill-paused";
  } else {
    statusPill.textContent = "ACTIVE";
    statusPill.className = "pill";
  }

  el("btnPause").textContent = policy.paused ? "Resume Policy" : "Pause Policy";

  el("policyBody").innerHTML = `
    <div class="metric">
      <div class="metric-label">Remaining Budget</div>
      <div class="metric-value">${policy.remainingDisplay} <small>${policy.token}</small></div>
    </div>
    <div class="metric">
      <div class="metric-label">Total Spent / Budget</div>
      <div class="metric-value">${policy.spentDisplay} / ${policy.budgetDisplay}</div>
    </div>
    <div class="metric">
      <div class="metric-label">Per-Call Cap</div>
      <div class="metric-value">${policy.maxPerCallDisplay}</div>
    </div>
    <div class="metric">
      <div class="metric-label">Expiry Ledger</div>
      <div class="metric-value">${policy.expiryLedger.toLocaleString()}</div>
    </div>
  `;

  const budgetNum = Number(policy.budget);
  const spentNum = Number(policy.spent);
  const pct = budgetNum > 0 ? Math.min(100, (spentNum / budgetNum) * 100) : 0;
  el("budgetBar").style.width = `${pct}%`;

  el("toolsList").innerHTML = state.tools
    .map(
      (t) => `
      <div class="tool-item">
        <div>
          <div class="tool-name">${t.name}</div>
          <div class="tool-meta">${t.costDisplay} USDC-TESTNET · ${t.provider}</div>
        </div>
        <button class="btn btn-primary" data-tool="${t.id}">Call Tool</button>
      </div>`
    )
    .join("");

  document.querySelectorAll("[data-tool]").forEach((btn) => {
    btn.addEventListener("click", () => runTool(btn.dataset.tool));
  });

  el("receiptCountTag").textContent = `${state.receipts.length} receipt${state.receipts.length === 1 ? "" : "s"}`;
  if (state.receipts.length === 0) {
    el("receiptsBody").innerHTML =
      `<tr><td colspan="6" class="empty">No receipts yet. Run a metered tool call above.</td></tr>`;
  } else {
    el("receiptsBody").innerHTML = state.receipts
      .map(
        (r) => `
        <tr>
          <td>#${r.id}</td>
          <td><code>${r.memo}</code></td>
          <td>${r.provider}</td>
          <td>${r.amountDisplay}</td>
          <td>${r.remainingDisplay}</td>
          <td>${r.ledger.toLocaleString()}</td>
        </tr>`
      )
      .join("");
  }
}

async function refresh() {
  const { ok, data } = await api("/api/state");
  if (ok) render(data);
}

async function checkTestnet() {
  const pill = el("testnetPill");
  const { data } = await api("/api/testnet/status");
  if (data.connected) {
    pill.textContent = `Testnet RPC: Ledger ${data.latestLedger} (P${data.protocolVersion})`;
    pill.className = "pill";
  } else {
    pill.textContent = `Testnet RPC: Offline (${data.error || "unreachable"})`;
    pill.className = "pill pill-muted";
  }
}

async function runTool(toolId) {
  const { ok, status, data } = await api(`/api/demo/${toolId}`, {
    method: "POST",
    body: JSON.stringify({ agent: currentAgent }),
  });
  if (ok) {
    showCallOutput(
      `Receipt #${data.receipt.id} · Charged ${data.receipt.amountDisplay} · Output: ${data.toolOutput}`,
      false
    );
  } else {
    showCallOutput(`HTTP ${status} (${data.error}): ${data.message}`, true);
  }
  await refresh();
}

el("btnPause").addEventListener("click", async () => {
  const { ok, data } = await api("/api/policies/pause", {
    method: "POST",
    body: JSON.stringify({ agent: currentAgent, paused: !currentPaused }),
  });
  if (ok) showCallOutput(`Policy ${data.policy.paused ? "paused" : "resumed"}.`, false);
  await refresh();
});

el("btnTopUp").addEventListener("click", async () => {
  const { ok, data } = await api("/api/policies/top-up", {
    method: "POST",
    body: JSON.stringify({ agent: currentAgent, amount: String(2 * UNIT) }),
  });
  if (ok) showCallOutput(`Topped up +2.00. New budget: ${data.policy.budgetDisplay}.`, false);
  await refresh();
});

el("btnRaiseCap").addEventListener("click", async () => {
  const { ok, data } = await api("/api/policies/cap", {
    method: "POST",
    body: JSON.stringify({ agent: currentAgent, maxPerCall: String(Math.round(1.5 * UNIT)) }),
  });
  if (ok) showCallOutput(`Per-call cap updated to ${data.policy.maxPerCallDisplay}.`, false);
  else showCallOutput(data.message || data.error, true);
  await refresh();
});

el("btnAdvanceLedger").addEventListener("click", async () => {
  const { ok, data } = await api("/api/ledger/advance", {
    method: "POST",
    body: JSON.stringify({ delta: 1000 }),
  });
  if (ok) showCallOutput(`Simulated ledger advanced to ${data.currentLedger.toLocaleString()}.`, false);
  await refresh();
});

el("btnWithdraw").addEventListener("click", async () => {
  const { ok, data } = await api("/api/policies/withdraw", {
    method: "POST",
    body: JSON.stringify({ agent: currentAgent }),
  });
  if (ok) showCallOutput(`Reclaimed ${data.reclaimedDisplay} unspent funds. Policy paused.`, false);
  else showCallOutput(data.message || data.error, true);
  await refresh();
});

refresh();
checkTestnet();
