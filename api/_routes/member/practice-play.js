"use strict";

const {
  getRuntime,
  guardMutation,
  json,
  readJsonBody,
  sessionTokenFromReq,
  sessionOptsFromReq,
  maybeRenewSessionCookie,
  hitApiRateLimit,
  clientIp
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");
const { applySecurityHeaders } = require("../../_lib/security-headers");
const { requireSignedIn } = require("../../_lib/authorize");
const { createPracticePlayService, logCaptionFailure } = require("../../_lib/practice-play-service");
const storage = require("../../_lib/practice-media-storage");
const { createClient } = require("@supabase/supabase-js");

/**
 * Single-segment member play route: /api/member/practice-play
 * GET  ?slug=                 — signed streaming link
 * GET  ?slug=&captions=1      — private WebVTT captions for the signed-in member
 * POST { action: refresh }    — new link for the same practice
 * POST { action: event }      — anonymous practice_play / pause / complete
 * POST { action: discomfort } — signed-in discomfort report; note is never logged
 * Cache-Control: no-store. Never logs the signed link, storage key, cookie or token.
 */

function storageClientFromEnv(env) {
  if (!env || !env.supabaseUrl || !env.supabaseServiceRoleKey) return null;
  return createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

function slugFromReq(req, body) {
  if (body && body.slug) return String(body.slug);
  if (req.query && req.query.slug) return String(req.query.slug);
  try {
    const url = new URL(req.url || "/", "http://localhost");
    return String(url.searchParams.get("slug") || "");
  } catch (_err) {
    return "";
  }
}

function captionsRequested(req) {
  const q = req.query && req.query.captions;
  if (q === "1" || q === "true") return true;
  try {
    const url = new URL(req.url || "/", "http://localhost");
    const flag = url.searchParams.get("captions");
    return flag === "1" || flag === "true";
  } catch (_err) {
    return false;
  }
}

function textVtt(res, status, body) {
  applySecurityHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "text/vtt; charset=utf-8");
  res.end(body);
}

function makeSigner(runtime) {
  if (typeof runtime.createPracticeSignedUrl === "function") {
    return runtime.createPracticeSignedUrl;
  }
  return async function signStream(storageKey, expiresIn) {
    const db = storageClientFromEnv(runtime.env);
    if (!db) {
      const err = new Error("storage_unavailable");
      err.code = "storage_unavailable";
      throw err;
    }
    return storage.createStreamingSignedUrl(db, storageKey, expiresIn);
  };
}

function makeCaptionLoader(runtime) {
  if (typeof runtime.downloadPracticeCaptionText === "function") {
    return runtime.downloadPracticeCaptionText;
  }
  return async function downloadCaption(storageKey) {
    const db = storageClientFromEnv(runtime.env);
    if (!db) {
      const err = new Error("storage_unavailable");
      err.code = "storage_unavailable";
      throw err;
    }
    return storage.downloadStreamText(db, storageKey);
  };
}

module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  if (!hitApiRateLimit(req, res, runtime)) return;

  const { env, auth, store } = runtime;
  const token = sessionTokenFromReq(req);
  const resolved = await auth.resolveSession(token, sessionOptsFromReq(req));
  maybeRenewSessionCookie(res, env, resolved, token);

  const denied = requireSignedIn(resolved);
  if (denied) return json(res, denied.status, denied.body);

  const play = createPracticePlayService({
    store: store,
    env: env,
    signStream: makeSigner(runtime),
    downloadCaptions: makeCaptionLoader(runtime),
    refreshLimiters: runtime.playRefreshLimiters
  });

  if (req.method === "GET") {
    if (captionsRequested(req)) {
      const captions = await play.issueCaptions(resolved.user, slugFromReq(req));
      if (!captions.ok) {
        const reason =
          captions.body && captions.body.error ? String(captions.body.error) : "storage_error";
        logCaptionFailure(reason);
        return json(res, captions.status, captions.body);
      }
      return textVtt(res, captions.status, captions.text);
    }
    const result = await play.issueLink(resolved.user, slugFromReq(req), { refresh: false });
    return json(res, result.status, result.body);
  }

  if (req.method !== "POST") {
    return methodNotAllowed(res, "GET, POST");
  }
  if (!guardMutation(req, res, env, ["POST"])) return;

  const body = readJsonBody(req) || {};
  const action = String(body.action || "").trim();
  let result;
  if (action === "refresh") {
    result = await play.issueLink(resolved.user, slugFromReq(req, body), { refresh: true });
  } else if (action === "event") {
    result = await play.recordClientEvent(resolved.user, slugFromReq(req, body), body.event_name);
  } else if (action === "discomfort") {
    const ipHit = runtime.discomfortIpLimiter
      ? runtime.discomfortIpLimiter.hit("discomfort-ip:" + clientIp(req))
      : { limited: false };
    if (ipHit.limited) {
      return json(res, 429, {
        ok: false,
        error: "rate_limited",
        message: "Please wait a moment before sending another report.",
        retry_after_seconds: ipHit.retryAfterSeconds
      });
    }
    const userHit = runtime.discomfortUserLimiter
      ? runtime.discomfortUserLimiter.hit("discomfort-user:" + resolved.user.id)
      : { limited: false };
    if (userHit.limited) {
      return json(res, 429, {
        ok: false,
        error: "rate_limited",
        message: "Please wait a moment before sending another report.",
        retry_after_seconds: userHit.retryAfterSeconds
      });
    }
    result = await play.recordDiscomfort(resolved.user, slugFromReq(req, body), {
      reason_code: body.reason_code,
      note: body.note,
      contact_ok: body.contact_ok
    });
  } else {
    return json(res, 422, {
      ok: false,
      error: "validation",
      fields: ["action"],
      allowed: ["refresh", "event", "discomfort"]
    });
  }
  return json(res, result.status, result.body);
};
