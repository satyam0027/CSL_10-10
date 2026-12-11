"use strict";

const {
  json,
  methodNotAllowed,
  parseCookies,
  readJsonBody,
  bodyTooLarge
} = require("../../_lib/http");
const { getRuntime, resolveRequestSession, guardMutation } = require("../../_lib/runtime");
const { createCheckinService } = require("../../_lib/checkin-service");
const { createCheckinReportService } = require("../../_lib/checkin-report-service");
const { CHECKIN_GUEST_COOKIE } = require("../../_lib/checkin-cookie");
const { createClient } = require("@supabase/supabase-js");

function serviceDb(env) {
  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) return null;
  return createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

async function optionalUserId(req, auth) {
  try {
    const resolved = await resolveRequestSession(req, auth);
    if (resolved && resolved.signed_in && resolved.user && resolved.user.id) {
      return resolved.user.id;
    }
  } catch (_err) {
    /* guest */
  }
  return null;
}

function attemptIdFromReq(req, body) {
  const q = req.query || {};
  if (q.id) return String(q.id);
  if (q.attempt_id) return String(q.attempt_id);
  if (body && body.attempt_id) return String(body.attempt_id);
  const url = String(req.url || "");
  const pathOnly = url.split("?")[0];
  const parts = pathOnly.split("/").filter(Boolean);
  const idx = parts.indexOf("report");
  if (idx >= 0 && parts[idx + 1]) return parts[idx + 1];
  return "";
}

async function handler(req, res) {
  const runtime = getRuntime();
  const env = runtime.env;
  const db = serviceDb(env);
  if (!db) {
    return json(res, 503, { ok: false, error: "service_unavailable" });
  }

  const checkin = createCheckinService({ db: db, env: env });
  const reports = createCheckinReportService({ db: db, env: env, checkin: checkin });
  const cookies = parseCookies(req);
  const guestToken = cookies[CHECKIN_GUEST_COOKIE] || null;
  const userId = await optionalUserId(req, runtime.auth);

  if (req.method === "GET") {
    if (bodyTooLarge(req)) {
      return json(res, 413, { ok: false, error: "body_too_large" });
    }
    const attemptId = attemptIdFromReq(req, null);
    const action = String((req.query && req.query.action) || "status").toLowerCase();
    try {
      if (action === "download") {
        const result = await reports.createSignedDownload({
          attemptId: attemptId,
          userId: userId,
          guestToken: guestToken
        });
        if (!result.ok) {
          return json(res, result.status || 404, { ok: false, error: result.error });
        }
        return json(res, 200, {
          ok: true,
          report_id: result.report_id,
          attempt_id: result.attempt_id,
          download_url: result.download_url,
          expires_in: result.expires_in
        });
      }
      const status = await reports.getReportStatus({
        attemptId: attemptId,
        userId: userId,
        guestToken: guestToken
      });
      if (!status.ok) {
        return json(res, status.status || 404, { ok: false, error: status.error });
      }
      return json(res, 200, {
        ok: true,
        attempt_id: status.attempt_id,
        report: status.report
      });
    } catch (_err) {
      return json(res, 500, { ok: false, error: "server_error" });
    }
  }

  if (req.method === "POST") {
    if (!guardMutation(req, res, env, ["POST"])) return;
    if (bodyTooLarge(req)) {
      return json(res, 413, { ok: false, error: "body_too_large" });
    }
    const body = readJsonBody(req) || {};
    const attemptId = attemptIdFromReq(req, body);
    try {
      const result = await reports.generateReport({
        attemptId: attemptId,
        userId: userId,
        guestToken: guestToken
      });
      if (!result.ok) {
        return json(res, result.status || 404, { ok: false, error: result.error });
      }
      return json(res, 200, {
        ok: true,
        reused: !!result.reused,
        report_id: result.report_id,
        attempt_id: result.attempt_id,
        status: result.status,
        pages: result.pages,
        placeholders: result.placeholders || [],
        download_url: result.download_url,
        expires_in: result.expires_in
      });
    } catch (_err) {
      return json(res, 500, { ok: false, error: "server_error" });
    }
  }

  return methodNotAllowed(res, "GET, POST");
}

module.exports = handler;
