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
const { requireSignedIn } = require("../../_lib/authorize");
const { createPracticeLibraryService } = require("../../_lib/practice-library-service");

/**
 * GET /api/member/practices
 * Signed-in member library. Published practices the member may access.
 * Public fields only. Search text is never accepted, stored or logged here.
 */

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

  const denied = requireSignedIn(resolved);
  if (denied) return json(res, denied.status, denied.body);

  const library = createPracticeLibraryService(store);
  try {
    const result = await library.listForMember(resolved.user);
    return json(res, result.status, result.body);
  } catch (_err) {
    return json(res, 500, { ok: false, error: "unavailable" });
  }
};
