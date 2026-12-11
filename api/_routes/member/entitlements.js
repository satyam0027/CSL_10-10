"use strict";

const {
  getRuntime,
  json,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const { requireSignedIn } = require("../../_lib/authorize");
const { summarizeEntitlement, isEntitlementActive, isProductActive } = require("../../_lib/entitlements");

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

  const rows = store.listEntitlementsForUser
    ? await store.listEntitlementsForUser(resolved.user.id)
    : [];

  const items = [];
  for (const row of rows) {
    const product = store.getProductById ? await store.getProductById(row.product_id) : null;
    const summary = summarizeEntitlement(row, product);
    summary.product_active = isProductActive(product);
    summary.active = isEntitlementActive(row) && summary.product_active;
    items.push(summary);
  }

  return json(res, 200, {
    ok: true,
    entitlements: items,
    note:
      "Access comes only from server-verified entitlement rows. Expiry or revoke removes only that product benefit."
  });
};
