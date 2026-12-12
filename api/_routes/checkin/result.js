"use strict";

const { json, methodNotAllowed, parseCookies, bodyTooLarge } = require("../../_lib/http");
const { getRuntime, resolveRequestSession } = require("../../_lib/runtime");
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

function attemptIdFromReq(req) {
  const q = req.query || {};
  if (q.id) return String(q.id);
  const url = String(req.url || "");
  const pathOnly = url.split("?")[0];
  const parts = pathOnly.split("/").filter(Boolean);
  // /api/checkin/result/<uuid>
  const idx = parts.indexOf("result");
  if (idx >= 0 && parts[idx + 1]) return parts[idx + 1];
  return "";
}

async function handler(req, res) {
  if (req.method !== "GET") {
    return methodNotAllowed(res, "GET");
  }
  if (bodyTooLarge(req)) {
    return json(res, 413, { ok: false, error: "body_too_large" });
  }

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
  const attemptId = attemptIdFromReq(req);

  try {
    const result = await checkin.getResult({
      attemptId: attemptId,
      userId: userId,
      guestToken: guestToken
    });
    if (!result.ok) {
      // Safe diagnostics: error code + reason + flags only (no ids, tokens, answers).
      console.error(
        "checkin_result_denied " +
          JSON.stringify({
            status: result.status || 404,
            error: result.error,
            reason: result.reason || null,
            signed_in: !!userId,
            has_guest_cookie: !!guestToken
          })
      );
      return json(res, result.status || 404, { ok: false, error: result.error });
    }
    const payload = result.result;
    try {
      const reportStatus = await reports.getReportStatus({
        attemptId: attemptId,
        userId: userId,
        guestToken: guestToken
      });
      if (reportStatus.ok && reportStatus.report) {
        payload.report_offer = Object.assign({}, payload.report_offer || {}, {
          detailed: reportStatus.report,
          can_generate: !!reportStatus.report.can_generate,
          download_available: !!reportStatus.report.download_available,
          status: reportStatus.report.status
        });
      }
    } catch (_reportErr) {
      /* free result still returns without detailed report status */
    }
    if (userId) {
      try {
        const { buildCheckoutStack } = require("../../_lib/checkout-runtime");
        const stack = buildCheckoutStack({ runtime: runtime });
        if (stack.ok) {
          const pay = await stack.checkout.getStatus({
            userId: userId,
            attemptId: attemptId
          });
          if (pay.ok) {
            payload.report_offer = Object.assign({}, payload.report_offer || {}, {
              payment: {
                payment_status: pay.payment_status,
                order_id: pay.order_id,
                job_status: pay.job_status,
                report_ready: pay.report_ready
              }
            });
          }
        }
      } catch (_payErr) {
        /* ignore payment status errors on free result */
      }
    }
    return json(res, 200, { ok: true, result: payload });
  } catch (_err) {
    return json(res, 500, { ok: false, error: "server_error" });
  }
}

module.exports = handler;
