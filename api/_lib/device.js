"use strict";

const crypto = require("crypto");

/**
 * Build a stable device key from user-agent (+ optional client device id).
 * Stored only as a hash; used to detect new devices on an existing session cookie.
 */
function deviceKey(pepper, userAgent, clientDeviceId) {
  const ua = String(userAgent || "").slice(0, 300);
  const did = String(clientDeviceId || "").slice(0, 120);
  return crypto
    .createHmac("sha256", String(pepper || "device"))
    .update("device|")
    .update(ua)
    .update("|")
    .update(did)
    .digest("hex");
}

/** Short label for device lists — never treat as authoritative identity. */
function deviceLabel(userAgent) {
  const ua = String(userAgent || "").trim();
  if (!ua) return "Unknown device";
  let browser = "Browser";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = "Chrome";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = "Safari";

  let os = "device";
  if (/Windows/i.test(ua)) os = "Windows";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad|iOS/i.test(ua)) os = "iOS";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  return browser + " on " + os;
}

module.exports = {
  deviceKey,
  deviceLabel
};
