"use strict";

const { safeLog } = require("./safe-log");

/**
 * Deliver a 6-digit OTP by email. Never logs the code or address.
 * Modes: resend | stub_ok | stub_fail
 */
function createOtpDeliverer(env, options) {
  const capture = options && options.capture;

  return async function deliverOtp(payload) {
    const mode = env.deliveryMode || "stub_fail";

    if (typeof capture === "function") {
      capture({ purpose: payload.purpose, challengeId: payload.challengeId, code: payload.code });
    }

    if (mode === "stub_ok") {
      safeLog("otp_delivery_stub_ok", { purpose: payload.purpose });
      return { ok: true };
    }

    if (mode === "stub_fail") {
      safeLog("otp_delivery_stub_fail", { purpose: payload.purpose });
      return { ok: false, error: "delivery_failed" };
    }

    if (mode === "resend") {
      if (!env.resendApiKey || !env.otpFromEmail) {
        safeLog("otp_delivery_misconfigured", { mode: "resend" });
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
            to: [payload.email],
            subject: "Your CureSoulLife sign-in code",
            text:
              "Your CureSoulLife verification code is " +
              payload.code +
              ".\n\nIt expires in 5 minutes. If you did not request this, you can ignore this message."
          })
        });
        if (!response.ok) {
          safeLog("otp_delivery_provider_error", { status: response.status });
          return { ok: false, error: "delivery_failed" };
        }
        safeLog("otp_delivery_sent", { purpose: payload.purpose });
        return { ok: true };
      } catch (_err) {
        safeLog("otp_delivery_exception", { purpose: payload.purpose });
        return { ok: false, error: "delivery_failed" };
      }
    }

    safeLog("otp_delivery_unknown_mode", { mode });
    return { ok: false, error: "delivery_failed" };
  };
}

module.exports = { createOtpDeliverer };
