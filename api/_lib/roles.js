"use strict";

/**
 * One role model for all parts.
 * visitor = unauthenticated (not stored in roles_permissions).
 * free_member / daily_member / expert / staff / admin are grants on users rows.
 * Experts see only records assigned to them (RLS + authorize).
 */

const ROLES = ["free_member", "daily_member", "expert", "staff", "admin"];

/** Legacy role strings still accepted when reading older grants. */
const LEGACY_ROLE_MAP = {
  member: "free_member",
  instructor: "staff"
};

const ADMIN_SUB_ROLES = [
  "owner",
  "content",
  "support",
  "scheduling",
  "finance",
  "privacy",
  "expert_ops"
];

/** Staff sub-roles (non-admin operational staff). */
const STAFF_SUB_ROLES = ["instructor", "ops", "support"];

/** Elevated roles that require TOTP MFA and short sessions. */
const MFA_REQUIRED_ROLES = ["expert", "staff", "admin"];

const ROLE_LABELS = {
  visitor: "Visitor",
  free_member: "Free member",
  daily_member: "Daily Member",
  expert: "Expert",
  staff: "Staff",
  admin: "Admin"
};

/**
 * Permission codes used by API guards.
 */
const PERMISSIONS = {
  "member:read_own": ["free_member", "daily_member", "expert", "staff", "admin"],
  "member:write_own": ["free_member", "daily_member", "expert", "staff", "admin"],

  // Part 8: expert-only. Admins see booking details through admin:* permissions,
  // never an expert's assigned records or what members chose to share.
  "expert:calendar": ["expert"],
  "expert:appointments_assigned": ["expert"],
  "expert:member_shared_fields": ["expert"],

  "staff:courses_assigned": ["staff", "admin"],
  "staff:enrolment_progress": ["staff", "admin"],
  // legacy alias
  "instructor:courses_assigned": ["staff", "admin"],
  "instructor:enrolment_progress": ["staff", "admin"],

  // Check-in analytics: counts only (no individual answers or scores).
  "checkin:analytics_read": ["staff", "admin"],

  // Part 6 practices CMS — no new roles; staff and admin only.
  "practice:edit": ["staff", "admin"],
  "practice:review": ["staff", "admin"],
  "practice:publish": ["staff", "admin"],

  // Part 7 learning modules and IP register — no new roles; staff and admin only.
  "module:edit": ["staff", "admin"],
  "module:review": ["staff", "admin"],
  "module:publish": ["staff", "admin"],
  "ip:manage": ["staff", "admin"],

  "admin:console": ["admin"],
  "admin:owner": ["admin"],
  "admin:content": ["admin"],
  "admin:support": ["admin"],
  "admin:scheduling": ["admin"],
  "admin:finance": ["admin"],
  "admin:privacy": ["admin"],
  "admin:expert_ops": ["admin"],
  "admin:members": ["admin"],
  "admin:members_export": ["admin"]
};

const MEMBERS_CONSOLE_SUB_ROLES = ["support", "privacy", "owner"];
const MEMBERS_EXPORT_SUB_ROLES = ["privacy", "owner"];

const ADMIN_SUB_PERMISSION = {
  owner: "admin:owner",
  content: "admin:content",
  support: "admin:support",
  scheduling: "admin:scheduling",
  finance: "admin:finance",
  privacy: "admin:privacy",
  expert_ops: "admin:expert_ops"
};

function canonicalizeRole(role) {
  const raw = String(role || "");
  if (LEGACY_ROLE_MAP[raw]) return LEGACY_ROLE_MAP[raw];
  return raw;
}

function normalizeGrants(rows) {
  const grants = Array.isArray(rows) ? rows : [];
  const roles = new Set();
  const subRoles = new Set();
  grants.forEach(function (row) {
    if (!row || row.revoked_at) return;
    const role = canonicalizeRole(row.role);
    if (ROLES.indexOf(role) !== -1) roles.add(role);
    if (row.admin_sub_role && ADMIN_SUB_ROLES.indexOf(row.admin_sub_role) !== -1) {
      subRoles.add(row.admin_sub_role);
    }
  });
  // Every signed-in account is at least a free member.
  roles.add("free_member");
  return {
    roles: Array.from(roles),
    admin_sub_roles: Array.from(subRoles)
  };
}

function requiresMfa(grants) {
  const { roles } = normalizeGrants(grants);
  return roles.some(function (role) {
    return MFA_REQUIRED_ROLES.indexOf(role) !== -1;
  });
}

function isStaffSessionRole(grants) {
  return requiresMfa(grants);
}

function hasPermission(grants, permission) {
  const allowedRoles = PERMISSIONS[permission];
  if (!allowedRoles) return false;
  const { roles, admin_sub_roles } = normalizeGrants(grants);

  if (permission.indexOf("admin:") === 0 && permission !== "admin:console") {
    if (roles.indexOf("admin") === -1) return false;
    if (permission === "admin:owner") return admin_sub_roles.indexOf("owner") !== -1;
    if (permission === "admin:members") {
      return MEMBERS_CONSOLE_SUB_ROLES.some(function (sub) {
        return admin_sub_roles.indexOf(sub) !== -1;
      });
    }
    if (permission === "admin:members_export") {
      return MEMBERS_EXPORT_SUB_ROLES.some(function (sub) {
        return admin_sub_roles.indexOf(sub) !== -1;
      });
    }
    const sub = Object.keys(ADMIN_SUB_PERMISSION).find(function (key) {
      return ADMIN_SUB_PERMISSION[key] === permission;
    });
    if (!sub) return false;
    return admin_sub_roles.indexOf(sub) !== -1 || admin_sub_roles.indexOf("owner") !== -1;
  }

  return allowedRoles.some(function (role) {
    return roles.indexOf(role) !== -1;
  });
}

function hasRole(grants, role) {
  return normalizeGrants(grants).roles.indexOf(canonicalizeRole(role)) !== -1;
}

/**
 * Resolve display membership tier for UI (not visitor).
 * Daily Member comes from membership / entitlement records (and skus), not from a role value.
 * TEST stores role "member" for all personas; staff/daily_member roles arrive in later parts.
 */
function membershipTier(_grants, entitlements) {
  const ents = (entitlements || []).map(String);
  for (let i = 0; i < ents.length; i += 1) {
    const e = ents[i].toLowerCase();
    if (
      e === "daily_member" ||
      e === "membership:daily" ||
      e === "membership:daily_member" ||
      e === "daily-member" ||
      e.indexOf("daily-member") !== -1 ||
      (e.indexOf("daily") !== -1 && e.indexOf("member") !== -1)
    ) {
      return "daily_member";
    }
  }
  return "free_member";
}

module.exports = {
  ROLES,
  LEGACY_ROLE_MAP,
  ADMIN_SUB_ROLES,
  STAFF_SUB_ROLES,
  MFA_REQUIRED_ROLES,
  ROLE_LABELS,
  PERMISSIONS,
  ADMIN_SUB_PERMISSION,
  MEMBERS_CONSOLE_SUB_ROLES,
  MEMBERS_EXPORT_SUB_ROLES,
  canonicalizeRole,
  normalizeGrants,
  requiresMfa,
  isStaffSessionRole,
  hasPermission,
  hasRole,
  membershipTier
};
