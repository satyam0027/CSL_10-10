"use strict";

const { read, getAuthEnv, isTestAppEnv } = require("./env");

/**
 * Razorpay env for checkout (TEST keys only outside production).
 * Never log key/secret values.
 */

function getRazorpayEnv(env) {
  const base = env || getAuthEnv();
  return {
    keyId: read("RAZORPAY_KEY_ID", ""),
    keySecret: read("RAZORPAY_KEY_SECRET", ""),
    webhookSecret: read("RAZORPAY_WEBHOOK_SECRET", ""),
    jobsSecret: read("CHECKOUT_JOBS_SECRET", ""),
    appEnv: base.appEnv,
    isProduction: !!base.isProduction
  };
}

function isLiveRazorpayKey(keyId) {
  return String(keyId || "")
    .trim()
    .toLowerCase()
    .startsWith("rzp_live_");
}

function isTestRazorpayKey(keyId) {
  return String(keyId || "")
    .trim()
    .toLowerCase()
    .startsWith("rzp_test_");
}

/**
 * Refuse live keys unless APP_ENV/production flags say production.
 * Also refuse missing / non-test keys when not in production.
 */
function assertRazorpayCheckoutAllowed(rzpEnv) {
  const keyId = String((rzpEnv && rzpEnv.keyId) || "").trim();
  const keySecret = String((rzpEnv && rzpEnv.keySecret) || "").trim();
  const production = !!(rzpEnv && rzpEnv.isProduction);

  if (!keyId || !keySecret) {
    const err = new Error("razorpay_not_configured");
    err.code = "razorpay_not_configured";
    throw err;
  }

  if (isLiveRazorpayKey(keyId) && !production) {
    const err = new Error("live_key_forbidden");
    err.code = "live_key_forbidden";
    throw err;
  }

  if (!production && !isTestRazorpayKey(keyId)) {
    const err = new Error("test_key_required");
    err.code = "test_key_required";
    throw err;
  }

  return true;
}

function assertWebhookSecretConfigured(rzpEnv) {
  const secret = String((rzpEnv && rzpEnv.webhookSecret) || "").trim();
  if (!secret) {
    const err = new Error("webhook_secret_missing");
    err.code = "webhook_secret_missing";
    throw err;
  }
  return secret;
}

module.exports = {
  getRazorpayEnv,
  isLiveRazorpayKey,
  isTestRazorpayKey,
  assertRazorpayCheckoutAllowed,
  assertWebhookSecretConfigured,
  isTestAppEnv
};
