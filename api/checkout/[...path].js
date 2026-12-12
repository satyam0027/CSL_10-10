"use strict";

/**
 * Checkout catch-all (counts as ONE Vercel function).
 *
 * IMPORTANT — Razorpay webhook HMAC:
 * `bodyParser: false` so Vercel does not JSON-parse the body before we read it.
 * The webhook handler calls `readRawBody(req)` and HMACs that exact utf8 string
 * with RAZORPAY_WEBHOOK_SECRET. Locally, `scripts/dev-server.mjs` sets `req.rawBody`.
 */

const { json } = require("../_lib/http");
const { segmentsFromReq } = require("../_lib/dispatch-route");
const { readRawBody } = require("../_lib/raw-body");
const { readJsonBody } = require("../_lib/http");

const routeMap = {
  create: require("../_routes/checkout/create"),
  status: require("../_routes/checkout/status"),
  confirm: require("../_routes/checkout/confirm"),
  webhook: require("../_routes/checkout/webhook"),
  jobs: require("../_routes/checkout/jobs"),
  fail: require("../_routes/checkout/fail")
};

async function ensureJsonBody(req) {
  if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
    return;
  }
  if (typeof req.rawBody === "string" && req.rawBody) {
    try {
      req.body = JSON.parse(req.rawBody);
    } catch (_err) {
      req.body = {};
    }
    return;
  }
  try {
    const raw = await readRawBody(req, { limit: 16000 });
    req.rawBody = raw;
    try {
      req.body = raw ? JSON.parse(raw) : {};
    } catch (_err) {
      req.body = {};
    }
  } catch (_err) {
    req.body = readJsonBody(req);
  }
}

async function handler(req, res) {
  const segments = segmentsFromReq(req, "path");
  if (!segments.length) {
    return json(res, 404, {
      ok: false,
      error: "not_found",
      message: "Unknown checkout route."
    });
  }

  const key = segments[0];
  const route = routeMap[key];
  if (!route) {
    return json(res, 404, {
      ok: false,
      error: "not_found",
      message: "Unknown checkout route: " + key,
      allowed: Object.keys(routeMap).sort()
    });
  }

  // /api/checkout/status/<attemptId>
  if (key === "status" && segments[1]) {
    req.query = Object.assign({}, req.query || {}, {
      attempt_id: segments[1],
      id: segments[1]
    });
  }

  if (key !== "status" && segments.length !== 1) {
    return json(res, 404, { ok: false, error: "not_found" });
  }
  if (key === "status" && segments.length > 2) {
    return json(res, 404, { ok: false, error: "not_found" });
  }

  // Webhook must keep raw bytes; other routes still need JSON.
  if (key !== "webhook") {
    await ensureJsonBody(req);
  }

  return route(req, res);
}

handler.config = {
  api: {
    bodyParser: false
  }
};

module.exports = handler;
