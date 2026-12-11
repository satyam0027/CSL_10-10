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
const { isTestAppEnv } = require("../../_lib/env");
const { noStore } = require("../../_lib/http");

/**
 * APP_ENV=test only. Returns 404 in any other environment.
 */
module.exports = async function handler(req, res) {
  noStore(res);
  const runtime = getRuntime();
  const { env, auth } = runtime;

  if (!isTestAppEnv(env)) {
    return json(res, 404, { ok: false, error: "not_found" });
  }
  if (!hitApiRateLimit(req, res, runtime)) return;
  if (!guardPost(req, res, env)) return;

  const body = readJsonBody(req);
  const result = await auth.testPasswordLogin({
    email: body.email,
    password: body.password,
    ip: clientIp(req),
    userAgent: req.headers && req.headers["user-agent"],
    clientDeviceId:
      (req.headers && (req.headers["x-csl-device-id"] || req.headers["X-CSL-Device-Id"])) || ""
  });

  if (result.ok && result.sessionToken) {
    setSessionCookie(res, env, result.sessionToken, result.sessionExpiresAt);
    if (result.userId) {
      const { maybeAttachCheckinGuest } = require("../../_lib/checkin-attach");
      await maybeAttachCheckinGuest(req, env, result.userId);
    }
  }
  return json(res, result.status, result.body);
};
