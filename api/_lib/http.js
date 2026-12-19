"use strict";

const { applySecurityHeaders } = require("./security-headers");

const MAX_BODY = 16000;

function noStore(res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
}

function json(res, status, body) {
  applySecurityHeaders(res);
  noStore(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

function clientIp(req) {
  const forwarded = req.headers && req.headers["x-forwarded-for"];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded || "";
  const fromForward = String(raw).split(",")[0].trim();
  if (fromForward) return fromForward.slice(0, 80);
  const realIp = req.headers && req.headers["x-real-ip"];
  if (realIp) return String(realIp).trim().slice(0, 80);
  return String((req.socket && req.socket.remoteAddress) || "unknown").slice(0, 80);
}

function parseCookies(req) {
  const header = req.headers && req.headers.cookie;
  const out = {};
  if (!header) return out;
  String(header).split(";").forEach(function (part) {
    const idx = part.indexOf("=");
    if (idx < 0) return;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) return;
    try {
      out[key] = decodeURIComponent(value);
    } catch (_err) {
      out[key] = value;
    }
  });
  return out;
}

function readJsonBody(req) {
  if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
    return req.body;
  }
  return {};
}

function bodyTooLarge(req, maxBody) {
  const limit = Number(maxBody) > 0 ? Number(maxBody) : MAX_BODY;
  const declared = Number(req.headers && req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > limit) return true;
  try {
    if (JSON.stringify(readJsonBody(req)).length > limit) return true;
  } catch (_err) {
    return true;
  }
  return false;
}

function methodNotAllowed(res, allow) {
  res.setHeader("Allow", allow);
  return json(res, 405, { ok: false, error: "method_not_allowed" });
}

module.exports = {
  MAX_BODY,
  noStore,
  json,
  clientIp,
  parseCookies,
  readJsonBody,
  bodyTooLarge,
  methodNotAllowed
};
