"use strict";

const {
  getRuntime,
  guardPost,
  json,
  readJsonBody,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie,
  hitApiRateLimit
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const {
  actorFromResolved,
  requireSignedIn,
  requirePermission
} = require("../../_lib/authorize");
const { createAdminMembersService } = require("../../_lib/admin-members-service");

/**
 * Protected admin members console API.
 * GET  — totals + search (admin:members)
 * POST — suspend | restore | export | marketing_export
 * Identity always from session; never trust member id from the body for the actor.
 */
module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  const { env, auth, store } = runtime;
  if (!hitApiRateLimit(req, res, runtime)) return;
  const service = createAdminMembersService({ store: store });

  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);

  const signedIn = requireSignedIn(resolved);
  if (signedIn) return json(res, signedIn.status, signedIn.body);

  const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
  const actor = actorFromResolved(resolved, roleRows);

  if (req.method === "GET") {
    const forbidden = requirePermission(actor, "admin:members");
    if (forbidden) return json(res, forbidden.status, forbidden.body);

    const url = new URL(req.url || "/", "https://curesoullife.org");
    const filters = {
      q: url.searchParams.get("q"),
      display_id: url.searchParams.get("display_id") || url.searchParams.get("member_id"),
      contact: url.searchParams.get("contact"),
      created_from: url.searchParams.get("created_from") || url.searchParams.get("date_from"),
      created_to: url.searchParams.get("created_to") || url.searchParams.get("date_to"),
      country_code: url.searchParams.get("country_code") || url.searchParams.get("country"),
      source: url.searchParams.get("source"),
      status: url.searchParams.get("status"),
      product: url.searchParams.get("product"),
      limit: url.searchParams.get("limit"),
      offset: url.searchParams.get("offset")
    };

    const [totals, search] = await Promise.all([
      service.totals(),
      service.search(filters)
    ]);

    return json(res, 200, {
      ok: true,
      totals: totals,
      total: search.total,
      members: search.rows,
      can_export: !requirePermission(actor, "admin:members_export"),
      marketing_channels: service.MARKETING_CHANNELS
    });
  }

  if (req.method !== "POST") {
    return methodNotAllowed(res, "GET, POST");
  }
  if (!guardPost(req, res, env)) return;

  const body = readJsonBody(req);
  const action = String(body.action || "").trim();

  if (action === "suspend" || action === "restore") {
    const forbidden = requirePermission(actor, "admin:members");
    if (forbidden) return json(res, forbidden.status, forbidden.body);
    const result = await service.setStatus(
      resolved.user.id,
      body.display_id || body.member_id || body.subject_display_id,
      action === "suspend" ? "suspended" : "active"
    );
    return json(res, result.status, result.body);
  }

  if (action === "export") {
    const forbidden = requirePermission(actor, "admin:members_export");
    if (forbidden) {
      return json(res, forbidden.status, {
        ok: false,
        error: forbidden.body.error,
        message:
          forbidden.body.error === "forbidden"
            ? "Member export requires privacy (or owner) permission."
            : forbidden.body.message
      });
    }
    const result = await service.exportMembers(resolved.user.id, body.filters || body);
    return json(res, result.status, result.body);
  }

  if (action === "marketing_export") {
    const forbidden = requirePermission(actor, "admin:members_export");
    if (forbidden) {
      return json(res, forbidden.status, {
        ok: false,
        error: forbidden.body.error,
        message:
          forbidden.body.error === "forbidden"
            ? "Marketing export requires privacy (or owner) permission."
            : forbidden.body.message
      });
    }
    const result = await service.exportMarketing(resolved.user.id, body.channel);
    return json(res, result.status, result.body);
  }

  return json(res, 422, {
    ok: false,
    error: "validation",
    message: "action must be suspend, restore, export, or marketing_export."
  });
};
