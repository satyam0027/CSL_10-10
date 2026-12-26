"use strict";

const {
  getRuntime,
  json,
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
 * GET /api/member/experts
 * Active experts with a verified credential, and their active services.
 * Test experts appear only when APP_ENV=test, and never when VERCEL_ENV=production.
 * Medical services are hidden while the medical switch is off. A price is
 * returned only when the fee is approved.
 *
 * GET /api/member/experts?view=service&service=<id>
 * One bookable service. Anything the member may not see is the same 404.
 *
 * GET /api/member/experts?view=slots&service=<id>&from=YYYY-MM-DD&to=YYYY-MM-DD&tz=<IANA>
 * Free slots only. Times are UTC, plus the expert's local time and the member's.
 */

const VIEWS = ["list", "service", "slots"];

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
  if (req.method !== "GET") return methodNotAllowed(res, "GET");

  const { env, auth, store } = runtime;
  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);
  if (!resolved.signed_in && resolved.reason === "device_mismatch") {
    await logDeviceMismatch(req, runtime, "member/experts");
  }
  const denied = requireSignedIn(resolved);
  if (denied) return json(res, denied.status, denied.body);

  const view = queryValue(req, "view") || "list";
  if (VIEWS.indexOf(view) === -1) {
    return json(res, 422, { ok: false, error: "validation", fields: ["view"], allowed: VIEWS.slice() });
  }

  const booking = createMemberBookingService({ store: store, env: env });
  try {
    let result;
    if (view === "service") result = await booking.getService(resolved.user.id, queryValue(req, "service"));
    else if (view === "slots") {
      result = await booking.listSlots(resolved.user.id, {
        service: queryValue(req, "service"),
        from: queryValue(req, "from"),
        to: queryValue(req, "to"),
        tz: queryValue(req, "tz")
      });
    } else result = await booking.listExperts(resolved.user.id);
    return json(res, result.status, result.body);
  } catch (err) {
    safeLog("member_experts:fail", {
      reason: view,
      db_code: err && typeof err.code === "string" ? err.code.slice(0, 12) : null
    });
    return json(res, 500, { ok: false, error: "unavailable", message: "Something went wrong. Please try again." });
  }
};

module.exports.VIEWS = VIEWS;
