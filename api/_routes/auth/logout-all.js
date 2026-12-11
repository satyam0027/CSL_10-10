"use strict";

const {
  getRuntime,
  guardPost,
  json,
  sessionTokenFromReq,
  clearSessionCookie
} = require("../../_lib/runtime");
const { applyLogoutClearSiteData } = require("../../_lib/security-headers");

module.exports = async function handler(req, res) {
  const { env, auth } = getRuntime();
  if (!guardPost(req, res, env)) return;

  const result = await auth.logoutAll(sessionTokenFromReq(req));
  if (result.ok) {
    clearSessionCookie(res, env);
    applyLogoutClearSiteData(res);
  }
  return json(res, result.status, result.body);
};
