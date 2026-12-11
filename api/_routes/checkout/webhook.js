"use strict";

const { json, methodNotAllowed } = require("../../_lib/http");
const { getRuntime, hitApiRateLimit } = require("../../_lib/runtime");
const { buildCheckoutStack } = require("../../_lib/checkout-runtime");
const { readRawBody } = require("../../_lib/raw-body");
const { safeLog } = require("../../_lib/safe-log");

/**
 * Razorpay webhook.
 * Signature is verified on the RAW body (see api/checkout/[...path].js
 * `config.api.bodyParser = false`, plus req.rawBody from local dev-server).
 */

async function handler(req, res) {
  if (req.method !== "POST") {
    return methodNotAllowed(res, "POST");
  }

  const runtime = getRuntime();
  if (!hitApiRateLimit(req, res, runtime)) return;

  let rawBody;
  try {
    rawBody = await readRawBody(req, { limit: 256000 });
  } catch (err) {
    if (err && err.code === "body_too_large") {
      return json(res, 413, { ok: false, error: "too_large" });
    }
    return json(res, 400, { ok: false, error: "invalid_body" });
  }

  const signature =
    (req.headers &&
      (req.headers["x-razorpay-signature"] || req.headers["X-Razorpay-Signature"])) ||
    "";
  const eventId =
    (req.headers &&
      (req.headers["x-razorpay-event-id"] || req.headers["X-Razorpay-Event-Id"])) ||
    "";

  const stack = buildCheckoutStack({ runtime: runtime });
  if (!stack.ok) {
    return json(res, 503, { ok: false, error: stack.error || "service_unavailable" });
  }

  try {
    const result = await stack.checkout.processWebhook({
      rawBody: rawBody,
      signature: signature,
      eventId: eventId
    });
    if (!result.ok && result.error === "invalid_signature") {
      return json(res, 400, { ok: false, error: "invalid_signature" });
    }
    if (!result.ok && result.status) {
      return json(res, result.status, {
        ok: false,
        error: result.error || "webhook_failed"
      });
    }
    return json(res, 200, {
      ok: true,
      duplicate: !!result.duplicate,
      granted: !!result.granted,
      ignored: !!result.ignored,
      failed: !!result.failed
    });
  } catch (err) {
    safeLog("checkout_webhook_error", {
      error_code: err && err.code ? String(err.code) : "server_error"
    });
    return json(res, 500, { ok: false, error: "server_error" });
  }
}

module.exports = handler;
