"use strict";

const { getAuthEnv } = require("./_lib/env");
const { issueCsrf, csrfCookieHeader, CSRF_COOKIE } = require("./_lib/csrf");
const { json, noStore, methodNotAllowed } = require("./_lib/http");
const { appendSetCookie } = require("./_lib/session-cookie");

module.exports = async function handler(req, res) {
  noStore(res);
  if (req.method !== "GET") {
    return methodNotAllowed(res, "GET");
  }

  const env = getAuthEnv();
  const token = issueCsrf(env.csrfSecret);
  appendSetCookie(res, csrfCookieHeader(token, env.cookieSecure));
  return json(res, 200, {
    ok: true,
    csrf_token: token,
    cookie: CSRF_COOKIE,
    // Public feature flags only — never secrets.
    otp_login_enabled: !!env.otpLoginEnabled
  });
};
