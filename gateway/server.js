import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PolicyEngine, UNIT, VaultError, VaultRuleError } from "./lib/policy-engine.js";
import { getTestnetStatus } from "./lib/stellar-rpc.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 3000);

const engine = new PolicyEngine({ currentLedger: 1_000_000 });

engine.createPolicy({
  owner: "GOWNER_SIMULATOR_DEMO_ACCOUNT",
  agent: "GAGENT_RESEARCH_BOT_DEMO",
  token: "USDC-TESTNET",
  budget: 5n * UNIT,
  maxPerCall: 1n * UNIT,
  expiryLedger: 1_050_000,
  label: "Research Agent (Demo)",
});

const DEMO_TOOLS = {
  summarize: {
    name: "Summarize Document",
    provider: "GPROVIDER_SUMMARIZER",
    cost: 1_500_000n,
    output: "Key takeaway: Pre-funded Soroban vaults bound AI agent spending with per-call caps and instant owner revocation.",
  },
  research: {
    name: "Market Research Call",
    provider: "GPROVIDER_RESEARCH",
    cost: 4_000_000n,
    output: "Verified 3 comparable endpoints; median micropayment latency on Stellar testnet is ~5 seconds (1 ledger).",
  },
  "deep-audit": {
    name: "Deep Security Audit (Over Cap)",
    provider: "GPROVIDER_AUDITOR",
    cost: 12_000_000n,
    output: "Full contract audit completed.",
  },
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 64_000) {
        req.destroy();
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function serveStatic(res, filePath) {
  const safePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, "");
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath)) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const ext = path.extname(fullPath);
  const mime =
    ext === ".html" ? "text/html; charset=utf-8" :
    ext === ".css" ? "text/css; charset=utf-8" :
    ext === ".js" ? "application/javascript; charset=utf-8" :
    "application/octet-stream";
  res.writeHead(200, { "Content-Type": mime });
  fs.createReadStream(fullPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  try {
    if (req.method === "GET" && pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, mode: "local-simulator", ledger: engine.currentLedger });
    }

    if (req.method === "GET" && pathname === "/api/testnet/status") {
      const status = await getTestnetStatus();
      return sendJson(res, 200, status);
    }

    if (req.method === "GET" && pathname === "/api/state") {
      return sendJson(res, 200, {
        currentLedger: engine.currentLedger,
        policies: engine.listPolicies(),
        receipts: engine.receipts,
        events: engine.events,
        contractId: process.env.STELLAR_CONTRACT_ID || null,
        tools: Object.entries(DEMO_TOOLS).map(([id, t]) => ({
          id,
          name: t.name,
          provider: t.provider,
          cost: t.cost.toString(),
          costDisplay: (Number(t.cost) / Number(UNIT)).toFixed(2),
        })),
      });
    }

    if (req.method === "POST" && pathname === "/api/policies") {
      const body = await readJsonBody(req);
      const policy = engine.createPolicy(body);
      return sendJson(res, 201, { policy });
    }

    if (req.method === "POST" && pathname === "/api/policies/renew") {
      const body = await readJsonBody(req);
      const policy = engine.renewPolicy(body.agent, body.newExpiryLedger, { caller: body.caller });
      return sendJson(res, 200, { policy });
    }

    if (req.method === "POST" && pathname === "/api/policies/close") {
      const body = await readJsonBody(req);
      const result = engine.closePolicy(body.agent, { caller: body.caller });
      return sendJson(res, 200, result);
    }

    if (req.method === "POST" && pathname === "/api/policies/pause") {
      const body = await readJsonBody(req);
      const policy = engine.setPaused(body.agent, body.paused, { caller: body.caller });
      return sendJson(res, 200, { policy });
    }

    if (req.method === "POST" && pathname === "/api/policies/top-up") {
      const body = await readJsonBody(req);
      const policy = engine.topUp(body.agent, body.amount, { caller: body.caller });
      return sendJson(res, 200, { policy });
    }

    if (req.method === "POST" && pathname === "/api/policies/cap") {
      const body = await readJsonBody(req);
      const policy = engine.updateCap(body.agent, body.maxPerCall, { caller: body.caller });
      return sendJson(res, 200, { policy });
    }

    if (req.method === "POST" && pathname === "/api/policies/withdraw") {
      const body = await readJsonBody(req);
      const result = engine.withdrawUnused(body.agent, { caller: body.caller });
      return sendJson(res, 200, result);
    }

    if (req.method === "POST" && pathname === "/api/ledger/advance") {
      const body = await readJsonBody(req);
      const ledger = engine.advanceLedger(body.delta ?? 100);
      return sendJson(res, 200, { currentLedger: ledger });
    }

    if (req.method === "POST" && pathname.startsWith("/api/demo/")) {
      const toolId = pathname.replace("/api/demo/", "");
      const tool = DEMO_TOOLS[toolId];
      if (!tool) return sendJson(res, 404, { error: "Unknown demo tool" });

      const body = await readJsonBody(req);
      const agent = body.agent || "GAGENT_RESEARCH_BOT_DEMO";
      const result = engine.spend({
        agent,
        provider: tool.provider,
        amount: tool.cost,
        memo: `demo:${toolId}`,
      });
      return sendJson(res, 200, {
        ...result,
        toolOutput: tool.output,
      });
    }

    if (req.method === "GET") {
      return serveStatic(res, pathname === "/" ? "index.html" : pathname.slice(1));
    }

    return sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    if (err instanceof VaultRuleError) {
      const status = err.code === VaultError.Unauthorized ? 403 : 402;
      return sendJson(res, status, {
        error: err.code,
        message: err.message,
      });
    }
    return sendJson(res, 400, { error: "BadRequest", message: err.message });
  }
});

server.listen(PORT, () => {
  console.log(`AgentMeter demo gateway running at http://localhost:${PORT}`);
  console.log(`Mode: local deterministic mirror of AgentQuotaVault (no secret keys loaded)`);
});
