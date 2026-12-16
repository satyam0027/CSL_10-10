"use strict";

const {
  getRuntime,
  json,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie,
  logDeviceMismatch
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");

module.exports = async function handler(req, res) {
  noStore(res);
  if (req.method !== "GET") {
    return methodNotAllowed(res, "GET");
  }

  const runtime = getRuntime();
  const { env, auth } = runtime;
  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);

  if (!resolved.signed_in) {
    if (resolved.reason === "device_mismatch") {
      await logDeviceMismatch(req, runtime, "me");
    }
    return json(res, resolved.reason === "suspended" ? 403 : 401, {
      ok: false,
      signed_in: false,
      error:
        resolved.reason === "expired"
          ? "session_expired"
          : resolved.reason === "device_mismatch"
            ? "device_mismatch"
            : resolved.reason === "suspended"
              ? "suspended"
              : "unauthorized",
      message: resolved.message || "Please sign in again.",
      support: resolved.support
    });
  }

  const { store } = getRuntime();
  const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
  const { normalizeGrants, requiresMfa } = require("../../_lib/roles");
  const grants = normalizeGrants(roleRows);
  const mfaNeeded = requiresMfa(roleRows);
  const mfaEnrolled =
    mfaNeeded && store.getMfaSecret ? !!(await store.getMfaSecret(resolved.user.id)) : false;

  let unreadNotifications = 0;
  if (store.countUnreadNotifications) {
    try {
      unreadNotifications = await store.countUnreadNotifications(resolved.user.id);
    } catch (_err) {
      unreadNotifications = 0;
    }
  }

  return json(res, 200, {
    ok: true,
    signed_in: true,
    recent_reauth: !!resolved.recent_reauth,
    session_kind: (resolved.session && resolved.session.session_kind) || "member",
    roles: grants.roles,
    admin_sub_roles: grants.admin_sub_roles,
    mfa_required: mfaNeeded,
    mfa_enrolled: mfaEnrolled,
    mfa_verified: !!(resolved.session && resolved.session.mfa_verified_at),
    // Count only — never notification bodies (not for SW cache / analytics).
    unread_notifications: unreadNotifications,
    member: {
      display_id: resolved.user.display_id,
      display_name: (resolved.profile && resolved.profile.display_name) || null,
      locale: (resolved.profile && resolved.profile.locale) || null,
      status: resolved.user.status
    }
  });
};
