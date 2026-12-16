"use strict";

const {
  getRuntime,
  guardPost,
  json,
  readJsonBody,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie,
  hitApiRateLimit,
  clientIp,
  logDeviceMismatch
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const {
  actorFromResolved,
  requirePermission
} = require("../../_lib/authorize");
const { mfaSessionFailure } = require("../../_lib/auth-service");
const { createAdminPracticesService } = require("../../_lib/admin-practices-service");
const { createRateLimiter } = require("../../_lib/rate-limit");
const { createClient } = require("@supabase/supabase-js");

/**
 * Admin practices CMS — single segment /api/admin/practices
 * GET  ?id=  — one practice; otherwise list (+ featured when include=featured)
 * POST action — create | update | upload_url | upload_confirm | submit_review |
 *               review | publish | unpublish | archive | set_featured
 */

const uploadUrlLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30 });

function storageClientFromEnv(env) {
  if (!env || !env.supabaseUrl || !env.supabaseServiceRoleKey) return null;
  return createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

function permissionForAction(action) {
  if (
    action === "create" ||
    action === "update" ||
    action === "upload_url" ||
    action === "upload_confirm" ||
    action === "submit_review" ||
    action === "set_featured"
  ) {
    return "practice:edit";
  }
  if (action === "review") return "practice:review";
  if (action === "publish" || action === "unpublish" || action === "archive") {
    return "practice:publish";
  }
  return null;
}

module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  const { env, auth, store } = runtime;
  if (!hitApiRateLimit(req, res, runtime)) return;

  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);

  if (!resolved.signed_in) {
    if (resolved.reason === "device_mismatch") {
      await logDeviceMismatch(req, runtime, "admin/practices");
    }
    const denied = mfaSessionFailure(resolved);
    return json(res, denied.status, denied.body);
  }

  const roleRows = store.listRoleGrants ? await store.listRoleGrants(resolved.user.id) : [];
  const actor = actorFromResolved(resolved, roleRows);

  // Members and visitors: every route here is staff CMS only.
  const canEdit = requirePermission(actor, "practice:edit");
  if (canEdit) return json(res, canEdit.status, canEdit.body);

  const storageDb = storageClientFromEnv(env);
  const service = createAdminPracticesService({
    store: store,
    storageDb: storageDb
  });

  if (req.method === "GET") {
    const id = req.query && (req.query.id || req.query.practice_id);
    if (id) {
      const result = await service.getPractice(id);
      return json(res, result.status || 200, result.body || result);
    }
    const list = await service.listPractices();
    const include = String((req.query && req.query.include) || "");
    if (include.indexOf("featured") !== -1) {
      const featured = await service.listFeatured();
      list.body.featured = featured.body && featured.body.featured;
    }
    return json(res, 200, list.body);
  }

  if (req.method !== "POST") {
    return methodNotAllowed(res, "GET, POST");
  }

  if (!guardPost(req, res, env)) return;

  const body = (await readJsonBody(req)) || {};
  const action = String(body.action || "").trim();
  const needed = permissionForAction(action);
  if (!needed) {
    return json(res, 400, {
      ok: false,
      error: "unknown_action",
      allowed: [
        "create",
        "update",
        "upload_url",
        "upload_confirm",
        "submit_review",
        "review",
        "publish",
        "unpublish",
        "archive",
        "set_featured"
      ]
    });
  }

  // Re-check finer permission (edit already passed; publish/review may still fail).
  if (needed !== "practice:edit") {
    const forbidden = requirePermission(actor, needed);
    if (forbidden) return json(res, forbidden.status, forbidden.body);
  }

  if (action === "upload_url") {
    const hit = uploadUrlLimiter.hit("practice-upload:" + clientIp(req) + ":" + actor.user.id);
    if (hit.limited) {
      return json(res, 429, {
        ok: false,
        error: "rate_limited",
        message: "Too many upload link requests. Wait a few minutes and try again.",
        retry_after_seconds: hit.retryAfterSeconds
      });
    }
  }

  let result;
  if (action === "create") result = await service.createPractice(actor, body);
  else if (action === "update") result = await service.updatePractice(actor, body.practice_id || body.id, body);
  else if (action === "upload_url") result = await service.createUploadUrl(actor, body);
  else if (action === "upload_confirm") result = await service.confirmUpload(actor, body);
  else if (action === "submit_review") result = await service.submitForReview(actor, body.practice_id || body.id);
  else if (action === "review") result = await service.recordReview(actor, body.practice_id || body.id, body);
  else if (action === "publish") result = await service.publish(actor, body.practice_id || body.id);
  else if (action === "unpublish") result = await service.unpublish(actor, body.practice_id || body.id);
  else if (action === "archive") result = await service.archive(actor, body.practice_id || body.id);
  else if (action === "set_featured") result = await service.setFeaturedDay(actor, body);

  return json(res, result.status || (result.ok ? 200 : 400), result.body || result);
};
