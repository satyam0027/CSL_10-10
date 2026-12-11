"use strict";

const CHECKIN_GUEST_COOKIE = "csl_checkin_guest";

function checkinGuestCookieHeader(token, options) {
  const maxAge = Math.max(60, Number(options.maxAgeSeconds) || 60 * 60 * 24 * 7);
  const parts = [
    CHECKIN_GUEST_COOKIE + "=" + encodeURIComponent(token),
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=" + maxAge
  ];
  if (options.secure) parts.push("Secure");
  return parts.join("; ");
}

function clearCheckinGuestCookieHeader(secure) {
  const parts = [
    CHECKIN_GUEST_COOKIE + "=",
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0"
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

module.exports = {
  CHECKIN_GUEST_COOKIE,
  checkinGuestCookieHeader,
  clearCheckinGuestCookieHeader
};
