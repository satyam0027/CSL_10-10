"use strict";

const {
  isEntitlementActive,
  isProductActive,
  hasActiveProductEntitlement,
  summarizeEntitlement
} = require("./entitlements");

/**
 * Build the member object used by access() from a signed-in user + store.
 * Paid access uses server entitlement rows only — never a client success page.
 */
async function buildMemberAccessContext(store, user, nowMs) {
  if (!user || !user.id) return null;
  const now = nowMs == null ? Date.now() : nowMs;
  const rows = store.listEntitlementsForUser
    ? await store.listEntitlementsForUser(user.id)
    : [];
  const activeSkus = [];
  const entitlementSummaries = [];
  let membership = null;

  for (const row of rows) {
    const product = store.getProductById ? await store.getProductById(row.product_id) : null;
    entitlementSummaries.push(summarizeEntitlement(row, product));
    if (!product || !isProductActive(product)) continue;
    if (!isEntitlementActive(row, now)) continue;
    if (
      (row.source === "order" || row.source === "subscription") &&
      !row.purchase_reference
    ) {
      continue;
    }
    activeSkus.push(product.sku);
    if (product.product_kind === "membership" && /daily/i.test(product.sku)) {
      membership = "daily";
    }
  }

  return {
    id: user.id,
    status: user.status,
    entitlements: activeSkus,
    entitlement_rows: rows,
    membership: membership
  };
}

async function decidePaidProductAccess(store, userId, productIdOrSku, nowMs) {
  let product = null;
  if (store.getProductById) product = await store.getProductById(productIdOrSku);
  if (!product && store.getProductBySku) {
    product = await store.getProductBySku(productIdOrSku);
  }
  if (!product) {
    return { allowed: false, reason: "product_not_found" };
  }
  const rows = store.listEntitlementsForUser
    ? await store.listEntitlementsForUser(userId)
    : [];
  return hasActiveProductEntitlement(rows, product, nowMs);
}

module.exports = {
  buildMemberAccessContext,
  decidePaidProductAccess
};
