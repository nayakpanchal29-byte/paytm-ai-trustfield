const REQUIRED_SETTINGS = [
  "SARVAM_API_KEY",
  "SARVAM_ORG_ID",
  "SARVAM_WORKSPACE_ID",
  "SARVAM_APP_ID",
  "SARVAM_APP_VERSION",
  "SARVAM_CONNECTION_ID",
  "SARVAM_AGENT_PHONE_NUMBER",
];
const SUPPORTED_LANGUAGES = new Set([
  "Bengali",
  "Gujarati",
  "Kannada",
  "Malayalam",
  "Tamil",
  "Telugu",
  "Punjabi",
  "Sanskrit",
  "Odia",
  "Marathi",
  "Hindi",
  "English",
  "Assamese",
]);

function getVoiceConfigurationStatus(config = process.env) {
  const missing = REQUIRED_SETTINGS.filter((name) => !config[name]);
  const version = Number(config.SARVAM_APP_VERSION);
  if (config.SARVAM_APP_VERSION && (!Number.isInteger(version) || version < 1)) {
    missing.push("SARVAM_APP_VERSION (must be a positive integer)");
  }
  return { configured: missing.length === 0, missing };
}

async function requestSarvamCall(input, config = process.env, fetchImpl = fetch) {
  if (input.confirmedConsent !== true) {
    throw Object.assign(new Error("Confirm that you control this number and agree to receive the AI call."), { status: 400 });
  }
  const phoneNumber = String(input.phoneNumber || "").trim();
  if (!/^\+[1-9]\d{7,14}$/.test(phoneNumber)) {
    throw Object.assign(new Error("Enter a valid phone number in international format, for example +919876543210."), { status: 400 });
  }
  const language = String(input.language || "Hindi");
  if (!SUPPORTED_LANGUAGES.has(language)) {
    throw Object.assign(new Error("Choose a supported Sarvam voice language."), { status: 400 });
  }

  const { missing } = getVoiceConfigurationStatus(config);
  if (missing.length) {
    throw Object.assign(
      new Error(`Sarvam calling is not configured. Set these server environment variables: ${missing.join(", ")}.`),
      { status: 503 },
    );
  }

  const version = Number(config.SARVAM_APP_VERSION);
  if (!Number.isInteger(version) || version < 1) {
    throw Object.assign(new Error("SARVAM_APP_VERSION must be a positive integer."), { status: 503 });
  }

  const endpoint = new URL(
    `https://apps.sarvam.ai/api/outbounds/v1/orgs/${encodeURIComponent(config.SARVAM_ORG_ID)}/workspaces/${encodeURIComponent(config.SARVAM_WORKSPACE_ID)}/outbounds`,
  );
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "X-API-Key": config.SARVAM_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        app_config: {
          app_id: config.SARVAM_APP_ID,
          app_version: version,
          connection_config: {
            connection_id: config.SARVAM_CONNECTION_ID,
            agent_phone_number: config.SARVAM_AGENT_PHONE_NUMBER,
          },
          app_overrides: {
            initial_language_name: language,
            initial_bot_message: "Hello, this is an AI assistant calling from your TrustShield demo. I will never ask for your PIN or OTP. Did you request a payment-safety call?",
          },
        },
        user_config: { user_phone_number: phoneNumber },
      }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    const timedOut = error.name === "TimeoutError" || error.name === "AbortError";
    throw Object.assign(
      new Error(timedOut ? "Sarvam did not respond before the call request timed out." : "Could not reach Sarvam to request the call."),
      { status: timedOut ? 504 : 502 },
    );
  }

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = response.status === 401 || response.status === 403
      ? "Sarvam rejected the credentials. Check the workspace API key and workspace settings."
      : `Sarvam rejected the call request (HTTP ${response.status}). Check the agent and telephony configuration.`;
    throw Object.assign(new Error(message), { status: response.status >= 500 ? 502 : 400 });
  }
  if (typeof result.attempt_id !== "string" || !result.attempt_id) {
    throw Object.assign(new Error("Sarvam accepted the request without returning a call attempt ID."), { status: 502 });
  }

  return {
    attemptId: result.attempt_id,
    status: "accepted",
    message: "Sarvam accepted the callback request. This does not confirm that the call connected.",
  };
}

module.exports = { getVoiceConfigurationStatus, requestSarvamCall };
