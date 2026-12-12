"use strict";

const { json, readJsonBody } = require("../../_lib/http");
const {
  getRuntime,
  resolveRequestSession,
  guardMutation,
  hitApiRateLimit
} = require("../../_lib/runtime");
const { buildCheckoutStack } = require("../../_lib/checkout-runtime");

/**
 * POST /api/checkout/confirm  (single segment - works on Vercel without a rewrite)
 * Browser reports Razorpay's success payload. The server re-verifies it
 * (signature + payment read-back) before anything is granted.
 */
async function handler(req, res) {
  const runtime = getRuntime();
  const env = runtime.env;
  if (!hitApiRateLimit(req, res, runtime)) return;
  if (!guardMutation(req, res, env, ["POST"])) return;

  const resolved = await resolveRequestSession(req, runtime.auth);
  if (!resolved || !resolved.signed_in || !resolved.user || !resolved.user.id) {
    return json(res, 401, { ok: false, error: "auth_required" });
  }

  const stack = buildCheckoutStack({ runtime: runtime });
  if (!stack.ok) {
    return json(res, 503, { ok: false, error: stack.error || "service_unavailable" });
  }

  const body = readJsonBody(req);
  try {
    const result = await stack.checkout.confirmPayment({
      userId: resolved.user.id,
      orderId: body.order_id,
      razorpayOrderId: body.razorpay_order_id,
      razorpayPaymentId: body.razorpay_payment_id,
      razorpaySignature: body.razorpay_signature
    });
    if (!result.ok) {
      return json(res, result.status || 400, {
        ok: false,
        error: result.error || "confirm_failed"
      });
    }
    return json(res, 200, {
      ok: true,
      payment_status: result.payment_status,
      granted: !!result.granted
    });
  } catch (_err) {
    return json(res, 500, { ok: false, error: "server_error" });
  }
}

module.exports = handler;
