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
const { createLearningLibraryService } = require("../../_lib/learning-library-service");

/**
 * GET /api/member/learning?view=library
 * Signed-in member learning library: published modules, card fields only, plus
 * this member's own saved / progress / last-viewed state. Read-only.
 * Search and filters run in the browser; no search text is accepted here.
 *
 * GET /api/member/learning?view=module&m=<slug>
 * One published module for the module page. Every "not available" case gets
 * the same 404. Member actions (open, save, complete) go through
 * /api/member/activity.
 *
 * GET /api/member/learning?view=pathways
 * Published pathways with "X of N completed" for this member.
 *
 * GET /api/member/learning?view=pathway&p=<slug>
 * One published pathway: ordered module cards, progress and the next module.
 * Every "not available" case gets the same 404 as modules.
 */

const VIEWS = ["library", "module", "pathways", "pathway"];
const FAIL_REASONS = {
  library: "library_failed",
  module: "module_failed",
  pathways: "pathways_failed",
  pathway: "pathway_failed"
};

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

  if (req.method !== "GET") {
    return methodNotAllowed(res, "GET");
  }

  const { env, auth, store } = runtime;
  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);

  if (!resolved.signed_in && resolved.reason === "device_mismatch") {
    await logDeviceMismatch(req, runtime, "member/learning");
  }
  const denied = requireSignedIn(resolved);
  if (denied) return json(res, denied.status, denied.body);

  const view = queryValue(req, "view") || "library";
  if (VIEWS.indexOf(view) === -1) {
    return json(res, 422, { ok: false, error: "validation", fields: ["view"], allowed: VIEWS.slice() });
  }

  const library = createLearningLibraryService(store);
  try {
    let result;
    if (view === "module") result = await library.moduleForMember(resolved.user, queryValue(req, "m"));
    else if (view === "pathways") result = await library.pathwaysForMember(resolved.user);
    else if (view === "pathway") result = await library.pathwayForMember(resolved.user, queryValue(req, "p"));
    else result = await library.libraryForMember(resolved.user);
    return json(res, result.status, result.body);
  } catch (err) {
    safeLog("member_learning:fail", {
      reason: FAIL_REASONS[view],
      db_code: err && typeof err.code === "string" ? err.code.slice(0, 12) : null
    });
    return json(res, 500, { ok: false, error: "unavailable" });
  }
};

module.exports.VIEWS = VIEWS;
