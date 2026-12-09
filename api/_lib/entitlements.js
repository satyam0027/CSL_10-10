"use strict";

/**
 * Per-product entitlements — never a bare free/premium flag.
 * Access for paid products comes only from server-verified rows
 * (payment webhook later). Client success pages never grant access.
 */

function isEntitlementActive(row, nowMs) {
  if (!row) return false;
  if (String(row.status || "") !== "active") return false;
  const now = nowMs == null ? Date.now() : nowMs;
  if (row.starts_at && Date.parse(row.starts_at) > now) return false;
  if (row.ends_at && Date.parse(row.ends_at) <= now) return false;
  if (row.usage_limit != null && Number(row.usage_count || 0) >= Number(row.usage_limit)) {
    return false;
  }
  return true;
}

/** Product catalogue row is sellable/usable only with a configured legal entity. */
function isProductActive(product) {
  if (!product) return false;
  if (!product.is_published) return false;
  if (!product.legal_entity_id) return false;
  return true;
}

/**
 * Decide paid product access from entitlement rows + product entity gating.
 * Expiry of one entitlement does not remove free library or other purchases.
 */
function hasActiveProductEntitlement(entitlements, product, nowMs) {
  if (!isProductActive(product)) {
    return { allowed: false, reason: "product_inactive_until_legal_entity" };
  }
  const rows = Array.isArray(entitlements) ? entitlements : [];
  const match = rows.find(function (row) {
    return (
      String(row.product_id) === String(product.id) &&
      isEntitlementActive(row, nowMs)
    );
  });
  if (!match) {
    return { allowed: false, reason: "paid_product_required" };
  }
  // order/subscription must carry a purchase reference (server-verified later).
  if (
    (match.source === "order" || match.source === "subscription") &&
    !match.purchase_reference
  ) {
    return { allowed: false, reason: "purchase_not_verified" };
  }
  return { allowed: true, reason: "entitlement_active", entitlement: match };
}

function summarizeEntitlement(row, product) {
  return {
    id: row.id,
    product_id: row.product_id,
    product_sku: product && product.sku ? product.sku : null,
    product_title: product && product.title ? product.title : null,
    member_user_id: row.user_id,
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    status: row.status,
    purchase_reference: row.purchase_reference || null,
    usage_limit: row.usage_limit == null ? null : row.usage_limit,
    usage_count: row.usage_count || 0,
    source: row.source,
    active: isEntitlementActive(row)
  };
}

module.exports = {
  isEntitlementActive,
  isProductActive,
  hasActiveProductEntitlement,
  summarizeEntitlement
};
