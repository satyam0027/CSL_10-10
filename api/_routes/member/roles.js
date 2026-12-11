"use strict";

const {
  getRuntime,
  json,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const { actorFromResolved, requireSignedIn } = require("../../_lib/authorize");
const { normalizeGrants, requiresMfa } = require("../../_lib/roles");

module.exports = async function handler(req, res) {
  noStore(res);
  if (req.method !== "GET") {
    return methodNotAllowed(res, "GET");
  }

  const { env, auth, store } = getRuntime();
  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);

  const denied = requireSignedIn(resolved);
  if (denied) return json(res, denied.status, denied.body);

  const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
  const grants = normalizeGrants(roleRows);
  const actor = actorFromResolved(resolved, roleRows);

  return json(res, 200, {
    ok: true,
    roles: grants.roles,
    admin_sub_roles: grants.admin_sub_roles,
    mfa_required: requiresMfa(roleRows),
    mfa_verified: !!(actor && actor.mfa_verified),
    session_kind: (resolved.session && resolved.session.session_kind) || "member",
    grants: roleRows.map(function (row) {
      return {
        role: row.role,
        admin_sub_role: row.admin_sub_role || null,
        granted_at: row.granted_at || null
      };
    })
  });
};
