"use strict";

const { json } = require("../_lib/http");
const { segmentsFromReq } = require("../_lib/dispatch-route");

const routeMap = {
  session: require("../_routes/checkin/session"),
  result: require("../_routes/checkin/result"),
  report: require("../_routes/checkin/report")
};

module.exports = async function handler(req, res) {
  const segments = segmentsFromReq(req, "path");
  if (!segments.length) {
    return json(res, 404, { ok: false, error: "not_found", message: "Unknown checkin route." });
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

  if (key === "session" && segments.length !== 1) {
    return json(res, 404, { ok: false, error: "not_found", message: "Unknown checkin route." });
  }

  if ((key === "result" || key === "report") && segments.length > 2) {
    return json(res, 404, { ok: false, error: "not_found", message: "Unknown checkin route." });
  }

  return route(req, res);
};
