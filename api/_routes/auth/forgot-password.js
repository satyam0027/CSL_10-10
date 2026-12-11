"use strict";

const {
  getRuntime,
  guardPost,
  json,
  clientIp,
  readJsonBody,
  hitApiRateLimit
} = require("../../_lib/runtime");

module.exports = async function handler(req, res) {
  const runtime = getRuntime();
  const { env, passwordAuth } = runtime;
  if (!hitApiRateLimit(req, res, runtime)) return;
  if (!guardPost(req, res, env)) return;

  const body = readJsonBody(req);
  const host = (req.headers && (req.headers["x-forwarded-host"] || req.headers.host)) || "";
  const proto = (req.headers && req.headers["x-forwarded-proto"]) || "https";
  const origin = host ? proto + "://" + String(host).split(",")[0].trim() : "";

  const result = await passwordAuth.resetPassword({
    action: "request",
    email: body.email,
    ip: clientIp(req),
    origin: origin
  });
  return json(res, result.status, result.body);
};
