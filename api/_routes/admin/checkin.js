"use strict";

const {
  getRuntime,
  json,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie,
  hitApiRateLimit
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const {
  actorFromResolved,
  requireSignedIn,
  requirePermission
} = require("../../_lib/authorize");
const { serviceDb } = require("../../_lib/checkin-db");
const { adminSummary } = require("../../_lib/checkin-analytics");
const { safeLog } = require("../../_lib/safe-log");

/**
 * Admin view of the Life Reset Check-in: counts, completion rate, drop-off by
 * question number and report sales totals. Staff and admin only (checked here,
 * on the server, with MFA). There is no endpoint that returns a person's answers
 * or scores; this one never reads the answer or score tables.
 */
module.exports = async function handler(req, res) {
  noStore(res);
  if (req.method !== "GET") return methodNotAllowed(res, "GET");

  const runtime = getRuntime();
  const { env, auth, store } = runtime;
  if (!hitApiRateLimit(req, res, runtime)) return;

  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);

  const signedIn = requireSignedIn(resolved);
  if (signedIn) return json(res, signedIn.status, signedIn.body);

  const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
  const actor = actorFromResolved(resolved, roleRows);
  const forbidden = requirePermission(actor, "checkin:analytics_read");
  if (forbidden) return json(res, forbidden.status, forbidden.body);

  const db = serviceDb(env);
  if (!db) return json(res, 503, { ok: false, error: "service_unavailable" });

  let days = 30;
  try {
    const url = new URL(req.url || "/", "https://curesoullife.org");
    days = url.searchParams.get("days") || 30;
  } catch (_err) {
    days = 30;
  }

  try {
    return json(res, 200, await adminSummary(db, { days: days }));
  } catch (err) {
    safeLog("admin_checkin_summary_error", {
      error_code: err && err.code ? String(err.code).slice(0, 60) : "server_error"
    });
    return json(res, 500, { ok: false, error: "server_error" });
  }
};
