"use strict";

/**
 * Apply baseline security headers on API responses.
 * Transport HTTPS/HSTS is also set at the edge via vercel.json.
 */
function applySecurityHeaders(res) {
  if (!res || !res.setHeader) return;
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), browsing-topics=()"
  );
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
}

function applyLogoutClearSiteData(res) {
  // Clear HTTP cache for this origin so Back after logout cannot show private HTML.
  // Do not clear cookies here — logout already expires the session cookie explicitly.
  res.setHeader("Clear-Site-Data", "\"cache\"");
}

module.exports = {
  applySecurityHeaders,
  applyLogoutClearSiteData
};
