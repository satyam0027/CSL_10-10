"use strict";

const { safeLog } = require("./safe-log");

/**
 * Shared transactional email sender (Resend / stubs).
 * Reuses OTP delivery env. Never logs addresses, codes, or body text with PII.
 */

function createEmailSender(env, options) {
  const capture = options && options.capture;

  return async function sendEmail(payload) {
    const mode = env.deliveryMode || "stub_fail";
    const to = String((payload && payload.to) || "").trim();
    const subject = String((payload && payload.subject) || "").trim();
    const text = String((payload && payload.text) || "").trim();
    const purpose = String((payload && payload.purpose) || "transactional");

    if (!to || !subject || !text) {
      return { ok: false, error: "validation" };
    }

    if (typeof capture === "function") {
      capture({ purpose: purpose, to: to, subject: subject });
    }

    if (mode === "stub_ok") {
      safeLog("email_stub_ok", { purpose: purpose });
      return { ok: true, mode: "stub_ok" };
    }

    if (mode === "stub_fail") {
      safeLog("email_stub_fail", { purpose: purpose });
      return { ok: false, error: "delivery_failed", mode: "stub_fail" };
    }

    if (mode === "resend") {
      if (!env.resendApiKey || !env.otpFromEmail) {
        safeLog("email_misconfigured", { mode: "resend" });
        return { ok: false, error: "delivery_failed" };
      }
      try {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + env.resendApiKey,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            from: env.otpFromName
              ? env.otpFromName + " <" + env.otpFromEmail + ">"
              : env.otpFromEmail,
            to: [to],
            subject: subject,
            text: text
          })
        });
        if (!response.ok) {
          safeLog("email_provider_error", { status: response.status, purpose: purpose });
          return { ok: false, error: "delivery_failed" };
        }
        safeLog("email_sent", { purpose: purpose });
        return { ok: true, mode: "resend" };
      } catch (_err) {
        safeLog("email_exception", { purpose: purpose });
        return { ok: false, error: "delivery_failed" };
      }
    }

    safeLog("email_unknown_mode", { mode: mode });
    return { ok: false, error: "delivery_failed" };
  };
}

module.exports = { createEmailSender };
