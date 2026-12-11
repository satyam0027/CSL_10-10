"use strict";

const {
  getRuntime,
  guardPost,
  json,
  clientIp,
  readJsonBody,
  setSessionCookie
} = require("../../_lib/runtime");

module.exports = async function handler(req, res) {
  const { env, auth } = getRuntime();
  if (!guardPost(req, res, env)) return;

  const body = readJsonBody(req);
  const result = await auth.verifyCode({
    email: body.email,
    intent: body.intent,
    code: body.code,
    challenge_id: body.challenge_id,
    display_name: body.display_name,
    consents: body.consents,
    attribution: body.attribution || null,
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
