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
  const { env, passwordAuth, auth } = getRuntime();
  if (!guardPost(req, res, env)) return;

  const token = sessionTokenFromReq(req);
  const result = passwordAuth
    ? await passwordAuth.signOut(token)
    : await auth.logout(token);
  clearSessionCookie(res, env);
  applyLogoutClearSiteData(res);
  return json(res, result.status, result.body);
};
