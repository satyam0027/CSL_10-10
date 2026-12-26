"use strict";

const {
  getRuntime,
  guardPost,
  json,
  readJsonBody,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie,
  hitApiRateLimit,
  logDeviceMismatch
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const { requireSignedIn } = require("../../_lib/authorize");
const { safeLog } = require("../../_lib/safe-log");
const { createMemberBookingService } = require("../../_lib/member-booking-service");

/**
 * GET  /api/member/appointments            this member's upcoming and past sessions
 * GET  /api/member/appointments?id=<id>    one of this member's sessions; anyone else's id is the same 404
 * POST /api/member/appointments  { action: "book", ... }   free services only
 *
 * The member id is taken from the session and never from the request body.
 */

const BODY_LIMIT = 8000;

function queryValue(req, name) {
  const raw = req.query && req.query[name] != null ? req.query[name] : null;
  if (raw != null) return String(Array.isArray(raw) ? raw[0] : raw);
  try {
    return new URL(req.url || "/", "http://localhost").searchParams.get(name) || "";
  } catch (_err) {
    return "";
  }
}

module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  if (!hitApiRateLimit(req, res, runtime)) return;

  const { env, auth, store } = runtime;
  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);
  if (!resolved.signed_in && resolved.reason === "device_mismatch") {
    await logDeviceMismatch(req, runtime, "member/appointments");
  }
  const denied = requireSignedIn(resolved);
  if (denied) return json(res, denied.status, denied.body);

  const booking = createMemberBookingService({ store: store, env: env });

  try {
    if (req.method === "GET") {
      const id = queryValue(req, "id");
      const result = id
        ? await booking.getAppointment(resolved.user.id, id)
        : await booking.listAppointments(resolved.user.id);
      return json(res, result.status, result.body);
    }

    if (req.method !== "POST") return methodNotAllowed(res, "GET, POST");
    if (!guardPost(req, res, env, { maxBody: BODY_LIMIT })) return;
    const body = readJsonBody(req) || {};
    if (String(body.action || "") !== "book") {
      return json(res, 422, { ok: false, error: "validation", fields: ["action"], allowed: ["book"] });
    }
    const result = await booking.book(resolved.user.id, body);
    return json(res, result.status, result.body);
  } catch (err) {
    safeLog("member_appointments:fail", {
      reason: req.method === "POST" ? "book" : "read",
      db_code: err && typeof err.code === "string" ? err.code.slice(0, 12) : null
    });
    return json(res, 500, { ok: false, error: "unavailable", message: "Something went wrong. Please try again." });
  }
};
