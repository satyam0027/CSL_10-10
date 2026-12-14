"use strict";

const { json } = require("../_lib/http");
const { segmentsFromReq } = require("../_lib/dispatch-route");
const { testDebug, logResultDenied } = require("../_lib/checkin-debug");
const { getRuntime } = require("../_lib/runtime");

const routeMap = {
  session: require("../_routes/checkin/session"),
  result: require("../_routes/checkin/result"),
  report: require("../_routes/checkin/report"),
  history: require("../_routes/checkin/history"),
  compare: require("../_routes/checkin/history").compare,
  mydata: require("../_routes/checkin/mydata"),
  cleanup: require("../_routes/checkin/cleanup")
};

/**
 * Segments after /api/checkin/ taken from the real request URL. Vercel's
 * `req.query.path` shape differs between runtimes, so the URL wins when it
 * names a known route; the query value is only the fallback.
 */
function segmentsFromUrl(req) {
  const pathname = String((req && req.url) || "").split("?")[0];
  const parts = pathname.split("/").filter(Boolean);
  const idx = parts.indexOf("checkin");
  if (idx < 0) return [];
  const rest = parts.slice(idx + 1).map(function (part) {
    try {
      return decodeURIComponent(part);
    } catch (_err) {
      return part;
    }
  });
  if (!rest.length || !routeMap[rest[0]]) return [];
  return rest;
}

function notFound(req, res, key, reason, message) {
  let env = null;
  try {
    env = getRuntime().env;
  } catch (_err) {
    env = null;
  }
  const facts = { reason: reason };
  // Result-route refusals are always logged with their reason code.
  if (key === "result" || !key) logResultDenied(404, "not_found", facts);
  const body = { ok: false, error: "not_found", message: message };
  if (key === "result" && env) {
    const debug = testDebug(env, facts);
    if (debug) body.debug = debug;
  }
  return json(res, 404, body);
}

module.exports = async function handler(req, res) {
  const fromUrl = segmentsFromUrl(req);
  const segments = fromUrl.length ? fromUrl : segmentsFromReq(req, "path");
  if (!segments.length) {
    return notFound(req, res, "", "route_missing", "Unknown checkin route.");
  }

  const key = segments[0];
  const route = routeMap[key];
  if (!route) {
    return json(res, 404, {
      ok: false,
      error: "not_found",
      message: "Unknown checkin route: " + key,
      allowed: Object.keys(routeMap).sort()
    });
  }

  // /api/checkin/result/<attemptId>  and  /api/checkin/report/<attemptId>
  if ((key === "result" || key === "report") && segments[1]) {
    req.query = Object.assign({}, req.query || {}, { id: segments[1] });
  }

  const singleSegment = ["session", "history", "compare", "mydata", "cleanup"];
  if (singleSegment.indexOf(key) !== -1 && segments.length !== 1) {
    return json(res, 404, { ok: false, error: "not_found", message: "Unknown checkin route." });
  }

  if ((key === "result" || key === "report") && segments.length > 2) {
    return notFound(req, res, key, "route_too_many_segments", "Unknown checkin route.");
  }

  return route(req, res);
};
