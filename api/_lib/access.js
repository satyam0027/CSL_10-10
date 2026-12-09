"use strict";

const catalog = require("../../js/content-catalog.js");

/**
 * Server-side access decision from content.access_level tag.
 * Audio for gated content must call this before delivery (Part 06).
 *
 * @param {object|null} member - { id, status, entitlements?: string[], membership?: string } or null
 * @param {object|string} content - catalogue row or content id
 * @returns {{ allowed: boolean, access_level: string, reason: string, requires: string|null, content_id: string|null }}
 */
function access(member, content) {
  const item =
    typeof content === "string" ? catalog.getById(content) : content && content.id ? content : null;

  if (!item || !item.id) {
    return {
      allowed: false,
      access_level: "unknown",
      reason: "content_not_found",
      requires: null,
      content_id: null
    };
  }

  const level = String(item.access_level || "");
  if (catalog.ACCESS_LEVELS.indexOf(level) === -1) {
    return {
      allowed: false,
      access_level: level || "unknown",
      reason: "invalid_access_level",
      requires: null,
      content_id: item.id
    };
  }

  if (level === "open") {
    if (item.id.indexOf("practice:") === 0 && !catalog.isPlayable(item)) {
      return {
        allowed: false,
        access_level: level,
        reason: "coming_soon",
        requires: null,
        content_id: item.id
      };
    }
    return {
      allowed: true,
      access_level: level,
      reason: "open",
      requires: null,
      content_id: item.id
    };
  }

  const signedIn = !!(member && member.id && member.status === "active");
  if (!signedIn) {
    return {
      allowed: false,
      access_level: level,
      reason: "registration_required",
      requires: level,
      content_id: item.id
    };
  }

  if (member.status === "suspended" || member.status === "closed") {
    return {
      allowed: false,
      access_level: level,
      reason: "account_" + member.status,
      requires: level,
      content_id: item.id
    };
  }

  if (level === "free_member") {
    return {
      allowed: true,
      access_level: level,
      reason: "free_member",
      requires: null,
      content_id: item.id
    };
  }

  const entitlements = (member.entitlements || []).map(String);
  const membership = String(member.membership || "");

  if (level === "daily_member") {
    const ok =
      membership === "daily" ||
      entitlements.indexOf("membership:daily") !== -1 ||
      entitlements.indexOf("daily_member") !== -1;
    return {
      allowed: ok,
      access_level: level,
      reason: ok ? "daily_member" : "daily_membership_required",
      requires: ok ? null : "daily_member",
      content_id: item.id
    };
  }

  // paid_product — entitlement SKUs only (server-verified rows → active SKUs).
  // Never grant from a client payment success page.
  const sku = item.product_sku || item.id;
  const ok =
    entitlements.indexOf(sku) !== -1 ||
    entitlements.indexOf("product:" + sku) !== -1 ||
    entitlements.indexOf(item.id) !== -1;
  return {
    allowed: ok,
    access_level: level,
    reason: ok ? "paid_product" : "paid_product_required",
    requires: ok ? null : "paid_product",
    content_id: item.id
  };
}

/** Page view of an open practice is always allowed (Coming Soon UI if not playable). */
function canViewPracticePage(practice) {
  if (!practice) return false;
  return practice.access_level === "open" || practice.access_level === "free_member";
}

module.exports = {
  access,
  canViewPracticePage,
  catalog
};
