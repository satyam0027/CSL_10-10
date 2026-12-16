"use strict";

const {
  getRuntime,
  guardPost,
  json,
  clientIp,
  readJsonBody,
  setSessionCookie,
  hitApiRateLimit,
  sessionOptsFromReq,
  logSignInOk
} = require("../../_lib/runtime");

module.exports = async function handler(req, res) {
  const runtime = getRuntime();
  const { env, passwordAuth } = runtime;
  if (!hitApiRateLimit(req, res, runtime)) return;
  if (!guardPost(req, res, env)) return;

  const body = readJsonBody(req);
  const opts = sessionOptsFromReq(req);
  const result = await passwordAuth.signIn({
    email: body.email,
    password: body.password,
    ip: clientIp(req),
    userAgent: opts.userAgent,
    clientDeviceId: opts.clientDeviceId
  });

  if (result.ok && result.sessionToken) {
    setSessionCookie(res, env, result.sessionToken, result.sessionExpiresAt);
    logSignInOk(req, env);
    if (result.userId) {
      const { maybeAttachCheckinGuest } = require("../../_lib/checkin-attach");
      await maybeAttachCheckinGuest(req, env, result.userId);
    }
  }
  return json(res, result.status, result.body);
};
