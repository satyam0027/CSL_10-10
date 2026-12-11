"use strict";

const { json, readJsonBody } = require("../../_lib/http");
const {
  getRuntime,
  resolveRequestSession,
  guardMutation,
  hitApiRateLimit
} = require("../../_lib/runtime");
const { buildCheckoutStack } = require("../../_lib/checkout-runtime");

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
  const attemptId = body.attempt_id || body.attemptId || (req.query && req.query.attempt_id);
  try {
    const result = await stack.checkout.createCheckout({
      userId: resolved.user.id,
      attemptId: attemptId
    });
    if (!result.ok) {
      return json(res, result.status || 400, {
        ok: false,
        error: result.error || "checkout_failed"
      });
    }
    return json(res, 200, result);
  } catch (_err) {
    return json(res, 500, { ok: false, error: "server_error" });
  }
}

module.exports = handler;
