"use strict";

const {
  getRuntime,
  guardPost,
  json,
  sessionTokenFromReq,
  sessionOptsFromReq,
  readJsonBody
} = require("../../_lib/runtime");
const { noStore, methodNotAllowed } = require("../../_lib/http");

module.exports = async function handler(req, res) {
  noStore(res);
  const { env, auth } = getRuntime();
  if (req.method !== "POST") {
    return methodNotAllowed(res, "POST");
  }
  if (!guardPost(req, res, env)) return;

  const body = readJsonBody(req);
  const action = String(body.action || "start").toLowerCase();
  const token = sessionTokenFromReq(req);
  const opts = sessionOptsFromReq(req);

  let result;
  if (action === "verify_old") {
    result = await auth.verifyEmailChangeOld(token, body, opts);
  } else if (action === "verify_new") {
    result = await auth.verifyEmailChangeNew(token, body, opts);
  } else {
    result = await auth.startEmailChange(token, body, opts);
  }

  const out = Object.assign({}, result.body);
  if (result._testCode && env.deliveryMode === "stub_ok") {
    out.dev_code = result._testCode;
  }
  return json(res, result.status, out);
};
