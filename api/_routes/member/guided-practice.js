"use strict";

const { getRuntime, hitApiRateLimit } = require("../../_lib/runtime");
const { applySecurityHeaders } = require("../../_lib/security-headers");
const {
  createPracticeLandingService,
  parsePublicSlug,
  parsePublicView
} = require("../../_lib/practice-landing-service");
const {
  siteOriginFromEnv,
  renderPublishedLanding,
  renderComingSoon,
  renderUnavailable,
  renderListPage,
  renderSitemap
} = require("../../_lib/practice-landing-html");

const PUBLIC_CACHE = "public, s-maxage=300, stale-while-revalidate=3600";

function firstQueryValue(raw) {
  if (Array.isArray(raw)) return raw.length ? raw[0] : "";
  return raw;
}

function queryFromReq(req) {
  const out = Object.assign({}, (req && req.query) || {});
  try {
    const url = new URL(req.url || "/", "https://curesoullife.org");
    url.searchParams.forEach(function (value, key) {
      if (out[key] == null || out[key] === "") out[key] = value;
    });
  } catch (_err) {
    /* keep query object */
  }
  return out;
}

function sendHtml(res, status, html, extraHeaders, cacheControl) {
  applySecurityHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", cacheControl || "no-store");
  if (extraHeaders) {
    Object.keys(extraHeaders).forEach(function (key) {
      res.setHeader(key, extraHeaders[key]);
    });
  }
  res.end(html);
}

function sendXml(res, status, xml, cacheControl) {
  applySecurityHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", cacheControl || "no-store");
  res.end(xml);
}

function sendNotFound(res) {
  return sendHtml(
    res,
    404,
    renderComingSoon({
      title: "Guided practice",
      minutes: null,
      category: ""
    }),
    { "X-Robots-Tag": "noindex" },
    "no-store"
  );
}

function sendUnavailable(res) {
  return sendHtml(
    res,
    503,
    renderUnavailable(),
    { "X-Robots-Tag": "noindex" },
    "no-store"
  );
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    applySecurityHeaders(res);
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Method not allowed");
    return;
  }

  const runtime = getRuntime();
  if (!hitApiRateLimit(req, res, runtime)) return;

  try {
    const origin = siteOriginFromEnv({
      authRedirectBase: runtime.env && runtime.env.authRedirectBase,
      siteUrl: runtime.env && runtime.env.siteUrl
    });
    const landing = createPracticeLandingService(runtime.store);
    const query = queryFromReq(req);
    const view = parsePublicView(firstQueryValue(query.view));
    const slug = parsePublicSlug(firstQueryValue(query.slug));

    if (view == null || slug == null) {
      return sendNotFound(res);
    }
    if ((view === "list" || view === "sitemap") && slug) {
      return sendNotFound(res);
    }

    if (view === "sitemap") {
      const slugs = await landing.listPublishedSitemapSlugs();
      return sendXml(res, 200, renderSitemap(origin, slugs), PUBLIC_CACHE);
    }

    if (view === "list" || (!slug && !view)) {
      const cards = await landing.listPublicCards();
      return sendHtml(res, 200, renderListPage(cards, origin), null, PUBLIC_CACHE);
    }

    const resolved = await landing.resolveLanding(slug);
    if (resolved.kind === "published") {
      return sendHtml(res, 200, renderPublishedLanding(origin, resolved.practice), null, PUBLIC_CACHE);
    }
    if (resolved.kind === "coming_soon") {
      return sendHtml(res, 200, renderComingSoon(resolved), { "X-Robots-Tag": "noindex" }, "no-store");
    }
    return sendNotFound(res);
  } catch (_err) {
    return sendUnavailable(res);
  }
};
