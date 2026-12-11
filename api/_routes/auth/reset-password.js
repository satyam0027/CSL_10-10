"use strict";

const {
  getRuntime,
  guardPost,
  json,
  clientIp,
  readJsonBody,
  setSessionCookie,
  hitApiRateLimit
} = require("../../_lib/runtime");

module.exports = async function handler(req, res) {
  const runtime = getRuntime();
  const { env, passwordAuth } = runtime;
  if (!hitApiRateLimit(req, res, runtime)) return;
  if (!guardPost(req, res, env)) return;

  const body = readJsonBody(req);
  const result = await passwordAuth.resetPassword({
    action: "complete",
    password: body.password,
    code: body.code,
    token_hash: body.token_hash || body.token,
    ip: clientIp(req),
    userAgent: req.headers && req.headers["user-agent"],
    clientDeviceId:
      (req.headers && (req.headers["x-csl-device-id"] || req.headers["X-CSL-Device-Id"])) || ""
  });

  if (result.ok && result.sessionToken) {
    setSessionCookie(res, env, result.sessionToken, result.sessionExpiresAt);
  }
  return json(res, result.status, result.body);
};
