"use strict";

const { getAuthEnv, assertProductionSecrets } = require("./env");
const { createRateLimiter } = require("./rate-limit");
const { createOtpDeliverer } = require("./otp-delivery");
const { createAuthService } = require("./auth-service");
const { createAuthModule } = require("./auth");
const { createMemoryAuthStore } = require("./auth-store-memory");
const { createSupabaseAuthStore } = require("./auth-store-supabase");
const { verifyCsrf, CSRF_COOKIE, CSRF_HEADER } = require("./csrf");
const {
  json,
  clientIp,
  parseCookies,
  readJsonBody,
  bodyTooLarge,
  methodNotAllowed
} = require("./http");
const {
  SESSION_COOKIE,
  sessionCookieHeader,
  clearSessionCookieHeader,
  appendSetCookie
} = require("./session-cookie");
const { deviceKey } = require("./device");
const { safeLog } = require("./safe-log");
const { hashSessionToken } = require("./crypto-hash");

let singleton;

function createSupabaseClient(env) {
  // Lazy require so unit tests without the package still load memory mode.
  const { createClient } = require("@supabase/supabase-js");
  return createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

function buildRuntime(overrides) {
  const env = (overrides && overrides.env) || getAuthEnv();
  if (!(overrides && overrides.skipProductionAssert)) {
    assertProductionSecrets(env);
  }

  const store =
    (overrides && overrides.store) ||
    (env.supabaseUrl && env.supabaseServiceRoleKey
      ? createSupabaseAuthStore(createSupabaseClient(env))
      : createMemoryAuthStore());

  const ipLimiter =
    (overrides && overrides.ipLimiter) ||
    createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 });
  const accountLimiter =
    (overrides && overrides.accountLimiter) ||
    createRateLimiter({ windowMs: 15 * 60 * 1000, max: 8 });
  const apiLimiter =
    (overrides && overrides.apiLimiter) ||
    createRateLimiter({ windowMs: 15 * 60 * 1000, max: 120 });
  const discomfortIpLimiter =
    (overrides && overrides.discomfortIpLimiter) ||
    createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 });
  const discomfortUserLimiter =
    (overrides && overrides.discomfortUserLimiter) ||
    createRateLimiter({ windowMs: 60 * 60 * 1000, max: 3 });

  const deliverOtp =
    (overrides && overrides.deliverOtp) || createOtpDeliverer(env, { capture: overrides && overrides.captureOtp });

  const auth = createAuthService({
    store,
    env,
    deliverOtp,
    ipLimiter,
    accountLimiter,
    now: overrides && overrides.now,
    randomDigits: overrides && overrides.randomDigits
  });

  // Primary email/password surface (signUp / signIn / signOut / resetPassword).
  const passwordAuth =
    (overrides && overrides.passwordAuth) ||
    createAuthModule({
      store,
      env,
      ipLimiter,
      accountLimiter,
      now: overrides && overrides.now,
      supabaseClients: overrides && overrides.supabaseClients
    });

  return {
    env,
    store,
    auth,
    passwordAuth,
    ipLimiter,
    accountLimiter,
    apiLimiter,
    discomfortIpLimiter,
    discomfortUserLimiter,
    createPracticeSignedUrl: overrides && overrides.createPracticeSignedUrl,
    downloadPracticeCaptionText: overrides && overrides.downloadPracticeCaptionText,
    playRefreshLimiters: overrides && overrides.playRefreshLimiters
  };
}

function getRuntime() {
  if (!singleton) singleton = buildRuntime();
  return singleton;
}

function resetRuntimeForTests(overrides) {
  singleton = buildRuntime(
    Object.assign({ skipProductionAssert: true }, overrides || {})
  );
  return singleton;
}

function requireCsrf(req, env) {
  const cookies = parseCookies(req);
  const header = req.headers && (req.headers[CSRF_HEADER] || req.headers["X-CSRF-Token"]);
  return verifyCsrf(env.csrfSecret, cookies[CSRF_COOKIE], header);
}

function sessionTokenFromReq(req) {
  const cookies = parseCookies(req);
  return cookies[SESSION_COOKIE] || "";
}

function sessionOptsFromReq(req) {
  const headers = req.headers || {};
  return {
    userAgent: headers["user-agent"] || headers["User-Agent"] || "",
    clientDeviceId: headers["x-csl-device-id"] || headers["X-CSL-Device-Id"] || "",
    renew: true,
    checkDevice: true
  };
}

function deviceHeaderPresent(req) {
  const headers = (req && req.headers) || {};
  return (
    Object.prototype.hasOwnProperty.call(headers, "x-csl-device-id") ||
    Object.prototype.hasOwnProperty.call(headers, "X-CSL-Device-Id")
  );
}

function presentedDeviceKeyPrefix(env, opts) {
  const options = opts || {};
  return deviceKey(
    env && env.otpPepper,
    options.userAgent,
    options.clientDeviceId
  ).slice(0, 8);
}

function deviceDiagnosticFields(req, env, route) {
  const opts = sessionOptsFromReq(req);
  return {
    route: route,
    device_header_present: deviceHeaderPresent(req),
    ua_length: String(opts.userAgent || "").length,
    presented_key_prefix: presentedDeviceKeyPrefix(env, opts)
  };
}

function logSignInOk(req, env) {
  safeLog("sign_in_ok", deviceDiagnosticFields(req, env, "sign-in"));
}

async function logDeviceMismatch(req, runtime, route) {
  const env = runtime && runtime.env;
  const store = runtime && runtime.store;
  const fields = deviceDiagnosticFields(req, env, route);
  let stored = "";
  const token = sessionTokenFromReq(req);
  if (token && store && store.findSessionByTokenHash && env && env.sessionSecret) {
    const session = await store.findSessionByTokenHash(
      hashSessionToken(env.sessionSecret, token)
    );
    stored = session && session.device_key ? String(session.device_key) : "";
  }
  fields.stored_key_prefix = stored.slice(0, 8);
  safeLog("device_mismatch", fields);
}

async function resolveRequestSession(req, auth) {
  return auth.resolveSession(sessionTokenFromReq(req), sessionOptsFromReq(req));
}

function setSessionCookie(res, env, token, expiresAt) {
  const maxAgeSeconds = Math.max(
    60,
    Math.floor((Date.parse(expiresAt) - Date.now()) / 1000)
  );
  appendSetCookie(
    res,
    sessionCookieHeader(token, { secure: env.cookieSecure, maxAgeSeconds })
  );
}

function maybeRenewSessionCookie(res, env, resolved, rawToken) {
  if (resolved && resolved.signed_in && resolved.renewedExpiresAt && rawToken) {
    setSessionCookie(res, env, rawToken, resolved.renewedExpiresAt);
  }
}

function clearSessionCookie(res, env) {
  // Expire both Secure and non-Secure variants so a COOKIE_SECURE flip
  // cannot leave a live session cookie behind after logout.
  appendSetCookie(res, clearSessionCookieHeader(false));
  appendSetCookie(res, clearSessionCookieHeader(true));
  void env;
}

function guardMutation(req, res, env, allowMethods, options) {
  const allowed = allowMethods || ["POST"];
  if (allowed.indexOf(req.method) === -1) {
    methodNotAllowed(res, allowed.join(", "));
    return false;
  }
  if (bodyTooLarge(req, options && options.maxBody)) {
    json(res, 413, { ok: false, error: "too_large" });
    return false;
  }
  if (!requireCsrf(req, env)) {
    json(res, 403, { ok: false, error: "csrf" });
    return false;
  }
  return true;
}

function guardPost(req, res, env, options) {
  return guardMutation(req, res, env, ["POST"], options);
}

function hitApiRateLimit(req, res, runtime) {
  const limiter = runtime && runtime.apiLimiter;
  if (!limiter) return true;
  const ip = clientIp(req);
  const result = limiter.hit("api:" + ip);
  if (result.limited) {
    json(res, 429, {
      ok: false,
      error: "rate_limited",
      scope: "ip",
      retry_after_seconds: result.retryAfterSeconds
    });
    return false;
  }
  return true;
}

module.exports = {
  buildRuntime,
  getRuntime,
  resetRuntimeForTests,
  requireCsrf,
  sessionTokenFromReq,
  sessionOptsFromReq,
  deviceHeaderPresent,
  logSignInOk,
  logDeviceMismatch,
  resolveRequestSession,
  setSessionCookie,
  maybeRenewSessionCookie,
  clearSessionCookie,
  guardPost,
  guardMutation,
  hitApiRateLimit,
  json,
  clientIp,
  readJsonBody,
  SESSION_COOKIE,
  CSRF_COOKIE,
  CSRF_HEADER,
  deviceKey
};
