const URGENCY_TERMS = /\b(urgent|immediately|within minutes|electricity will be disconnected|disconnect today|act now|verify now)\b/i;
const SUSPICIOUS_LINKS = /\b(?:https?:\/\/)?(?:paytm-|pay-|electricity-bill-|update-)[a-z0-9.-]+\.(?:com|in|net)\b/i;
const KNOWN_BILLERS = new Set(["paytm electricity", "bescom", "tata power", "adani electricity", "bses", "mseb"]);

function scoreTransaction(transaction = {}) {
  const amount = Number(transaction.amount || 0);
  const message = String(transaction.message || "");
  const payee = String(transaction.payee || "");
  const signals = [];
  let score = 8;

  if (transaction.newPayee) {
    score += 24;
    signals.push("Unverified recipient");
  }
  if (URGENCY_TERMS.test(message)) {
    score += 26;
    signals.push("Urgency detected in message");
  }
  if (SUSPICIOUS_LINKS.test(message)) {
    score += 22;
    signals.push("Look-alike payment link");
  }
  if (transaction.liveCall) {
    score += 24;
    signals.push("Payment started during a call");
  }
  if (transaction.collectRequest) {
    score += 24;
    signals.push("Collect request asks you to pay");
  }
  if (amount >= 10000) {
    score += 12;
    signals.push("Unusually large payment");
  }

  const billerKnown = KNOWN_BILLERS.has(payee.trim().toLowerCase());
  if (transaction.billerMismatch || (transaction.isUtility && !billerKnown)) {
    score += 22;
    signals.push("Differs from a known electricity provider");
  }
  if (signals.length === 0) signals.push("No strong scam indicators detected");

  score = Math.min(100, score);
  const action = score >= 80 ? "block" : score >= 60 ? "step_up" : score >= 35 ? "nudge" : "allow";
  return {
    score,
    action,
    signals,
    explanation: score >= 80
      ? "This payment looks high risk. Verify the recipient before continuing."
      : score >= 60
        ? "Pause and confirm the recipient using an official channel."
        : score >= 35
          ? "Take a moment to check the payment details."
          : "No strong warning signs found. Check the recipient and amount.",
  };
}

function inspectMessage(message = "") {
  const result = scoreTransaction({
    message,
    newPayee: URGENCY_TERMS.test(String(message)) || SUSPICIOUS_LINKS.test(String(message)),
    billerMismatch: SUSPICIOUS_LINKS.test(String(message)),
  });
  return { ...result, checkedAt: new Date().toISOString() };
}

module.exports = { scoreTransaction, inspectMessage };
