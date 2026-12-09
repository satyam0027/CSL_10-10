"use strict";

const crypto = require("crypto");
const { hmacHex } = require("./crypto-hash");

const CSRF_COOKIE = "csl_csrf";
const CSRF_HEADER = "x-csrf-token";

function signToken(secret, token) {
  return token + "." + hmacHex(secret, "csrf:" + token).slice(0, 32);
}

function issueCsrf(secret) {
  const raw = crypto.randomBytes(24).toString("base64url");
  return signToken(secret, raw);
}

function parseCsrfCookie(value) {
  return String(value || "");
}

function verifyCsrf(secret, cookieToken, headerToken) {
  const cookie = String(cookieToken || "");
  const header = String(headerToken || "");
  if (!cookie || !header || cookie !== header) return false;
  const parts = cookie.split(".");
  if (parts.length !== 2) return false;
  const expected = signToken(secret, parts[0]);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(cookie, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function csrfCookieHeader(token, secure) {
  const parts = [
    CSRF_COOKIE + "=" + encodeURIComponent(token),
    "Path=/",
    "SameSite=Lax",
    "HttpOnly"
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

module.exports = {
  CSRF_COOKIE,
  CSRF_HEADER,
  issueCsrf,
  parseCsrfCookie,
  verifyCsrf,
  csrfCookieHeader
};
