"use strict";

const { json, methodNotAllowed, bodyTooLarge } = require("../../_lib/http");
const {
  getRuntime,
  resolveRequestSession,
  hitApiRateLimit
} = require("../../_lib/runtime");
const { buildCheckoutStack } = require("../../_lib/checkout-runtime");

function attemptIdFromReq(req) {
  const q = req.query || {};
  if (q.attempt_id) return String(q.attempt_id);
  if (q.id) return String(q.id);
  const url = String(req.url || "");
  const pathOnly = url.split("?")[0];
  const parts = pathOnly.split("/").filter(Boolean);
  const idx = parts.indexOf("status");
  if (idx >= 0 && parts[idx + 1]) return parts[idx + 1];
  return "";
}

async function handler(req, res) {
  if (req.method !== "GET") {
    return methodNotAllowed(res, "GET");
  }
  if (bodyTooLarge(req)) {
    return json(res, 413, { ok: false, error: "too_large" });
  }

  const runtime = getRuntime();
  if (!hitApiRateLimit(req, res, runtime)) return;

  const resolved = await resolveRequestSession(req, runtime.auth);
  if (!resolved || !resolved.signed_in || !resolved.user || !resolved.user.id) {
    return json(res, 401, { ok: false, error: "auth_required" });
  }

  const stack = buildCheckoutStack({ runtime: runtime });
  if (!stack.ok) {
    return json(res, 503, { ok: false, error: stack.error || "service_unavailable" });
  }

  try {
    const result = await stack.checkout.getStatus({
      userId: resolved.user.id,
      attemptId: attemptIdFromReq(req)
    });
    if (!result.ok) {
      return json(res, result.status || 400, {
        ok: false,
        error: result.error || "status_failed"
      });
    }
    return json(res, 200, result);
  } catch (_err) {
    return json(res, 500, { ok: false, error: "server_error" });
  }
}

module.exports = handler;
