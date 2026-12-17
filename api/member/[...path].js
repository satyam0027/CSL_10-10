"use strict";

const { createCatchAllDispatcher } = require("../_lib/dispatch-route");

const routeMap = {
  activity: require("../_routes/member/activity"),
  consents: require("../_routes/member/consents"),
  email: require("../_routes/member/email"),
  entitlements: require("../_routes/member/entitlements"),
  home: require("../_routes/member/home"),
  me: require("../_routes/member/me"),
  notifications: require("../_routes/member/notifications"),
  onboarding: require("../_routes/member/onboarding"),
  preferences: require("../_routes/member/preferences"),
  privacy: require("../_routes/member/privacy"),
  "guided-practice": require("../_routes/member/guided-practice"),
  "practice-play": require("../_routes/member/practice-play"),
  practices: require("../_routes/member/practices"),
  roles: require("../_routes/member/roles")
};

module.exports = createCatchAllDispatcher(routeMap, {
  group: "member",
  paramName: "path"
});
