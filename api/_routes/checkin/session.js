"use strict";

const { json, methodNotAllowed, parseCookies, readJsonBody, bodyTooLarge } = require("../../_lib/http");
const {
  getRuntime,
  resolveRequestSession,
  sessionTokenFromReq,
  sessionOptsFromReq,
  guardMutation
} = require("../../_lib/runtime");
const { createCheckinService } = require("../../_lib/checkin-service");
const {
  CHECKIN_GUEST_COOKIE,
  checkinGuestCookieHeader
} = require("../../_lib/checkin-cookie");
const { appendSetCookie } = require("../../_lib/session-cookie");
const { CSRF_COOKIE, issueCsrf, csrfCookieHeader } = require("../../_lib/csrf");
const { createClient } = require("@supabase/supabase-js");
const { safeLog } = require("../../_lib/safe-log");
const { testDebug } = require("../../_lib/checkin-debug");

function logSessionError(errorCode, message) {
  safeLog("checkin_session_error", {
    error_code: String(errorCode || "server_error").slice(0, 80),
    message: String(message || "unknown").slice(0, 200)
  });
}

let cachedDb = null;
let cachedDbKey = "";

// Reuse one service-role client per warm function instance (nothing is logged).
function serviceDb(env) {
  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) return null;
  const key = env.supabaseUrl + "|" + env.supabaseServiceRoleKey;
  if (cachedDb && cachedDbKey === key) return cachedDb;
  cachedDb = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  cachedDbKey = key;
  return cachedDb;
}

function ensureCsrfCookie(req, res, env) {
  const cookies = parseCookies(req);
  if (cookies[CSRF_COOKIE]) return;
  appendSetCookie(res, csrfCookieHeader(issueCsrf(env.csrfSecret), env.cookieSecure));
}

async function optionalUserId(req, auth, renew) {
  try {
    // Answer/goto calls skip the sliding-renewal write (saves a DB round trip);
    // start, complete and GET still renew as before.
    const resolved =
      renew === false
        ? await auth.resolveSession(
            sessionTokenFromReq(req),
            Object.assign({}, sessionOptsFromReq(req), { renew: false })
          )
        : await resolveRequestSession(req, auth);
    if (resolved && resolved.signed_in && resolved.user && resolved.user.id) {
      return resolved.user.id;
    }
  } catch (_err) {
    /* guest */
  }
  return null;
}

function setGuestCookieIfNeeded(res, result, env) {
  if (!result || !result.guestToken) return;
  const maxAge = Math.max(1, Number(result.retentionDays) || 7) * 24 * 60 * 60;
  appendSetCookie(
    res,
    checkinGuestCookieHeader(result.guestToken, {
      maxAgeSeconds: maxAge,
      secure: env.cookieSecure
    })
  );
}

// Refusal with a reason. In APP_ENV=test only, adds yes/no facts for the page
// (no ids, no cookie values). Never present in production.
function failJson(res, env, status, error, userId, guestToken) {
  const body = { ok: false, error: error };
  const debug = testDebug(env, {
    reason: error,
    signedIn: !!userId,
    hasGuestCookie: !!guestToken,
    attemptFound: !/^(no_attempt|no_active_attempt|questionnaire_unavailable)$/.test(
      String(error || "")
    ),
    hasScore: false
  });
  if (debug) body.debug = debug;
  return json(res, status, body);
}

function sessionJson(res, status, result) {
  const body = {
    ok: !!result.ok,
    error: result.error || undefined,
    created: result.created,
    session_kind: result.session_kind,
    attempt: result.attempt,
    catalog: result.catalog,
    retake: result.retake,
    previous_attempt_id: result.previous_attempt_id,
    abandoned_attempt_id: result.abandoned_attempt_id,
    message: result.message
  };
  return json(res, status, body);
}

async function handler(req, res) {
  let runtime;
  try {
    runtime = getRuntime();
  } catch (err) {
    logSessionError(
      err && err.code ? err.code : "runtime_init_failed",
      err && err.message ? err.message : "getRuntime failed"
    );
    return json(res, 500, { ok: false, error: "server_error" });
  }

  const env = runtime.env;
  ensureCsrfCookie(req, res, env);

  const db = serviceDb(env);
  if (!db) {
    logSessionError(
      "service_unavailable",
      "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY"
    );
    return json(res, 503, { ok: false, error: "service_unavailable" });
  }

  const checkin = createCheckinService({ db: db, env: env });
  const cookies = parseCookies(req);
  const guestToken = cookies[CHECKIN_GUEST_COOKIE] || null;
  let userId = null;

  if (req.method === "GET") {
    if (bodyTooLarge(req)) {
      return json(res, 413, { ok: false, error: "body_too_large" });
    }
    userId = await optionalUserId(req, runtime.auth);
    try {
      const result = await checkin.getSession({ userId: userId, guestToken: guestToken });
      if (!result.ok) {
        if (result.error === "no_attempt") {
          // Normal for a first visit (nothing to resume) - not an error.
          safeLog("checkin_session_info", {
            reason: "no_attempt",
            signedIn: !!userId,
            hasGuestCookie: !!guestToken
          });
        } else {
          logSessionError(result.error || "session_failed", "getSession returned not ok");
        }
        return failJson(res, env, result.status || 404, result.error, userId, guestToken);
      }
      return json(res, 200, {
        ok: true,
        session_kind: result.session_kind,
        attempt: result.attempt,
        catalog: result.catalog,
        retake: result.retake || null
      });
    } catch (err) {
      logSessionError(
        err && err.code ? err.code : "server_error",
        err && err.message ? err.message : "getSession threw"
      );
      return json(res, 500, { ok: false, error: "server_error" });
    }
  }

  if (req.method === "POST") {
    if (!guardMutation(req, res, env, ["POST"])) return;
    const body = readJsonBody(req);
    const action = String(body.action || "start");
    userId = await optionalUserId(
      req,
      runtime.auth,
      action === "answer" || action === "goto" ? false : undefined
    );

    try {
      if (action === "start") {
        const result = await checkin.startAttempt({
          userId: userId,
          guestToken: guestToken,
          locale: "en"
        });
        if (!result.ok) {
          // already_completed: return attempt + retake so UI can show completed screen
          if (result.error === "already_completed") {
            return sessionJson(res, 409, result);
          }
          logSessionError(result.error || "start_failed", "startAttempt returned not ok");
          return failJson(res, env, result.status || 503, result.error, userId, guestToken);
        }
        setGuestCookieIfNeeded(res, result, env);
        return sessionJson(res, 200, result);
      }

      if (action === "start_new") {
        const result = await checkin.startNewAttempt({
          userId: userId,
          guestToken: guestToken,
          locale: "en"
        });
        if (!result.ok) {
          logSessionError(result.error || "start_new_failed", "startNewAttempt returned not ok");
          return sessionJson(res, result.status || 400, result);
        }
        setGuestCookieIfNeeded(res, result, env);
        return sessionJson(res, 200, result);
      }

      if (action === "start_over") {
        const result = await checkin.startOverAttempt({
          userId: userId,
          guestToken: guestToken,
          locale: "en"
        });
        if (!result.ok) {
          logSessionError(result.error || "start_over_failed", "startOverAttempt returned not ok");
          return sessionJson(res, result.status || 400, result);
        }
        setGuestCookieIfNeeded(res, result, env);
        return sessionJson(res, 200, result);
      }

      if (action === "answer") {
        const result = await checkin.saveAnswer({
          userId: userId,
          guestToken: guestToken,
          questionNumber: body.question_number,
          optionValue: body.option_value,
          skipped: !!body.skipped,
          currentQuestionNumber: body.current_question_number
        });
        if (!result.ok) {
          logSessionError(result.error || "answer_failed", "saveAnswer returned not ok");
          return failJson(res, env, result.status || 400, result.error, userId, guestToken);
        }
        return json(res, 200, { ok: true, attempt: result.attempt });
      }

      if (action === "goto") {
        const result = await checkin.setCurrentQuestion({
          userId: userId,
          guestToken: guestToken,
          questionNumber: body.question_number
        });
        if (!result.ok) {
          logSessionError(result.error || "goto_failed", "setCurrentQuestion returned not ok");
          return failJson(res, env, result.status || 400, result.error, userId, guestToken);
        }
        return json(res, 200, { ok: true, attempt: result.attempt });
      }

      if (action === "complete") {
        // Do not rotate or clear the guest cookie here — same token must
        // remain valid for GET /api/checkin/result/:id until start_new / start_over.
        const result = await checkin.completeAndScore({
          userId: userId,
          guestToken: guestToken
        });
        if (!result.ok) {
          logSessionError(result.error || "complete_failed", "completeAndScore returned not ok");
          return failJson(res, env, result.status || 400, result.error, userId, guestToken);
        }
        return json(res, 200, {
          ok: true,
          already_scored: !!result.already_scored,
          attempt_id: result.attempt_id || null,
          scoring_version_id: result.scoring_version_id,
          domain_scores: result.domain_scores,
          caption: result.caption,
          overall_score: null
        });
      }

      return json(res, 400, { ok: false, error: "unknown_action" });
    } catch (err) {
      logSessionError(
        err && err.code ? err.code : "server_error",
        err && err.message ? err.message : "POST checkin session threw"
      );
      return json(res, 500, { ok: false, error: "server_error" });
    }
  }

  return methodNotAllowed(res, "GET, POST");
}

module.exports = handler;
