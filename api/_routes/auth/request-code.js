"use strict";

const {
  getRuntime,
  guardPost,
  json,
  clientIp,
  readJsonBody
} = require("../../_lib/runtime");

module.exports = async function handler(req, res) {
  const { env, auth } = getRuntime();
  if (!guardPost(req, res, env)) return;

  const body = readJsonBody(req);
  const result = await auth.requestCode({
    email: body.email,
    intent: body.intent,
    ip: clientIp(req)
  });
  return json(res, result.status, result.body);
};
