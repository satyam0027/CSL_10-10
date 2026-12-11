"use strict";

const {
  getRuntime,
  guardMutation,
  json,
  readJsonBody,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const { createOnboardingService, isValidLocale, isValidCountry, isValidTimezone } =
  require("../../_lib/onboarding-service");

const AGE_GROUPS = [
  "18-24",
  "25-34",
  "35-44",
  "45-54",
  "55-64",
  "65-plus",
  "prefer_not_to_say"
];

const GENDERS = ["woman", "man", "non_binary", "prefer_not_to_say", "self_describe"];

function memberTypeFromEntitlements(entitlementSkus) {
  const { membershipTier, ROLE_LABELS } = require("../../_lib/roles");
  const tier = membershipTier([], entitlementSkus || []);
  return {
    member_type: tier,
    member_type_label: ROLE_LABELS[tier] || (tier === "daily_member" ? "Daily Member" : "Free member")
  };
}

function serializeMember(user, profile, entitlementSkus) {
  const type = memberTypeFromEntitlements(entitlementSkus);
  return {
    display_id: user.display_id,
    display_name: (profile && profile.display_name) || null,
    locale: (profile && profile.locale) || null,
    country_code: (profile && profile.country_code) || null,
    timezone: (profile && profile.timezone) || null,
    city: (profile && profile.city) || null,
    age_group: (profile && profile.age_group) || null,
    gender: (profile && profile.gender) || null,
    status: user.status,
    member_type: type.member_type,
    member_type_label: type.member_type_label,
    created_at: user.created_at || null,
    last_login_at: user.last_login_at || null,
    registration_source: user.registration_source || null,
    public_profile: false
  };
}

async function activeEntitlementSkus(store, userId) {
  if (!store || !store.listEntitlementsForUser) return [];
  const { isEntitlementActive, isProductActive } = require("../../_lib/entitlements");
  const rows = await store.listEntitlementsForUser(userId);
  const now = Date.now();
  const skus = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!isEntitlementActive(row, now)) continue;
    const product = store.getProductById ? await store.getProductById(row.product_id) : null;
    if (!product || !isProductActive(product)) continue;
    skus.push(product.sku);
  }
  return skus;
}

function isValidAgeGroup(value) {
  if (value === null || value === "") return true;
  return AGE_GROUPS.indexOf(String(value)) !== -1;
}

function isValidGender(value) {
  if (value === null || value === "") return true;
  return GENDERS.indexOf(String(value)) !== -1;
}

module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  const { auth, store } = runtime;
  const onboarding = createOnboardingService({ store: store });

  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, runtime.env, resolved, token);
  if (!resolved.signed_in) {
    const error =
      resolved.reason === "expired"
        ? { ok: false, signed_in: false, error: "session_expired", message: "Please sign in again." }
        : resolved.reason === "device_mismatch"
          ? {
              ok: false,
              signed_in: false,
              error: "device_mismatch",
              message: resolved.message || "Please sign in again on this device."
            }
          : { ok: false, signed_in: false, error: "unauthorized", message: "Please sign in again." };
    return json(res, 401, error);
  }

  if (req.method === "GET") {
    const status = await onboarding.getStatus(resolved.user.id);
    const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
    const { normalizeGrants, requiresMfa } = require("../../_lib/roles");
    const grants = normalizeGrants(roleRows);
    const mfaNeeded = requiresMfa(roleRows);
    const entitlementSkus = await activeEntitlementSkus(store, resolved.user.id);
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
      mfa_verified: !!(resolved.session && resolved.session.mfa_verified_at),
      // Count only — never notification bodies (keeps private copy out of clients/SW).
      unread_notifications: unreadNotifications,
      member: serializeMember(resolved.user, resolved.profile, entitlementSkus),
      onboarding: {
        status: status.status,
        needs_onboarding: status.needs_onboarding
      },
      options: {
        age_groups: AGE_GROUPS.slice(),
        genders: GENDERS.slice()
      }
    });
  }

  if (req.method !== "PATCH") {
    return methodNotAllowed(res, "GET, PATCH");
  }
  if (!guardMutation(req, res, runtime.env, ["PATCH"])) return;

  const body = readJsonBody(req);
  const patch = {};
  const fields = [];

  if (Object.prototype.hasOwnProperty.call(body, "display_name")) {
    patch.display_name = String(body.display_name || "").trim().slice(0, 120) || null;
  }
  if (Object.prototype.hasOwnProperty.call(body, "locale")) {
    if (!isValidLocale(body.locale)) fields.push("locale");
    else patch.locale = body.locale;
  }
  if (Object.prototype.hasOwnProperty.call(body, "country_code")) {
    if (!isValidCountry(body.country_code)) fields.push("country_code");
    else patch.country_code = body.country_code;
  }
  if (Object.prototype.hasOwnProperty.call(body, "timezone")) {
    if (!isValidTimezone(body.timezone)) fields.push("timezone");
    else patch.timezone = body.timezone;
  }
  if (Object.prototype.hasOwnProperty.call(body, "city")) {
    patch.city = String(body.city || "").trim().slice(0, 80) || null;
  }
  if (Object.prototype.hasOwnProperty.call(body, "age_group")) {
    const raw = body.age_group === "" || body.age_group === null ? null : String(body.age_group);
    if (!isValidAgeGroup(raw)) fields.push("age_group");
    else patch.age_group = raw;
  }
  if (Object.prototype.hasOwnProperty.call(body, "gender")) {
    const raw = body.gender === "" || body.gender === null ? null : String(body.gender);
    if (!isValidGender(raw)) fields.push("gender");
    else patch.gender = raw;
  }

  // Members cannot edit automatic account metadata via this endpoint.
  if (
    Object.prototype.hasOwnProperty.call(body, "created_at") ||
    Object.prototype.hasOwnProperty.call(body, "last_login_at") ||
    Object.prototype.hasOwnProperty.call(body, "registration_source") ||
    Object.prototype.hasOwnProperty.call(body, "status") ||
    Object.prototype.hasOwnProperty.call(body, "display_id") ||
    Object.prototype.hasOwnProperty.call(body, "member_type")
  ) {
    return json(res, 422, {
      ok: false,
      error: "validation",
      message: "Account metadata is recorded automatically and cannot be edited here."
    });
  }

  if (fields.length) {
    return json(res, 422, { ok: false, error: "validation", fields: fields });
  }

  if (!Object.keys(patch).length) {
    return json(res, 422, { ok: false, error: "validation", message: "No profile fields to update." });
  }

  const profile = await store.updateProfile(resolved.user.id, patch);
  const entitlementSkus = await activeEntitlementSkus(store, resolved.user.id);
  return json(res, 200, {
    ok: true,
    member: serializeMember(resolved.user, profile, entitlementSkus)
  });
};

module.exports.AGE_GROUPS = AGE_GROUPS;
module.exports.GENDERS = GENDERS;
module.exports.serializeMember = serializeMember;
module.exports.memberTypeFromEntitlements = memberTypeFromEntitlements;
