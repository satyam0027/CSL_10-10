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
  const result = await passwordAuth.signInWithOtp({
    email: body.email,
    ip: clientIp(req)
  });
  return json(res, result.status, result.body);
};
