const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { scoreTransaction, inspectMessage } = require("../src/trustshield");
const { createResourceMonitor } = require("../src/resource-monitor");
const { RecoveryStore } = require("../src/recovery-store");
const { getVoiceConfigurationStatus, requestSarvamCall } = require("../src/sarvam-voice");
const { loadEnvironmentFile } = require("../src/environment");

test("fake electricity bill scores high risk with an explained block", () => {
  const result = scoreTransaction({
    amount: 4999,
    payee: "QuickPower Services",
    isUtility: true,
    newPayee: true,
    message: "URGENT: Pay immediately or electricity will be disconnected. Verify now: https://electricity-bill-update.com",
  });
  assert.equal(result.score, 100);
  assert.equal(result.action, "block");
  assert.ok(result.signals.includes("Unverified recipient"));
  assert.ok(result.signals.includes("Urgency detected in message"));
});

test("known biller with no risky indicators gets an allow decision", () => {
  const result = scoreTransaction({ amount: 150, payee: "BESCOM", isUtility: true });
  assert.equal(result.action, "allow");
  assert.equal(result.score, 8);
});

test("message inspection reports common urgency indicators", () => {
  assert.equal(inspectMessage("Pay immediately, verify now").action, "nudge");
});

test("resource snapshots include process and system memory and retain a bounded history", () => {
  const monitor = createResourceMonitor({ intervalMs: 1 });
  const snapshot = monitor.snapshot();
  assert.ok(snapshot.memory.totalBytes > 0);
  assert.ok(snapshot.memory.processRssBytes > 0);
  for (let i = 0; i < 65; i++) monitor.snapshot();
  assert.equal(monitor.getSamples().length, 60);
  monitor.stop();
});

test("recovery cases persist, track real follow-up, and exportable data includes acknowledgements", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "trustshield-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const storePath = path.join(directory, "cases.json");
  const store = new RecoveryStore(storePath);
  const recoveryCase = await store.create({
    confirmedPaid: true,
    amount: 4999,
    recipient: "QuickPower Services",
    transactionReference: "UTR-123",
    paidAt: "2026-12-20T03:00:00.000Z",
  });

  assert.equal(fs.existsSync(storePath), true);
  assert.equal(recoveryCase.steps.length, 4);
  await store.updateStep(recoveryCase.caseId, "call-1930", true);
  await store.addAcknowledgement(recoveryCase.caseId, { source: "1930", reference: "ACK-456" });

  const reopened = new RecoveryStore(storePath);
  const [saved] = await reopened.list();
  assert.equal(saved.steps.find((step) => step.id === "call-1930").completedAt !== null, true);
  assert.equal(saved.acknowledgements[0].reference, "ACK-456");
  assert.equal(saved.transaction.transactionReference, "UTR-123");
});

test("recovery store rejects unconfirmed payments and unknown case or step IDs", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "trustshield-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = new RecoveryStore(path.join(directory, "cases.json"));

  await assert.rejects(
    store.create({ amount: 100, recipient: "Merchant", confirmedPaid: false }),
    { status: 400 },
  );
  await assert.rejects(store.updateStep("TS-missing", "call-1930", true), { status: 404 });
});

test("Sarvam callback requires consent and complete server-side configuration", async () => {
  const config = {
    SARVAM_API_KEY: "test-key",
    SARVAM_ORG_ID: "org-1",
    SARVAM_WORKSPACE_ID: "workspace-1",
    SARVAM_APP_ID: "agent-1",
    SARVAM_APP_VERSION: "2",
    SARVAM_CONNECTION_ID: "connection-1",
    SARVAM_AGENT_PHONE_NUMBER: "+911122334455",
  };
  assert.equal(getVoiceConfigurationStatus(config).configured, true);

  let captured;
  const result = await requestSarvamCall({
    phoneNumber: "+919876543210",
    confirmedConsent: true,
    language: "Marathi",
  }, config, async (url, options) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({ attempt_id: "attempt-123" }), { status: 200 });
  });

  assert.equal(result.attemptId, "attempt-123");
  assert.match(captured.url, /orgs\/org-1\/workspaces\/workspace-1\/outbounds$/);
  assert.equal(captured.options.headers["X-API-Key"], "test-key");
  const payload = JSON.parse(captured.options.body);
  assert.equal(payload.user_config.user_phone_number, "+919876543210");
  assert.equal(payload.app_config.app_overrides.initial_language_name, "Marathi");
  assert.match(payload.app_config.app_overrides.initial_bot_message, /never ask for your PIN or OTP/);

  await assert.rejects(
    requestSarvamCall({ phoneNumber: "+919876543210", confirmedConsent: false }, config, async () => {
      throw new Error("Must not call Sarvam without consent");
    }),
    { status: 400 },
  );
});

test("Sarvam callback reports missing credentials without contacting the provider", async () => {
  const status = getVoiceConfigurationStatus({});
  assert.equal(status.configured, false);
  assert.ok(status.missing.includes("SARVAM_API_KEY"));
  await assert.rejects(
    requestSarvamCall({ phoneNumber: "+919876543210", confirmedConsent: true }, {}),
    { status: 503 },
  );
});

test("local environment file loads values without overriding existing process variables", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "trustshield-env-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const previousTest = process.env.TRUSTSHIELD_ENV_TEST;
  const previousExisting = process.env.TRUSTSHIELD_ENV_EXISTING;
  t.after(() => {
    if (previousTest === undefined) delete process.env.TRUSTSHIELD_ENV_TEST;
    else process.env.TRUSTSHIELD_ENV_TEST = previousTest;
    if (previousExisting === undefined) delete process.env.TRUSTSHIELD_ENV_EXISTING;
    else process.env.TRUSTSHIELD_ENV_EXISTING = previousExisting;
  });
  fs.writeFileSync(path.join(directory, ".env"), [
    "# local settings",
    "TRUSTSHIELD_ENV_TEST=from-file",
    "TRUSTSHIELD_ENV_EXISTING=file-value",
  ].join("\n"));
  process.env.TRUSTSHIELD_ENV_EXISTING = "from-process";

  assert.equal(loadEnvironmentFile(directory), true);
  assert.equal(process.env.TRUSTSHIELD_ENV_TEST, "from-file");
  assert.equal(process.env.TRUSTSHIELD_ENV_EXISTING, "from-process");
});
