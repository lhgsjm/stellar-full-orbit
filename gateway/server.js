import { createPayments } from "./lib/payments.js";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PolicyEngine, UNIT, VaultError, VaultRuleError } from "./lib/policy-engine.js";
import { getTestnetStatus } from "./lib/stellar-rpc.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 3000);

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
    output: "Sample research result: three providers offer summaries.",
  },
  "deep-audit": {
    name: "Deep Security Audit (Over Cap)",
    provider: "GPROVIDER_AUDITOR",
    cost: 12_000_000n,
    output: "Sample audit output for the simulator.",
  },
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req, capture) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 64_000) {
      req.resume();
      throw new RangeError("Payload too large");
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  capture?.(raw);
  let body;
  try {
    body = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(raw));
  } catch {
    throw new SyntaxError("Invalid JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new TypeError("Expected JSON object");
  if ("agent" in body && (typeof body.agent !== "string" || !body.agent.trim())) {
    throw new TypeError("Expected agent identifier");
  }
  return body;
}

function serveStatic(res, filePath) {
  if (!["index.html", "style.css", "app.js"].includes(filePath)) {
    res.writeHead(404);
    return res.end("Not found");
  }
  const fullPath = path.join(PUBLIC_DIR, filePath);
  const ext = path.extname(fullPath);
  const mime =
    ext === ".html" ? "text/html; charset=utf-8" :
    ext === ".css" ? "text/css; charset=utf-8" :
    ext === ".js" ? "application/javascript; charset=utf-8" :
    "application/octet-stream";
  res.writeHead(200, { "Content-Type": mime });
  fs.createReadStream(fullPath).on("error", () => res.destroy()).pipe(res);
}

export function createGateway({ signed = false } = {}) {
  const { pay, sign } = createPayments(signed);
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
  return { sign, server: http.createServer(handler.bind(null, engine, pay)) };

}

async function handler(engine, pay, req, res) {
  let pathname;
  try {
    pathname = new URL(req.url, "http://localhost").pathname;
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
      const ledger = engine.advanceLedger(body.delta === undefined ? 100 : body.delta);
      return sendJson(res, 200, { currentLedger: ledger });
    }

    if (req.method === "POST" && pathname.startsWith("/api/demo/")) {
      const toolId = pathname.replace("/api/demo/", "");
      const tool = Object.hasOwn(DEMO_TOOLS, toolId) && DEMO_TOOLS[toolId];
      if (!tool) return sendJson(res, 404, { error: "Unknown demo tool" });

      let raw;
      const body = await readJsonBody(req, bytes => { raw = bytes; });
      const [status, result] = pay(req, raw, () => ({
        ...engine.spend({
          agent: body.agent || "GAGENT_RESEARCH_BOT_DEMO",
          provider: tool.provider,
          amount: tool.cost,
          memo: `demo:${toolId}`,
        }),
        toolOutput: tool.output,
      }));
      return sendJson(res, status, result);
    }

    if (req.method === "GET") {
      return serveStatic(res, pathname === "/" ? "index.html" : pathname.slice(1));
    }

    return sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    if (err instanceof VaultRuleError) {
      const status = err.code === VaultError.Unauthorized ? 403
        : err.code === VaultError.PolicyNotFound ? 404
        : pathname.startsWith("/api/demo/") ? 402 : 400;
      return sendJson(res, status, {
        error: err.code,
        message: err.message,
      });
    }
    if (err instanceof RangeError && err.message === "Payload too large") {
      res.setHeader("Connection", "close");
      return sendJson(res, 413, { error: "PayloadTooLarge", message: err.message });
    }
    return sendJson(res, 400, { error: "BadRequest", message: err.message });
  }
}

export const { server } = createGateway();

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`AgentMeter local simulator running at http://127.0.0.1:${server.address().port}`);
  });
}
