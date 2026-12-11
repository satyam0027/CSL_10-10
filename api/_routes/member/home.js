"use strict";

const {
  getRuntime,
  json,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const { buildHomeDashboard } = require("../../_lib/dashboard-home");

/**
 * GET /api/member/home
 * First-screen Home dashboard only. No notification bodies, no full entitlement dump.
 * Works for visitors (public catalogue slices) and signed-in members.
 */
module.exports = async function handler(req, res) {
  noStore(res);
  if (req.method !== "GET") {
    return methodNotAllowed(res, "GET");
  }

  const runtime = getRuntime();
  const { env, auth, store } = runtime;
  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);

  const payload = await buildHomeDashboard(store, {
    signed_in: !!(resolved && resolved.signed_in),
    user: resolved && resolved.user,
    profile: resolved && resolved.profile
  });

  return json(res, 200, payload);
};
