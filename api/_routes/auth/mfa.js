"use strict";

const {
  getRuntime,
  guardPost,
  json,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie,
  hitApiRateLimit,
  logDeviceMismatch
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const { requireSignedIn } = require("../../_lib/authorize");
const { requiresMfa, normalizeGrants } = require("../../_lib/roles");
const { readJsonBody } = require("../../_lib/http");
const { mfaSessionFailure } = require("../../_lib/auth-service");

module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  const { env, auth, store } = runtime;
  if (!hitApiRateLimit(req, res, runtime)) return;
  const token = sessionTokenFromReq(req);
  const opts = sessionOptsFromReq(req);
  const resolved = await auth.resolveSession(token, opts);
  maybeRenewSessionCookie(res, env, resolved, token);
  if (!resolved.signed_in && resolved.reason === "device_mismatch") {
    await logDeviceMismatch(req, runtime, "mfa");
  }

  if (req.method === "GET") {
    const denied = requireSignedIn(resolved);
    if (denied) return json(res, denied.status, denied.body);
    const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
    const grants = normalizeGrants(roleRows);
    const mfaNeeded = requiresMfa(roleRows);
    const enrolled = mfaNeeded && store.getMfaSecret
      ? !!(await store.getMfaSecret(resolved.user.id))
      : false;
    return json(res, 200, {
      ok: true,
      mfa_required: mfaNeeded,
      mfa_enrolled: enrolled,
      mfa_verified: !!(resolved.session && resolved.session.mfa_verified_at),
      roles: grants.roles,
      admin_sub_roles: grants.admin_sub_roles,
      session_kind: (resolved.session && resolved.session.session_kind) || "member"
    });
  }

  if (req.method !== "POST") {
    return methodNotAllowed(res, "GET, POST");
  }
  if (!guardPost(req, res, env)) return;

  const body = readJsonBody(req);
  const action = String(body.action || "").trim();

  if (action === "enroll_start" || action === "enroll_confirm" || action === "verify") {
    if (!resolved.signed_in) {
      const denied = mfaSessionFailure(resolved);
      return json(res, denied.status, denied.body);
    }
  }

  if (action === "enroll_start") {
    const result = await auth.startMfaEnrollment(token, opts);
    return json(res, result.status, result.body);
  }
  if (action === "enroll_confirm") {
    const result = await auth.confirmMfaEnrollment(
      token,
      { secret: body.secret, code: body.code },
      opts
    );
    return json(res, result.status, result.body);
  }
  if (action === "verify") {
    const result = await auth.verifyMfaTotp(token, { code: body.code }, opts);
    return json(res, result.status, result.body);
  }

  return json(res, 422, {
    ok: false,
    error: "validation",
    message: "action must be enroll_start, enroll_confirm, or verify."
  });
};
