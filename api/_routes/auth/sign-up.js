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
  const host = (req.headers && (req.headers["x-forwarded-host"] || req.headers.host)) || "";
  const proto = (req.headers && req.headers["x-forwarded-proto"]) || "https";
  const origin = host ? proto + "://" + String(host).split(",")[0].trim() : "";

  const result = await passwordAuth.signUp({
    email: body.email,
    password: body.password,
    display_name: body.display_name || body.name,
    consents: body.consents,
    attribution: body.attribution || null,
    locale: body.locale || null,
    ip: clientIp(req),
    userAgent: req.headers && req.headers["user-agent"],
    clientDeviceId:
      (req.headers && (req.headers["x-csl-device-id"] || req.headers["X-CSL-Device-Id"])) || "",
    origin: origin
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
