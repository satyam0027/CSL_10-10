"use strict";

const { json } = require("./http");

/**
 * Shared catch-all dispatch for grouped Vercel handlers.
 * Keeps public URLs like /api/auth/sign-in while counting as one function.
 */

function segmentsFromReq(req, paramName) {
  const key = paramName || "path";
  const q = req.query && req.query[key];
  if (Array.isArray(q)) {
    return q
      .map(function (part) {
        return String(part || "").trim();
      })
      .filter(Boolean);
  }
  if (typeof q === "string" && q.trim()) {
    return q
      .split("/")
      .map(function (part) {
        return part.trim();
      })
      .filter(Boolean);
  }

  // Local / non-Vercel: parse pathname after /api/<group>/
  const rawUrl = String((req && req.url) || "");
  const pathname = rawUrl.split("?")[0];
  const parts = pathname.replace(/^\/+/, "").split("/").filter(Boolean);
  // ["api", "auth", "sign-in"] or ["auth", "sign-in"] depending on rewrite
  if (parts[0] === "api" && parts.length >= 3) {
    return parts.slice(2);
  }
  if (parts.length >= 2) {
    return parts.slice(1);
  }
  return [];
}

function createCatchAllDispatcher(routeMap, options) {
  const paramName = (options && options.paramName) || "path";
  const groupLabel = (options && options.group) || "api";

  return async function handler(req, res) {
    const segments = segmentsFromReq(req, paramName);
    if (segments.length !== 1) {
      return json(res, 404, {
        ok: false,
        error: "not_found",
        message: "Unknown " + groupLabel + " route."
      });
    }
    const key = segments[0];
    const route = routeMap[key];
    if (!route || typeof route !== "function") {
      return json(res, 404, {
        ok: false,
        error: "not_found",
        message: "Unknown " + groupLabel + " route: " + key,
        allowed: Object.keys(routeMap).sort()
      });
    }
    return route(req, res);
  };
}

module.exports = {
  segmentsFromReq,
  createCatchAllDispatcher
};
