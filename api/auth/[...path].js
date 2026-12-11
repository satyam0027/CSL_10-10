"use strict";

const { createCatchAllDispatcher } = require("../_lib/dispatch-route");

const routeMap = {
  "forgot-password": require("../_routes/auth/forgot-password"),
  logout: require("../_routes/auth/logout"),
  "logout-all": require("../_routes/auth/logout-all"),
  me: require("../_routes/auth/me"),
  mfa: require("../_routes/auth/mfa"),
  reauth: require("../_routes/auth/reauth"),
  "request-code": require("../_routes/auth/request-code"),
  "reset-password": require("../_routes/auth/reset-password"),
  "sign-in": require("../_routes/auth/sign-in"),
  "sign-in-otp": require("../_routes/auth/sign-in-otp"),
  "sign-up": require("../_routes/auth/sign-up"),
  "test-login": require("../_routes/auth/test-login"),
  "verify-code": require("../_routes/auth/verify-code"),
  "verify-otp": require("../_routes/auth/verify-otp")
};

module.exports = createCatchAllDispatcher(routeMap, {
  group: "auth",
  paramName: "path"
});
