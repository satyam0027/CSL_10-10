"use strict";

const {
  getRuntime,
  guardPost,
  json,
  readJsonBody,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const {
  actorFromResolved,
  requireSignedIn,
  requirePermission
} = require("../../_lib/authorize");
const { ROLES, ADMIN_SUB_ROLES } = require("../../_lib/roles");
const { writeAudit } = require("../../_lib/audit");

/**
 * Grant elevated roles. Owner admin + MFA required.
 * Never trusts a member id from the URL alone for the actor — identity is session-bound.
 */
module.exports = async function handler(req, res) {
  noStore(res);
  if (req.method !== "POST") {
    return methodNotAllowed(res, "POST");
  }

  const { env, auth, store } = getRuntime();
  if (!guardPost(req, res, env)) return;

  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);

  const signedIn = requireSignedIn(resolved);
  if (signedIn) return json(res, signedIn.status, signedIn.body);

  const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
  const actor = actorFromResolved(resolved, roleRows);
  const forbidden = requirePermission(actor, "admin:owner");
  if (forbidden) return json(res, forbidden.status, forbidden.body);

  const body = readJsonBody(req);
  const subjectDisplayId = String(body.subject_display_id || "").trim();
  const role = String(body.role || "").trim();
  const adminSubRole = body.admin_sub_role
    ? String(body.admin_sub_role).trim()
    : null;

  if (
    !subjectDisplayId ||
    ROLES.indexOf(role) === -1 ||
    role === "free_member" ||
    role === "daily_member"
  ) {
    return json(res, 422, {
      ok: false,
      error: "validation",
      message: "Provide subject_display_id and an elevated role (expert|staff|admin)."
    });
  }
  if (role === "admin") {
    if (!adminSubRole || ADMIN_SUB_ROLES.indexOf(adminSubRole) === -1) {
      return json(res, 422, {
        ok: false,
        error: "validation",
        message: "admin grants require a valid admin_sub_role."
      });
    }
  }

  const subject = store.findUserByDisplayId
    ? await store.findUserByDisplayId(subjectDisplayId)
    : null;
  if (!subject) {
    return json(res, 404, { ok: false, error: "subject_not_found" });
  }

  const grant = await store.grantRole(subject.id, role, role === "admin" ? adminSubRole : null);
  await writeAudit(store, {
    actor_user_id: resolved.user.id,
    subject_user_id: subject.id,
    action: "role_granted",
    resource_type: "roles_permissions",
    resource_id: grant.id,
    details: { role: role, admin_sub_role: adminSubRole || null }
  });

  return json(res, 200, {
    ok: true,
    grant: {
      subject_display_id: subject.display_id,
      role: grant.role,
      admin_sub_role: grant.admin_sub_role || null,
      granted_at: grant.granted_at
    }
  });
};
