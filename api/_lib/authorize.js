"use strict";

const { hasPermission, hasRole, requiresMfa } = require("./roles");

/**
 * API authorization helpers. Hiding a button is not security —
 * every private route must call these (or equivalent) after session resolve.
 */

function deny(status, error, message) {
  return {
    ok: false,
    status: status,
    body: { ok: false, error: error, message: message || undefined }
  };
}

function grantsFromActor(actor) {
  const roles = (actor && actor.roles) || [];
  const subs = (actor && actor.admin_sub_roles) || [];
  return roles
    .map(function (role) {
      return { role: role };
    })
    .concat(
      subs.map(function (sub) {
        return { role: "admin", admin_sub_role: sub };
      })
    );
}

function actorFromResolved(resolved, roleRows) {
  if (!resolved || !resolved.signed_in) return null;
  const { normalizeGrants } = require("./roles");
  const grants = normalizeGrants(roleRows || []);
  return {
    user: resolved.user,
    session: resolved.session,
    profile: resolved.profile,
    roles: grants.roles,
    admin_sub_roles: grants.admin_sub_roles,
    recent_reauth: !!resolved.recent_reauth,
    mfa_verified: !!(resolved.session && resolved.session.mfa_verified_at)
  };
}

function requireSignedIn(resolved) {
  if (!resolved || !resolved.signed_in) {
    return deny(
      401,
      resolved && resolved.reason === "expired" ? "session_expired" : "unauthorized",
      "Please sign in again."
    );
  }
  return null;
}

function requireMfaIfNeeded(actor) {
  if (!actor) return deny(401, "unauthorized");
  if (!requiresMfa(grantsFromActor(actor))) return null;
  if (!actor.mfa_verified) {
    return deny(
      403,
      "mfa_required",
      "TOTP multi-factor authentication is required for staff and experts."
    );
  }
  return null;
}

function requirePermission(actor, permission) {
  if (!actor) return deny(401, "unauthorized");
  const mfa = requireMfaIfNeeded(actor);
  if (mfa) return mfa;
  if (!hasPermission(grantsFromActor(actor), permission)) {
    return deny(403, "forbidden", "You do not have permission for this action.");
  }
  return null;
}

function requireRole(actor, role) {
  if (!actor) return deny(401, "unauthorized");
  const mfa = requireMfaIfNeeded(actor);
  if (mfa) return mfa;
  if (!hasRole(grantsFromActor(actor), role)) {
    return deny(403, "forbidden", "Role required: " + role);
  }
  return null;
}

module.exports = {
  actorFromResolved,
  requireSignedIn,
  requireMfaIfNeeded,
  requirePermission,
  requireRole,
  deny,
  grantsFromActor
};
