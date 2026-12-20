const $ = (selector) => document.querySelector(selector);
let toastTimer;

async function request(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function showToast(message) {
  const toast = $("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
}

function renderRisk(risk) {
  if (!$("#risk-score")) return;
  $("#risk-score").textContent = risk.score;
  $("#meter-fill").style.width = `${risk.score}%`;
  $("#signals").replaceChildren(...risk.signals.map((signal) => {
    const chip = document.createElement("span");
    chip.className = "signal-chip";
    chip.textContent = signal;
    return chip;
  }));
}

async function refreshHealth() {
  if (!$("#resource-summary")) return;
  try {
    const health = await request("/api/health");
    const memory = health.memory;
    const freeDisk = health.disk.freePercent;
    $("#resource-summary").textContent = `System RAM ${memory.usedPercent}% used · TrustShield ${Math.round(memory.processRssBytes / 1048576)} MB`;
    $("#resource-detail").textContent = freeDisk === null || freeDisk === undefined
      ? "Disk space unavailable"
      : `${freeDisk}% disk space free`;
    const warning = health.warnings.length > 0;
    $(".resource-indicator").style.background = warning ? "#de9c35" : "#31af78";
    $(".resource-strip b").textContent = warning ? "Resource warning" : "Running smoothly";
    if (warning) $("#resource-summary").textContent += ` · ${health.warnings.join(", ")}`;
  } catch {
    $("#resource-summary").textContent = "Local resource status is temporarily unavailable.";
  }
}

const scamForm = $("#scam-form");
if (scamForm) {
  scamForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const result = $("#check-result");
    result.className = "inline-result visible";
    result.textContent = "Checking message…";
    try {
      const verdict = await request("/api/check-message", {
        method: "POST",
        body: JSON.stringify({ message: $("#message").value }),
      });
      result.replaceChildren();
      const title = document.createElement("strong");
      title.textContent = `Risk ${verdict.score}/100 · ${verdict.action.replace("_", " ").toUpperCase()}`;
      const detail = document.createElement("span");
      detail.textContent = ` — ${verdict.signals.join(" · ")}. ${verdict.explanation}`;
      result.append(title, detail);
    } catch (error) {
      result.textContent = error.message;
    }
  });
}

if ($("#verify-button")) {
  $("#verify-button").addEventListener("click", () => {
    showToast("For safety, open your electricity provider's official app or website.");
  });
}

if ($("#cancel-button")) {
  $("#cancel-button").addEventListener("click", () => {
    showToast("Payment cancelled. No money was sent.");
  });
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function downloadCase(recoveryCase) {
  const blob = new Blob([JSON.stringify(recoveryCase, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${recoveryCase.caseId.toLowerCase()}-evidence.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}

async function loadRecoveryCases() {
  const container = $("#recovery-cases");
  try {
    const result = await request("/api/recovery");
    container.replaceChildren(...result.cases.map(renderRecoveryCase));
    if (result.cases.length === 0) {
      container.append(element("p", "empty-cases", "Your saved recovery cases will appear here."));
    }
  } catch (error) {
    container.replaceChildren(element("p", "case-error", `Could not load saved recovery cases: ${error.message}`));
  }
}

function renderRecoveryCase(recoveryCase) {
  const card = element("article", "case-card");
  const heading = element("div", "case-heading");
  const identity = element("div");
  identity.append(
    element("p", "eyebrow", `CASE ${recoveryCase.caseId}`),
    element("h3", "", `₹${Number(recoveryCase.transaction.amount).toLocaleString("en-IN")} · ${recoveryCase.transaction.recipient}`),
    element("p", "case-meta", `Created ${new Date(recoveryCase.createdAt).toLocaleString()} · ${recoveryCase.status.replace("_", " ")}`)
  );
  const exportButton = element("button", "button button-quiet", "Download evidence");
  exportButton.type = "button";
  exportButton.addEventListener("click", () => downloadCase(recoveryCase));
  const actions = element("div", "case-actions");
  const deleteButton = element("button", "button button-quiet", "Delete case");
  deleteButton.type = "button";
  deleteButton.addEventListener("click", async () => {
    if (!window.confirm("Delete this case from this device? Download the evidence first if you need to keep a copy.")) return;
    deleteButton.disabled = true;
    try {
      await request(`/api/recovery/${encodeURIComponent(recoveryCase.caseId)}`, { method: "DELETE" });
      await loadRecoveryCases();
      showToast("Case deleted from this device.");
    } catch (error) {
      deleteButton.disabled = false;
      showToast(error.message);
    }
  });
  actions.append(exportButton, deleteButton);
  heading.append(identity, actions);
  card.append(heading);

  const reference = recoveryCase.transaction.transactionReference;
  if (reference) card.append(element("p", "case-reference", `Transaction reference: ${reference}`));

  const steps = element("div", "case-steps");
  for (const step of recoveryCase.steps) {
    const row = element("div", `case-step${step.completedAt ? " completed" : ""}`);
    const detail = element("div", "case-step-copy");
    detail.append(element("b", "", step.title), element("small", "", step.detail));
    const controls = element("div", "case-step-controls");
    if (step.href) {
      const link = element("a", "case-action", step.action);
      link.href = step.href;
      if (step.href.startsWith("https:")) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      }
      controls.append(link);
    }
    const toggle = element("button", "step-toggle", step.completedAt ? "Done · undo" : "Mark done");
    toggle.type = "button";
    toggle.setAttribute("aria-label", `${step.completedAt ? "Mark incomplete" : "Mark complete"}: ${step.title}`);
    toggle.addEventListener("click", async () => {
      toggle.disabled = true;
      try {
        await request(`/api/recovery/${encodeURIComponent(recoveryCase.caseId)}/steps/${encodeURIComponent(step.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ completed: !step.completedAt }),
        });
        await loadRecoveryCases();
      } catch (error) {
        toggle.disabled = false;
        showToast(error.message);
      }
    });
    controls.append(toggle);
    row.append(detail, controls);
    steps.append(row);
  }
  card.append(steps);

  const acknowledgementForm = element("form", "acknowledgement-form");
  const source = element("select");
  source.setAttribute("aria-label", "Complaint channel");
  for (const [value, label] of [["bank", "Bank"], ["1930", "1930 helpline"], ["cybercrime-portal", "Cybercrime portal"]]) {
    const option = element("option", "", label);
    option.value = value;
    source.append(option);
  }
  const referenceInput = element("input");
  referenceInput.type = "text";
  referenceInput.maxLength = 100;
  referenceInput.required = true;
  referenceInput.placeholder = "Acknowledgement / complaint number";
  referenceInput.setAttribute("aria-label", "Acknowledgement number");
  const save = element("button", "button button-dark", "Save number");
  save.type = "submit";
  acknowledgementForm.append(source, referenceInput, save);
  acknowledgementForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      await request(`/api/recovery/${encodeURIComponent(recoveryCase.caseId)}/acknowledgements`, {
        method: "POST",
        body: JSON.stringify({ source: source.value, reference: referenceInput.value }),
      });
      await loadRecoveryCases();
      showToast("Acknowledgement saved to this local case.");
    } catch (error) {
      save.disabled = false;
      showToast(error.message);
    }
  });
  card.append(element("h4", "acknowledgement-title", "Complaint acknowledgement numbers"), acknowledgementForm);
  for (const item of recoveryCase.acknowledgements || []) {
    const channel = item.source === "1930" ? "1930 helpline" : item.source === "cybercrime-portal" ? "Cybercrime portal" : "Bank";
    card.append(element("p", "saved-acknowledgement", `${channel}: ${item.reference} · ${new Date(item.recordedAt).toLocaleString()}`));
  }
  return card;
}

const recoveryForm = $("#recovery-form");
if (recoveryForm) {
  recoveryForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const result = $("#recovery-result");
    result.classList.add("visible");
    result.textContent = "Saving your case on this device…";
    const amount = Number($("#recovery-amount").value);
    const recipient = $("#recovery-recipient").value.trim();
    const transactionReference = $("#recovery-reference").value.trim();
    const paidAtValue = $("#recovery-paid-at").value;
    try {
      const recovery = await request("/api/recovery", {
        method: "POST",
        body: JSON.stringify({
          confirmedPaid: $("#confirmed-paid").checked,
          amount,
          recipient,
          transactionReference,
          paidAt: paidAtValue ? new Date(paidAtValue).toISOString() : null,
        }),
      });
      result.textContent = `Recovery case ${recovery.caseId} saved. Use the checklist below to contact the right channels and record what happens.`;
      recoveryForm.reset();
      await loadRecoveryCases();
      $("#recovery-cases").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      result.textContent = error.message;
    }
  });
  loadRecoveryCases();
}

const voiceConfigStatus = $("#voice-config-status");
const voiceForm = $("#voice-form");
if (voiceConfigStatus && voiceForm) {
  const voiceCallButton = $("#voice-call-button");
  voiceCallButton.disabled = true;
  let voiceConfigured = false;
  request("/api/voice/status")
    .then((status) => {
      voiceConfigured = status.configured;
      voiceConfigStatus.classList.toggle("configured", status.configured);
      voiceConfigStatus.textContent = status.configured
        ? "Sarvam callback is configured and ready."
        : `Calling is not configured yet. Ask the administrator to set: ${status.missing.join(", ")}.`;
      voiceCallButton.disabled = !status.configured;
    })
    .catch((error) => {
      voiceConfigStatus.textContent = `Could not check calling configuration: ${error.message}`;
    });

  voiceForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!voiceConfigured) return;
    const result = $("#voice-result");
    result.className = "voice-result visible";
    result.textContent = "Requesting your callback from Sarvam…";
    voiceCallButton.disabled = true;
    try {
      const call = await request("/api/voice/call", {
        method: "POST",
        body: JSON.stringify({
          phoneNumber: $("#voice-phone").value.trim(),
          language: $("#voice-language").value,
          confirmedConsent: $("#voice-consent").checked,
        }),
      });
      result.textContent = `${call.message} Reference: ${call.attemptId}.`;
      voiceCallButton.textContent = "Please wait before another request";
      setTimeout(() => {
        voiceCallButton.textContent = "Request AI callback ↗";
        voiceCallButton.disabled = false;
      }, 60 * 1000);
    } catch (error) {
      result.textContent = error.message;
      voiceCallButton.disabled = false;
    }
  });
}

if ($("#risk-score")) {
  request("/api/demo")
    .then((demo) => renderRisk(demo.risk))
    .catch((error) => showToast(error.message));
}
refreshHealth();
if ($("#resource-summary")) setInterval(refreshHealth, 15000);
