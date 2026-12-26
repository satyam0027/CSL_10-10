"use strict";

const { createCatchAllDispatcher } = require("../_lib/dispatch-route");

const routeMap = {
  activity: require("../_routes/member/activity"),
  appointments: require("../_routes/member/appointments"),
  experts: require("../_routes/member/experts"),
  consents: require("../_routes/member/consents"),
  email: require("../_routes/member/email"),
  entitlements: require("../_routes/member/entitlements"),
  home: require("../_routes/member/home"),
  learning: require("../_routes/member/learning"),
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

const dispatch = createCatchAllDispatcher(routeMap, {
  group: "member",
  paramName: "path"
});

function decodePart(part) {
  try {
    return decodeURIComponent(part);
  } catch (_err) {
    return part;
  }
}

/**
 * Vercel keeps req.url as the original public address after a rewrite.
 * Map those addresses onto the one-segment guided-practice route and keep
 * the slug or view on req.query, the same way check-in rewrites keep the id.
 */
function applyPublicPracticeRewrite(req) {
  const pathname = String((req && req.url) || "").split("?")[0];
  const query = Object.assign({}, (req && req.query) || {});
  let matched = false;

  if (pathname === "/sitemap.xml") {
    query.path = "guided-practice";
    if (query.view == null || query.view === "") query.view = "sitemap";
    matched = true;
  } else if (
    pathname === "/guided-practices" ||
    pathname === "/guided-practices/" ||
    pathname === "/guided-practices/index.html"
  ) {
    query.path = "guided-practice";
    if (query.view == null || query.view === "") query.view = "list";
    matched = true;
  } else {
    const slugMatch = pathname.match(/^\/guided-practices\/([^/]+?)(?:\/|\/index\.html)?$/);
    if (slugMatch && slugMatch[1] !== "index.html") {
      query.path = "guided-practice";
      if (query.slug == null || query.slug === "") query.slug = decodePart(slugMatch[1]);
      matched = true;
    }
  }

  if (matched) req.query = query;
  return matched;
}

module.exports = async function handler(req, res) {
  applyPublicPracticeRewrite(req);
  return dispatch(req, res);
};
