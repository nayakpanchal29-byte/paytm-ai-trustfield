const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const MAX_CASES = 100;
const MAX_AMOUNT = 100000000;
const MAX_REFERENCE_LENGTH = 100;
const MAX_RECIPIENT_LENGTH = 120;
const STEPS = [
  {
    id: "contact-bank",
    title: "Contact your bank now",
    detail: "Use the number in your bank's official app or on your card. Report the UPI fraud and ask whether the transfer can be held or recalled. Never share a PIN or OTP.",
    action: "Call your bank",
    href: null,
  },
  {
    id: "call-1930",
    title: "Call the cyber-fraud helpline",
    detail: "Call 1930 as soon as possible. Keep the transaction reference and amount ready; note the acknowledgement number they give you.",
    action: "Call 1930",
    href: "tel:1930",
  },
  {
    id: "report-portal",
    title: "Submit the official cybercrime report",
    detail: "Use the Government of India's National Cyber Crime Reporting Portal. Save the acknowledgement number after you submit.",
    action: "Open cybercrime.gov.in",
    href: "https://www.cybercrime.gov.in/",
  },
  {
    id: "save-acknowledgement",
    title: "Record your complaint acknowledgements",
    detail: "Add the bank or helpline acknowledgement number to your downloaded evidence pack and keep it with your transaction receipt.",
    action: null,
    href: null,
  },
];

class RecoveryStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.pending = Promise.resolve();
  }

  runExclusive(operation) {
    const result = this.pending.then(operation, operation);
    this.pending = result.then(() => undefined, () => undefined);
    return result;
  }

  readCases() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (!Array.isArray(parsed)) throw new Error("Recovery case store must contain a JSON array");
      return parsed;
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  writeCases(cases) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.tmp`;
    try {
      fs.writeFileSync(temporaryPath, JSON.stringify(cases, null, 2), { encoding: "utf8", mode: 0o600 });
      fs.renameSync(temporaryPath, this.filePath);
    } catch (error) {
      try {
        fs.unlinkSync(temporaryPath);
      } catch (cleanupError) {
        if (cleanupError.code !== "ENOENT") error.cleanupError = cleanupError.message;
      }
      throw error;
    }
  }

  create(input = {}) {
    return this.runExclusive(() => {
      if (input.confirmedPaid !== true) {
        throw Object.assign(new Error("Confirm that the payment was sent before creating a recovery case."), { status: 400 });
      }
      const amount = Number(input.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
        throw Object.assign(new Error("Enter a payment amount greater than ₹0 and no more than ₹10 crore."), { status: 400 });
      }
      const recipient = String(input.recipient || "").trim();
      if (!recipient || recipient.length > MAX_RECIPIENT_LENGTH) {
        throw Object.assign(new Error("Enter the recipient name (up to 120 characters)."), { status: 400 });
      }
      const transactionReference = String(input.transactionReference || "").trim();
      if (transactionReference.length > MAX_REFERENCE_LENGTH) {
        throw Object.assign(new Error("Transaction reference must be 100 characters or fewer."), { status: 400 });
      }
      const paidAt = input.paidAt ? new Date(input.paidAt) : null;
      if (input.paidAt && (!paidAt || Number.isNaN(paidAt.getTime()))) {
        throw Object.assign(new Error("Enter a valid payment date and time."), { status: 400 });
      }

      const cases = this.readCases();
      if (cases.length >= MAX_CASES) {
        throw Object.assign(new Error("Local storage is full (100 cases). Download your case files before removing old records."), { status: 409 });
      }
      const now = new Date().toISOString();
      const recoveryCase = {
        caseId: `TS-${randomUUID()}`,
        status: "in_progress",
        createdAt: now,
        updatedAt: now,
        transaction: {
          amount,
          currency: "INR",
          recipient,
          transactionReference: transactionReference || null,
          paidAt: paidAt ? paidAt.toISOString() : null,
        },
        acknowledgements: [],
        steps: STEPS.map((step) => ({ ...step, completedAt: null })),
      };
      cases.unshift(recoveryCase);
      this.writeCases(cases);
      return recoveryCase;
    });
  }

  list() {
    return this.runExclusive(() => this.readCases());
  }

  updateStep(caseId, stepId, completed) {
    return this.runExclusive(() => {
      if (typeof completed !== "boolean") {
        throw Object.assign(new Error("Step completion must be true or false."), { status: 400 });
      }
      const cases = this.readCases();
      const recoveryCase = cases.find((item) => item.caseId === caseId);
      if (!recoveryCase) throw Object.assign(new Error("Recovery case not found."), { status: 404 });
      const step = recoveryCase.steps.find((item) => item.id === stepId);
      if (!step) throw Object.assign(new Error("Recovery step not found."), { status: 404 });

      step.completedAt = completed ? new Date().toISOString() : null;
      recoveryCase.updatedAt = new Date().toISOString();
      recoveryCase.status = recoveryCase.steps.every((item) => item.completedAt)
        ? "completed"
        : "in_progress";
      this.writeCases(cases);
      return recoveryCase;
    });
  }

  addAcknowledgement(caseId, input = {}) {
    return this.runExclusive(() => {
      const source = String(input.source || "");
      const reference = String(input.reference || "").trim();
      if (!["bank", "1930", "cybercrime-portal"].includes(source)) {
        throw Object.assign(new Error("Choose a valid complaint channel."), { status: 400 });
      }
      if (!reference || reference.length > MAX_REFERENCE_LENGTH) {
        throw Object.assign(new Error("Enter an acknowledgement number (up to 100 characters)."), { status: 400 });
      }
      const cases = this.readCases();
      const recoveryCase = cases.find((item) => item.caseId === caseId);
      if (!recoveryCase) throw Object.assign(new Error("Recovery case not found."), { status: 404 });
      recoveryCase.acknowledgements.push({
        source,
        reference,
        recordedAt: new Date().toISOString(),
      });
      recoveryCase.updatedAt = new Date().toISOString();
      this.writeCases(cases);
      return recoveryCase;
    });
  }

  deleteCase(caseId) {
    return this.runExclusive(() => {
      const cases = this.readCases();
      const remaining = cases.filter((item) => item.caseId !== caseId);
      if (remaining.length === cases.length) {
        throw Object.assign(new Error("Recovery case not found."), { status: 404 });
      }
      this.writeCases(remaining);
      return { deleted: true };
    });
  }
}

module.exports = { RecoveryStore, MAX_CASES };
