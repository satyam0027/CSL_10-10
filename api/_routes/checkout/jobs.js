"use strict";

const { json, readJsonBody, methodNotAllowed, bodyTooLarge } = require("../../_lib/http");
const {
  getRuntime,
  hitApiRateLimit,
  requireCsrf
} = require("../../_lib/runtime");
const { buildCheckoutStack } = require("../../_lib/checkout-runtime");
const { getRazorpayEnv } = require("../../_lib/razorpay-env");
const { isTestAppEnv } = require("../../_lib/env");

/**
 * Reclaim stuck jobs + process queued report PDFs.
 * Auth: CHECKOUT_JOBS_SECRET header (cron), or CSRF + APP_ENV=test without secret.
 */
async function handler(req, res) {
  const runtime = getRuntime();
  const env = runtime.env;
  if (!hitApiRateLimit(req, res, runtime)) return;
  if (req.method !== "POST") {
    return methodNotAllowed(res, "POST");
  }
  if (bodyTooLarge(req)) {
    return json(res, 413, { ok: false, error: "too_large" });
  }

  const rzp = getRazorpayEnv(env);
  const provided =
    (req.headers &&
      (req.headers["x-checkout-jobs-secret"] ||
        req.headers["X-Checkout-Jobs-Secret"])) ||
    "";
  const secretOk =
    rzp.jobsSecret &&
    String(provided) === String(rzp.jobsSecret);
  const testOk = isTestAppEnv(env) && !rzp.jobsSecret && requireCsrf(req, env);
  if (!secretOk && !testOk) {
    return json(res, 403, { ok: false, error: "forbidden" });
  }

  const stack = buildCheckoutStack({ runtime: runtime });
  if (!stack.ok) {
    return json(res, 503, { ok: false, error: stack.error || "service_unavailable" });
  }

  const body = readJsonBody(req);
  const limit = body.limit != null ? body.limit : 3;

  try {
    const result = await stack.jobs.processQueue(limit);
    return json(res, 200, result);
  } catch (_err) {
    return json(res, 500, { ok: false, error: "server_error" });
  }
}

module.exports = handler;
