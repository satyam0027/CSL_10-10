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
const { applySecurityHeaders } = require("../../_lib/security-headers");
const {
  actorFromResolved,
  requirePermission
} = require("../../_lib/authorize");
const { mfaSessionFailure } = require("../../_lib/auth-service");
const { createAdminPracticesService } = require("../../_lib/admin-practices-service");
const {
  createPracticeAnalyticsService,
  buildAnalyticsCsv
} = require("../../_lib/practice-analytics-service");
const { createRateLimiter } = require("../../_lib/rate-limit");
const { createClient } = require("@supabase/supabase-js");

/**
 * Admin practices CMS — single segment /api/admin/practices
 * GET  ?id=  — one practice; otherwise list (+ featured when include=featured)
 * GET  ?view=discomfort — latest discomfort reports (practice:review)
 * GET  ?view=analytics&month=YYYY-MM — monthly aggregates (practice:review)
 * GET  ?view=analytics&format=csv — same report as CSV
 * POST action — create | update | upload_url | upload_confirm | submit_review |
 *               review | publish | unpublish | archive | set_featured |
 *               discomfort_reviewed
 */

const uploadUrlLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30 });

function storageClientFromEnv(env) {
  if (!env || !env.supabaseUrl || !env.supabaseServiceRoleKey) return null;
  return createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

function queryValue(req, key) {
  if (req.query && req.query[key] != null && req.query[key] !== "") {
    return String(req.query[key]);
  }
  try {
    const url = new URL(req.url || "/", "http://localhost");
    return String(url.searchParams.get(key) || "");
  } catch (_err) {
    return "";
  }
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
  if (action === "review" || action === "discomfort_reviewed") return "practice:review";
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

  const storageDb = storageClientFromEnv(env);
  const service = createAdminPracticesService({
    store: store,
    storageDb: storageDb
  });

  if (req.method === "GET" && queryValue(req, "view") === "discomfort") {
    const canReview = requirePermission(actor, "practice:review");
    if (canReview) return json(res, canReview.status, canReview.body);
    const reports = await service.listDiscomfortReports();
    return json(res, reports.status || 200, reports.body || reports);
  }

  if (req.method === "GET" && queryValue(req, "view") === "analytics") {
    const canReview = requirePermission(actor, "practice:review");
    if (canReview) return json(res, canReview.status, canReview.body);
    const analytics = createPracticeAnalyticsService(store);
    const report = await analytics.monthlyReport(queryValue(req, "month"));
    if (!report.ok) return json(res, report.status, report.body);
    if (queryValue(req, "format") === "csv") {
      const csv = buildAnalyticsCsv(report.month, report.body.practices, report.body.totals);
      applySecurityHeaders(res);
      noStore(res);
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="practice-analytics-' + report.month + '.csv"'
      );
      return res.end(csv);
    }
    return json(res, 200, report.body);
  }

  // Mark-reviewed is a review action. Check practice:review before the CMS
  // edit gate and before the report row is read.
  let postedBody = null;
  if (req.method === "POST") {
    const reviewDenied = requirePermission(actor, "practice:review");
    const editDenied = requirePermission(actor, "practice:edit");
    if (reviewDenied && editDenied) {
      return json(res, reviewDenied.status, reviewDenied.body);
    }
    if (!guardPost(req, res, env)) return;
    postedBody = (await readJsonBody(req)) || {};
    if (String(postedBody.action || "").trim() === "discomfort_reviewed") {
      if (reviewDenied) return json(res, reviewDenied.status, reviewDenied.body);
      const reviewed = await service.markDiscomfortReviewed(
        actor,
        postedBody.report_id || postedBody.id
      );
      return json(res, reviewed.status || (reviewed.ok ? 200 : 400), reviewed.body || reviewed);
    }
  }

  // Members and visitors: every route here is staff CMS only.
  const canEdit = requirePermission(actor, "practice:edit");
  if (canEdit) return json(res, canEdit.status, canEdit.body);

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

  if (!postedBody) {
    if (!guardPost(req, res, env)) return;
  }

  const body = postedBody || (await readJsonBody(req)) || {};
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
        "set_featured",
        "discomfort_reviewed"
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
