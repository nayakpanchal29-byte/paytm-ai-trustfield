const readline = require("node:readline");
const { scoreTransaction, inspectMessage } = require("./src/trustshield");
const apiBase = `http://127.0.0.1:${Number(process.env.PORT || 3000)}`;

async function localApi(path, method = "GET", body) {
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Local TrustShield API returned ${response.status}`);
  return result;
}

const tools = [
  {
    name: "score_transaction",
    description: "Score a payment using deterministic local fraud signals; no external model or payment is called.",
    inputSchema: {
      type: "object",
      properties: {
        amount: { type: "number", description: "Payment amount in INR" },
        payee: { type: "string" },
        newPayee: { type: "boolean" },
        isUtility: { type: "boolean" },
        billerMismatch: { type: "boolean" },
        liveCall: { type: "boolean" },
        collectRequest: { type: "boolean" },
        message: { type: "string" },
      },
      required: ["amount"],
    },
  },
  {
    name: "check_scam_message",
    description: "Inspect message text for urgency and suspicious payment-link indicators.",
    inputSchema: { type: "object", properties: { message: { type: "string" } }, required: ["message"] },
  },
  {
    name: "create_recovery_case",
    description: "Save a confirmed-paid incident and recovery checklist to the local TrustShield case file. Does not contact a bank or submit a complaint.",
    inputSchema: {
      type: "object",
      properties: {
        confirmedPaid: { type: "boolean", description: "Must be true to confirm the transaction was actually sent" },
        amount: { type: "number" },
        transactionReference: { type: "string" },
        recipient: { type: "string" },
        paidAt: { type: "string", description: "Optional ISO 8601 payment time" },
      },
      required: ["confirmedPaid", "amount", "recipient"],
    },
  },
  {
    name: "list_recovery_cases",
    description: "List incident cases saved on this computer.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "update_recovery_step",
    description: "Mark a saved case checklist item complete or incomplete.",
    inputSchema: {
      type: "object",
      properties: {
        caseId: { type: "string" },
        stepId: { type: "string" },
        completed: { type: "boolean" },
      },
      required: ["caseId", "stepId", "completed"],
    },
  },
  {
    name: "save_complaint_acknowledgement",
    description: "Save a real bank, 1930, or cybercrime-portal acknowledgement number to a local case.",
    inputSchema: {
      type: "object",
      properties: {
        caseId: { type: "string" },
        source: { type: "string", enum: ["bank", "1930", "cybercrime-portal"] },
        reference: { type: "string" },
      },
      required: ["caseId", "source", "reference"],
    },
  },
  {
    name: "get_system_health",
    description: "Read local system RAM, TrustShield process memory, disk free space, and warning status.",
    inputSchema: { type: "object", properties: {} },
  },
];

function reply(id, result, error) {
  const message = error
    ? { jsonrpc: "2.0", id, error: { code: -32603, message: error.message || "Internal error" } }
    : { jsonrpc: "2.0", id, result };
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function handle(message) {
  if (!message || message.jsonrpc !== "2.0" || !("method" in message)) return;
  if (message.method === "notifications/initialized") return;
  if (message.method === "initialize") {
    return reply(message.id, {
      protocolVersion: message.params?.protocolVersion || "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "trustshield-local", version: "1.0.0" },
    });
  }
  if (message.method === "ping") return reply(message.id, {});
  if (message.method === "tools/list") return reply(message.id, { tools });
  if (message.method === "tools/call") {
    const name = message.params?.name;
    const args = message.params?.arguments || {};
    let content;
    try {
      if (name === "score_transaction") content = scoreTransaction(args);
      else if (name === "check_scam_message") content = inspectMessage(args.message);
      else if (name === "create_recovery_case") content = await localApi("/api/recovery", "POST", args);
      else if (name === "list_recovery_cases") content = (await localApi("/api/recovery")).cases;
      else if (name === "update_recovery_step") {
        content = await localApi(`/api/recovery/${encodeURIComponent(args.caseId)}/steps/${encodeURIComponent(args.stepId)}`, "PATCH", { completed: args.completed });
      } else if (name === "save_complaint_acknowledgement") {
        content = await localApi(`/api/recovery/${encodeURIComponent(args.caseId)}/acknowledgements`, "POST", args);
      } else if (name === "get_system_health") content = await localApi("/api/health");
      else return reply(message.id, undefined, new Error(`Unknown tool: ${name}`));
      return reply(message.id, { content: [{ type: "text", text: JSON.stringify(content) }], structuredContent: content });
    } catch (error) {
      return reply(message.id, {
        content: [{ type: "text", text: error.message || "Tool failed" }],
        isError: true,
      });
    }
  }
  if (message.id !== undefined) reply(message.id, undefined, new Error(`Unsupported method: ${message.method}`));
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let pendingRequests = Promise.resolve();
input.on("line", (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch (error) {
    reply(null, undefined, error);
    return;
  }
  pendingRequests = pendingRequests
    .then(() => handle(message))
    .catch((error) => reply(message.id, undefined, error));
});
input.on("close", () => {
  pendingRequests.then(() => process.exit(0));
});
