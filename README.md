# Paytm TrustShield

A self-contained local hackathon MVP based on the TrustShield presentation: a payment-risk card, scam-message checker, recovery checklist, local HTTP API, and stdio MCP server. It uses only Node.js built-ins and requires Node 20 or newer.

## Run the demo

```powershell
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The demo shows the suspicious electricity-bill payment and checks pasted messages. The recovery workflow is functional locally: enter a payment you confirm was sent, create a case, track each action, save acknowledgement numbers, and download an evidence JSON file. It links to the `tel:1930` dialer and the official cybercrime portal; you must place calls and submit reports yourself. It does not initiate payments, contact a bank, or file a complaint for you.

Recovery cases persist as plain JSON in `data/recovery-cases.json` on this computer so they remain available after restart. Export a copy before deleting a case. Do not enter a UPI PIN, OTP, password, or full account/card number. This local demo has no login or encryption and is intended for a private development machine, not a shared or production deployment.

## MCP server

Start the app with `npm start`, then run `npm run mcp` as a separate process using MCP's newline-delimited JSON-RPC stdio transport. The MCP server uses the local app API, so case data has one owner and its tools work on the same saved cases as the browser. For a local MCP client, configure the command as `node` and its argument as the absolute path to this project's `mcp-server.js`. The tools are:

- `score_transaction` — explainable deterministic payment-risk score and action
- `check_scam_message` — inspect text for common urgency/link signals
- `create_recovery_case` — persist a user-confirmed incident and checklist locally
- `list_recovery_cases` — list cases saved on this computer
- `update_recovery_step` — persist checklist progress
- `save_complaint_acknowledgement` — persist a bank/1930/portal acknowledgement number
- `get_system_health` — read system RAM, process memory, and disk free space

The scoring rules are a demo, not a production fraud model. MCP tool results and recovery steps are advisory only.

## Sarvam AI callback

The **Voice call** page can request a one-to-one outbound callback through the Sarvam Voice Agents API. To enable it, first create and commit a Sarvam voice agent, configure an outbound telephony connection/number, and copy the workspace's API key and agent identifiers into the server's environment:

- `SARVAM_API_KEY` — Sarvam workspace API key
- `SARVAM_ORG_ID`
- `SARVAM_WORKSPACE_ID`
- `SARVAM_APP_ID`
- `SARVAM_APP_VERSION` — positive integer for the committed agent version
- `SARVAM_CONNECTION_ID`
- `SARVAM_AGENT_PHONE_NUMBER` — the outbound caller ID from the configured connection

The server loads these from a local `.env` file at startup (already excluded from Git) or from its process environment. The project `.env` has been prefilled with the Connection ID and active caller number visible in your screenshots, plus agent version `2`; check those values against your Sarvam dashboard. Fill in the API key, org ID, workspace ID, and app ID yourself. Never put the API key in browser code or commit `.env`. The page will show which settings are missing. Each request requires the caller to confirm permission and processing consent, accepts one E.164 phone number and a supported language, and is rate-limited to one request per minute. Sarvam's response provides an attempt ID; that means accepted for processing, not that the call connected. Provider usage charges may apply.

The callback is an actual external phone call only after you configure your Sarvam agent and telephony. The app does not automatically call anyone. Configure the agent in Sarvam to identify itself as an AI, never request PINs/OTPs/passwords, avoid making financial guarantees, and end the call if the person does not consent. This feature is not an emergency service; for urgent fraud response use the official 1930 helpline. See the [Sarvam Voice Agents callback API](https://docs.sarvam.ai/voice-agents/api/instant-outbound/create) and [Sarvam quickstart](https://docs.sarvam.ai/voice-agents/quickstart).

## Resource checks

The app samples system RAM, this process's RSS/heap, and free space on the workspace volume every 15 seconds. It keeps only the last 60 samples in memory; no continuous disk writes or unbounded monitoring history are used. A warning is shown at 90% system-memory use, below 10% free disk, or at 512 MB process RSS. The monitoring does not terminate other apps or promise that the computer cannot hang; it surfaces pressure early while keeping the demo lightweight.

## API

- `GET /api/demo` — seeded electricity-bill transaction and risk decision
- `POST /api/score` — score a transaction JSON object
- `POST /api/check-message` — `{ "message": "..." }`
- `POST /api/recovery` — create a persistent case after confirming the payment was sent
- `GET /api/recovery` — list cases saved on this computer
- `PATCH /api/recovery/:caseId/steps/:stepId` — update a checklist step
- `POST /api/recovery/:caseId/acknowledgements` — save a bank/1930/portal acknowledgement number
- `DELETE /api/recovery/:caseId` — remove a local case
- `GET /api/health` — current system/process/disk resource snapshot
- `GET /api/voice/status` — reports whether the outbound-call settings are present
- `POST /api/voice/call` — requests one consent-confirmed Sarvam callback

Run tests with `npm test`.
