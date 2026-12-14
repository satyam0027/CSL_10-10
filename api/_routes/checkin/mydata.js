"use strict";

const { json, bodyTooLarge, readJsonBody } = require("../../_lib/http");
const { getRuntime, resolveRequestSession, guardPost, hitApiRateLimit } = require("../../_lib/runtime");
const { serviceDb } = require("../../_lib/checkin-db");
const { createCheckinPrivacyService } = require("../../_lib/checkin-privacy");
const { writeAudit } = require("../../_lib/audit");
const { safeLog } = require("../../_lib/safe-log");

const CONFIRM_WORD = "DELETE";

/**
 * Member-only data rights for the check-in.
 *   GET  /api/checkin/mydata            download my data (JSON file)
 *   POST /api/checkin/mydata            { action: "delete", confirm: "DELETE" }
 * Identity comes from the session only. Both actions write an audit entry first;
 * if the audit entry cannot be written, nothing is exported or deleted.
 * Logs carry counts only, never answers or scores.
 */
module.exports = async function handler(req, res) {
  let runtime;
  try {
    runtime = getRuntime();
  } catch (_err) {
    return json(res, 500, { ok: false, error: "server_error" });
  }
  if (!hitApiRateLimit(req, res, runtime)) return;

  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return json(res, 405, { ok: false, error: "method_not_allowed" });
  }
  if (req.method === "GET" && bodyTooLarge(req)) {
    return json(res, 413, { ok: false, error: "body_too_large" });
  }

  const db = serviceDb(runtime.env);
  if (!db) return json(res, 503, { ok: false, error: "service_unavailable" });

  let userId = null;
  try {
    const resolved = await resolveRequestSession(req, runtime.auth);
    if (resolved && resolved.signed_in && resolved.user && resolved.user.id) {
      userId = resolved.user.id;
    }
  } catch (_err) {
    userId = null;
  }
  if (!userId) return json(res, 401, { ok: false, error: "auth_required" });

  const privacy = createCheckinPrivacyService({ db: db, env: runtime.env });

  async function audit(action, details) {
    await writeAudit(runtime.store, {
      actor_user_id: userId,
      subject_user_id: userId,
      action: action,
      resource_type: "checkin",
      details: details
    });
  }

  try {
    if (req.method === "GET") {
      const result = await privacy.exportMemberData(userId);
      if (!result.ok) return json(res, result.status || 400, { ok: false, error: result.error });
      await audit("checkin_data_download", { attempts: result.counts.attempts });
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="curesoullife-checkin-data.json"');
      res.setHeader("Cache-Control", "no-store");
      res.end(JSON.stringify(result.data, null, 2));
      return;
    }

    // POST: delete
    if (!guardPost(req, res, runtime.env)) return;
    const body = readJsonBody(req);
    if (String(body.action || "") !== "delete") {
      return json(res, 422, { ok: false, error: "validation", message: "action must be delete." });
    }
    if (String(body.confirm || "").trim() !== CONFIRM_WORD) {
      return json(res, 400, {
        ok: false,
        error: "confirmation_required",
        message: "Type " + CONFIRM_WORD + " to confirm."
      });
    }
    const attempts = await privacy.countMemberAttempts(userId);
    await audit("checkin_data_delete", { attempts: attempts });
    const result = await privacy.deleteMemberData(userId);
    safeLog("checkin_data_deleted", result.counts);
    return json(res, 200, { ok: true, deleted: result.counts });
  } catch (err) {
    safeLog("checkin_mydata_error", {
      error_code: err && err.code ? String(err.code).slice(0, 60) : "server_error"
    });
    return json(res, 500, { ok: false, error: "server_error" });
  }
};
