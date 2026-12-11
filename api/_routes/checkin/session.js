"use strict";

const { json, methodNotAllowed, parseCookies, readJsonBody, bodyTooLarge } = require("../../_lib/http");
const {
  getRuntime,
  resolveRequestSession,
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

function serviceDb(env) {
  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) return null;
  return createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

function ensureCsrfCookie(req, res, env) {
  const cookies = parseCookies(req);
  if (cookies[CSRF_COOKIE]) return;
  appendSetCookie(res, csrfCookieHeader(issueCsrf(env.csrfSecret), env.cookieSecure));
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
  const runtime = getRuntime();
  const env = runtime.env;
  ensureCsrfCookie(req, res, env);

  const db = serviceDb(env);
  if (!db) {
    return json(res, 503, { ok: false, error: "service_unavailable" });
  }

  const checkin = createCheckinService({ db: db, env: env });
  const cookies = parseCookies(req);
  const guestToken = cookies[CHECKIN_GUEST_COOKIE] || null;
  const userId = await optionalUserId(req, runtime.auth);

  if (req.method === "GET") {
    if (bodyTooLarge(req)) {
      return json(res, 413, { ok: false, error: "body_too_large" });
    }
    try {
      const result = await checkin.getSession({ userId: userId, guestToken: guestToken });
      if (!result.ok) {
        return json(res, result.status || 404, { ok: false, error: result.error });
      }
      return json(res, 200, {
        ok: true,
        session_kind: result.session_kind,
        attempt: result.attempt,
        catalog: result.catalog,
        retake: result.retake || null
      });
    } catch (_err) {
      return json(res, 500, { ok: false, error: "server_error" });
    }
  }

  if (req.method === "POST") {
    if (!guardMutation(req, res, env, ["POST"])) return;
    const body = readJsonBody(req);
    const action = String(body.action || "start");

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
          return json(res, result.status || 503, { ok: false, error: result.error });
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
          return json(res, result.status || 400, { ok: false, error: result.error });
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
          return json(res, result.status || 400, { ok: false, error: result.error });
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
          return json(res, result.status || 400, { ok: false, error: result.error });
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
    } catch (_err) {
      return json(res, 500, { ok: false, error: "server_error" });
    }
  }

  return methodNotAllowed(res, "GET, POST");
}

module.exports = handler;
