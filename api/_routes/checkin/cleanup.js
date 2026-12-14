"use strict";

const crypto = require("crypto");
const { json } = require("../../_lib/http");
const { getRuntime } = require("../../_lib/runtime");
const { serviceDb } = require("../../_lib/checkin-db");
const { createCheckinPrivacyService } = require("../../_lib/checkin-privacy");
const { writeAudit } = require("../../_lib/audit");
const { safeLog } = require("../../_lib/safe-log");

/** Constant-time check of "Authorization: Bearer <CRON_SECRET>". */
function cronAuthorised(req, secret) {
  if (!secret) return false;
  const header = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || "");
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return false;
  const a = crypto.createHash("sha256").update(match[1]).digest();
  const b = crypto.createHash("sha256").update(String(secret)).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Scheduled cleanup of expired guest check-ins (Vercel Cron).
 * Vercel sends "Authorization: Bearer $CRON_SECRET" when the CRON_SECRET
 * environment variable is set. Without the secret the route refuses to run.
 * Only counts are logged.
 */
module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET");
    return json(res, 405, { ok: false, error: "method_not_allowed" });
  }

  const secret = process.env.CRON_SECRET || "";
  if (!secret) return json(res, 503, { ok: false, error: "cron_not_configured" });
  if (!cronAuthorised(req, secret)) return json(res, 401, { ok: false, error: "unauthorized" });

  let runtime;
  try {
    runtime = getRuntime();
  } catch (_err) {
    return json(res, 500, { ok: false, error: "server_error" });
  }
  const db = serviceDb(runtime.env);
  if (!db) return json(res, 503, { ok: false, error: "service_unavailable" });

  try {
    const privacy = createCheckinPrivacyService({ db: db, env: runtime.env });
    const result = await privacy.cleanupExpiredGuests();
    safeLog("checkin_guest_cleanup", result);
    if (result.attempts_deleted > 0) {
      await writeAudit(runtime.store, {
        action: "checkin_guest_cleanup",
        resource_type: "checkin",
        details: {
          attempts_deleted: result.attempts_deleted,
          retention_days: result.retention_days
        }
      });
    }
    return json(res, 200, Object.assign({ ok: true }, result));
  } catch (err) {
    safeLog("checkin_cleanup_error", {
      error_code: err && err.code ? String(err.code).slice(0, 60) : "server_error"
    });
    return json(res, 500, { ok: false, error: "server_error" });
  }
};

module.exports.cronAuthorised = cronAuthorised;
