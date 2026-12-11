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
const { createAdminSettingsService } = require("../../_lib/admin-settings-service");

/**
 * Grouped admin content/scheduling API (keeps Vercel handler count down).
 * GET  — overview (modules, sections, featured, announcements, recommendations)
 * POST — action: set_featured | set_announcement | set_section | set_recommendation | set_module_status
 * Admin-only via admin:content (MFA required).
 */
module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  const { env, auth, store } = runtime;
  if (!hitApiRateLimit(req, res, runtime)) return;
  const service = createAdminSettingsService({ store: store });

  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);

  const signedIn = requireSignedIn(resolved);
  if (signedIn) return json(res, signedIn.status, signedIn.body);

  const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
  const actor = actorFromResolved(resolved, roleRows);
  const forbidden = requirePermission(actor, "admin:content");
  if (forbidden) return json(res, forbidden.status, forbidden.body);

  if (req.method === "GET") {
    const data = await service.overview();
    return json(res, 200, data);
  }

  if (req.method !== "POST") {
    return methodNotAllowed(res, "GET, POST");
  }

  const blocked = guardPost(req, res, env);
  if (blocked) return;

  const body = (await readJsonBody(req)) || {};
  const action = String(body.action || "").trim();

  let result;
  if (action === "set_featured") {
    result = await service.setFeatured(body);
  } else if (action === "set_announcement") {
    result = await service.setAnnouncement(body);
  } else if (action === "set_section") {
    result = await service.setSection(body);
  } else if (action === "set_recommendation") {
    result = await service.setRecommendation(body);
  } else if (action === "set_module_status") {
    result = await service.setModuleStatus(body);
  } else {
    return json(res, 400, {
      ok: false,
      error: "unknown_action",
      allowed: [
        "set_featured",
        "set_announcement",
        "set_section",
        "set_recommendation",
        "set_module_status"
      ]
    });
  }

  return json(res, result.status || (result.ok ? 200 : 400), result.body || result);
};
