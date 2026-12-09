"use strict";

const SESSION_COOKIE = "csl_session";

function sessionCookieHeader(token, options) {
  const maxAge = Math.max(60, Number(options.maxAgeSeconds) || 60 * 60 * 24 * 30);
  const parts = [
    SESSION_COOKIE + "=" + encodeURIComponent(token),
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=" + maxAge
  ];
  if (options.secure) parts.push("Secure");
  return parts.join("; ");
}

function clearSessionCookieHeader(secure) {
  const parts = [
    SESSION_COOKIE + "=",
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0"
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function appendSetCookie(res, value) {
  const prev = res.getHeader && res.getHeader("Set-Cookie");
  if (!prev) {
    res.setHeader("Set-Cookie", value);
    return;
  }
  const list = Array.isArray(prev) ? prev.slice() : [prev];
  list.push(value);
  res.setHeader("Set-Cookie", list);
}

module.exports = {
  SESSION_COOKIE,
  sessionCookieHeader,
  clearSessionCookieHeader,
  appendSetCookie
};
