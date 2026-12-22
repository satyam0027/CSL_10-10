"use strict";

const { json, parseCookies, bodyTooLarge } = require("../../_lib/http");
const { testDebug, logResultDenied } = require("../../_lib/checkin-debug");
const { getRuntime, resolveRequestSession } = require("../../_lib/runtime");
const { createCheckinService } = require("../../_lib/checkin-service");
const { createCheckinReportService } = require("../../_lib/checkin-report-service");
const { CHECKIN_GUEST_COOKIE } = require("../../_lib/checkin-cookie");
const { attachCheckinLearnMore } = require("../../_lib/recommendations");
const { safeLog } = require("../../_lib/safe-log");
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

// One place for every refusal: log the reason code, then answer. In APP_ENV=test
// the response also carries yes/no facts (no ids, no cookie values) for the page.
function deny(res, env, status, error, facts) {
  logResultDenied(status, error, facts);
  const body = { ok: false, error: error };
  const debug = testDebug(env, facts);
  if (debug) body.debug = debug;
  return json(res, status, body);
}

async function handler(req, res) {
  let runtime = null;
  try {
    runtime = getRuntime();
  } catch (_err) {
    return deny(res, null, 500, "server_error", { reason: "runtime_init_failed" });
  }
  const env = runtime.env;

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return deny(res, env, 405, "method_not_allowed", { reason: "method_not_allowed" });
  }
  if (bodyTooLarge(req)) {
    return deny(res, env, 413, "body_too_large", { reason: "body_too_large" });
  }

  const db = serviceDb(env);
  if (!db) {
    return deny(res, env, 503, "service_unavailable", { reason: "service_unavailable" });
  }

  const checkin = createCheckinService({ db: db, env: env });
  const reports = createCheckinReportService({ db: db, env: env, checkin: checkin });
  const cookies = parseCookies(req);
  const guestToken = cookies[CHECKIN_GUEST_COOKIE] || null;
  const userId = await optionalUserId(req, runtime.auth);
  const attemptId = attemptIdFromReq(req);
  const who = { signedIn: !!userId, hasGuestCookie: !!guestToken };

  try {
    const result = await checkin.getResult({
      attemptId: attemptId,
      userId: userId,
      guestToken: guestToken
    });
    if (!result.ok) {
      return deny(
        res,
        env,
        result.status || 404,
        result.error,
        Object.assign({}, who, {
          reason: result.reason || result.error,
          attemptFound: !!result.attemptFound,
          hasScore: !!result.hasScore
        })
      );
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
        await attachCheckinLearnMore(payload, runtime.store, userId);
      } catch (_learnErr) {
        // The result still shows; the page simply has no "Learn more" block.
        safeLog("checkin_result:learn_more_failed", {});
      }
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
    return deny(res, env, 500, "server_error", Object.assign({}, who, { reason: "server_error" }));
  }
}

module.exports = handler;
