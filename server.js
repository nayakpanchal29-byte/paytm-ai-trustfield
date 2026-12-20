const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { scoreTransaction, inspectMessage } = require("./src/trustshield");
const { createResourceMonitor } = require("./src/resource-monitor");
const { RecoveryStore } = require("./src/recovery-store");
const { getVoiceConfigurationStatus, requestSarvamCall } = require("./src/sarvam-voice");
const { loadEnvironmentFile } = require("./src/environment");

loadEnvironmentFile(__dirname);
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = process.env.TRUSTSHIELD_DATA_DIR || path.join(__dirname, "data");
const monitor = createResourceMonitor({ directory: __dirname });
const recoveryStore = new RecoveryStore(path.join(DATA_DIR, "recovery-cases.json"));
let voiceCallPending = false;
let lastVoiceCallAt = 0;
const VOICE_CALL_COOLDOWN_MS = 60 * 1000;

const demoTransaction = {
  amount: 4999,
  payee: "QuickPower Services",
  isUtility: true,
  newPayee: true,
  message: "URGENT: Pay immediately or your electricity will be disconnected. Verify now: https://electricity-bill-update.com",
};

function sendJson(response, status, data) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(data));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 32 * 1024) {
        reject(Object.assign(new Error("Request body exceeds 32 KB"), { status: 413 }));
        request.destroy();
      }
    });
    request.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(Object.assign(new Error("Request body must be valid JSON"), { status: 400 }));
      }
    });
    request.on("error", reject);
  });
}

function serveStatic(request, response) {
  const pathname = new URL(request.url, `http://${request.headers.host || "localhost"}`).pathname;
  const relative = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^[/\\]+/, "");
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }
  fs.readFile(filePath, (error, content) => {
    if (error) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }
    const contentType = filePath.endsWith(".css") ? "text/css; charset=utf-8"
      : filePath.endsWith(".js") ? "text/javascript; charset=utf-8"
        : "text/html; charset=utf-8";
    response.writeHead(200, {
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    });
    response.end(content);
  });
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    if (request.method === "GET" && url.pathname === "/api/demo") {
      return sendJson(response, 200, { transaction: demoTransaction, risk: scoreTransaction(demoTransaction) });
    }
    if (request.method === "GET" && url.pathname === "/api/voice/status") {
      return sendJson(response, 200, getVoiceConfigurationStatus());
    }
    if (request.method === "POST" && url.pathname === "/api/voice/call") {
      if (voiceCallPending) {
        return sendJson(response, 429, { error: "A Sarvam call request is already in progress." });
      }
      const waitMs = VOICE_CALL_COOLDOWN_MS - (Date.now() - lastVoiceCallAt);
      if (waitMs > 0) {
        response.setHeader("Retry-After", String(Math.ceil(waitMs / 1000)));
        return sendJson(response, 429, { error: "A call was requested recently. Please wait before requesting another." });
      }
      voiceCallPending = true;
      try {
        const result = await requestSarvamCall(await readJson(request));
        lastVoiceCallAt = Date.now();
        return sendJson(response, 202, result);
      } finally {
        voiceCallPending = false;
      }
    }
    if (request.method === "POST" && url.pathname === "/api/score") {
      return sendJson(response, 200, scoreTransaction(await readJson(request)));
    }
    if (request.method === "POST" && url.pathname === "/api/check-message") {
      const body = await readJson(request);
      return sendJson(response, 200, inspectMessage(body.message));
    }
    if (request.method === "POST" && url.pathname === "/api/recovery") {
      return sendJson(response, 201, await recoveryStore.create(await readJson(request)));
    }
    if (request.method === "GET" && url.pathname === "/api/recovery") {
      return sendJson(response, 200, { cases: await recoveryStore.list() });
    }
    const recoveryStep = url.pathname.match(/^\/api\/recovery\/(TS-[0-9a-f-]+)\/steps\/([a-z0-9-]+)$/i);
    if (request.method === "PATCH" && recoveryStep) {
      const body = await readJson(request);
      return sendJson(response, 200, await recoveryStore.updateStep(recoveryStep[1], recoveryStep[2], body.completed));
    }
    const recoveryAcknowledgement = url.pathname.match(/^\/api\/recovery\/(TS-[0-9a-f-]+)\/acknowledgements$/i);
    if (request.method === "POST" && recoveryAcknowledgement) {
      return sendJson(response, 201, await recoveryStore.addAcknowledgement(recoveryAcknowledgement[1], await readJson(request)));
    }
    const recoveryCase = url.pathname.match(/^\/api\/recovery\/(TS-[0-9a-f-]+)$/i);
    if (request.method === "DELETE" && recoveryCase) {
      return sendJson(response, 200, await recoveryStore.deleteCase(recoveryCase[1]));
    }
    if (request.method === "GET" && url.pathname === "/api/health") {
      return sendJson(response, 200, monitor.snapshot());
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/")) {
      return sendJson(response, 404, { error: "API endpoint not found" });
    }
    if (request.method !== "GET") {
      response.writeHead(405, { Allow: "GET, POST, PATCH, DELETE" });
      response.end("Method not allowed");
      return;
    }
    serveStatic(request, response);
  } catch (error) {
    if (!response.headersSent) sendJson(response, error.status || 500, { error: error.message || "Internal server error" });
  }
});

server.listen(PORT, HOST, () => {
  monitor.start();
  console.log(`TrustShield running at http://${HOST}:${PORT}`);
  console.log("MCP server: run `npm run mcp` in a separate terminal (stdio transport).");
});

function shutdown() {
  monitor.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 3000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
