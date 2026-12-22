"use strict";

const { escapeHtml, escapeJsonForHtml } = require("./html-escape");
const safetyNote = require("../../js/practice-safety-note");

/** Host used by every static page's canonical tag; the sitemap must match it on every deployment. */
const CANONICAL_ORIGIN = "https://curesoullife.org";

/**
 * Public pages that return 200 and are indexable, written exactly as their
 * canonical URL. Addresses that redirect (/practices/<slug>) and /app/ pages
 * are never listed; tests check this list against vercel.json and the files.
 */
const STATIC_SITEMAP_PATHS = [
  "/",
  "/curesoullife",
  "/human-transformation",
  "/human-operating-system",
  "/knowledge",
  "/knowledge/learning",
  "/research",
  "/experiences",
  "/experiences/stories",
  "/guided-practices/",
  "/community",
  "/community/global-network",
  "/about",
  "/about/founder",
  "/human-transformation/life-decoding",
  "/experiences/retreats",
  "/personal-guidance",
  "/programs",
  "/programs/life-reset-7",
  "/programs/life-reset-one-day",
  "/programs/inner-balance-transformation",
  "/contact",
  "/blog",
  "/blog/how-to-understand-yourself-better",
  "/blog/how-to-build-an-unbreakable-mindset",
  "/blog/human-transformation-journey-of-self-discovery",
  "/blog/how-to-stop-overthinking-and-find-mental-peace",
  "/blog/how-to-let-go-of-the-past-and-move-forward",
  "/blog/how-to-build-a-healthy-daily-routine",
  "/blog/understanding-conscious-living",
  "/blog/how-silence-can-help-you-understand-yourself-better",
  "/blog/what-is-spiritual-wellness",
  "/blog/mind-body-connection-explained",
  "/blog/how-to-practice-gratitude-every-day",
  "/privacy-policy",
  "/terms-of-use",
  "/wellness-disclaimer",
  "/programs/life-reset-check-in",
  "/practices",
  "/mentorship",
  "/academy",
  "/yoga-ayurveda",
  "/yoga",
  "/meditation",
  "/ayurveda",
  "/guidance/free-expert",
  "/guidance/yoga-expert",
  "/guidance/ayurveda-expert",
  "/academy/learning-pathways",
  "/academy/human-operating-system-education",
  "/membership/daily",
  "/help",
  "/refund-cancellation",
  "/login",
  "/register",
  "/my-account"
];

function siteOriginFromEnv(env) {
  const raw = String((env && (env.authRedirectBase || env.siteUrl)) || "").replace(/\/$/, "");
  if (raw && /^https:\/\/[a-z0-9.-]+$/i.test(raw)) return raw;
  return "https://curesoullife.org";
}

function minutesLabel(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return "";
  const mins = Math.max(1, Math.round(n / 60));
  return mins + " min";
}

function playerReturnPath(slug) {
  return "/app/practices/player/?slug=" + encodeURIComponent(slug);
}

function registerHref(slug) {
  return "/register/?return=" + encodeURIComponent(playerReturnPath(slug));
}

function loginHref(slug) {
  return "/login/?return=" + encodeURIComponent(playerReturnPath(slug));
}

function chromeHeader() {
  return (
    '<a class="skip-link" href="#main">Skip to content</a>' +
    '<header class="site-header" data-header>' +
    '<div class="header-inner">' +
    '<a class="wordmark wordmark-compact" data-wordmark href="/index.html" aria-label="CureSoulLife home">' +
    '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="11" fill="none" stroke="currentColor" stroke-width="1.3"/>' +
    '<path d="M8 19.5h16M11.5 19.5 16 13l4.5 6.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"/></svg>' +
    "<span>CureSoulLife</span></a>" +
    '<nav class="desktop-nav" aria-label="Primary">' +
    '<a class="nav-sublink" href="/guided-practices/">Guided Practices</a>' +
    '<a class="nav-sublink" href="/meditation/index.html">Meditation</a>' +
    '<a class="nav-sublink" href="/yoga/index.html">Yoga</a>' +
    "</nav>" +
    '<div class="header-auth">' +
    '<a class="header-login" href="/login/index.html">Login</a>' +
    '<a class="btn btn-primary btn-small header-join" href="/register/index.html">Join Free</a>' +
    "</div></div></header>"
  );
}

function chromeFooter() {
  return (
    '<footer class="site-footer" data-footer><div class="container footer-shell">' +
    '<div class="footer-brand"><p class="footer-name">CureSoulLife</p>' +
    '<p class="footer-role">Global Human Transformation Institution</p>' +
    '<p class="footer-mantra">Heal. Grow. Awaken. Transform.</p></div>' +
    '<div class="footer-bottom"><p class="footer-copy">© CureSoulLife.org · सृजन, साधना और मोक्ष</p></div>' +
    "</div></footer>"
  );
}

function pageShell(opts) {
  const robots = opts.robots || "index,follow";
  const extraHead = opts.extraHead || "";
  return (
    "<!DOCTYPE html><html lang=\"en\"><head>" +
    '<meta charset="utf-8">' +
    '<script>document.documentElement.classList.add("js");</script>' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="description" content="' +
    escapeHtml(opts.description) +
    '">' +
    '<meta name="theme-color" content="#F7F3E8">' +
    '<meta name="robots" content="' +
    escapeHtml(robots) +
    '">' +
    (opts.canonical
      ? '<link rel="canonical" href="' + escapeHtml(opts.canonical) + '">'
      : "") +
    extraHead +
    "<title>" +
    escapeHtml(opts.title) +
    "</title>" +
    '<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">' +
    '<link rel="stylesheet" href="/assets/css/tokens.css">' +
    '<link rel="stylesheet" href="/css/styles.css">' +
    '<link rel="stylesheet" href="/css/components.css">' +
    '<link rel="stylesheet" href="/css/practice-pages.css">' +
    "</head><body>" +
    chromeHeader() +
    '<main id="main" tabindex="-1">' +
    opts.main +
    "</main>" +
    chromeFooter() +
    (opts.scripts || "") +
    "</body></html>"
  );
}

function publishedHead(origin, practice) {
  const canonical = origin + "/guided-practices/" + encodeURIComponent(practice.slug) + "/";
  const image = origin + "/assets/logo.png";
  const description = practice.description || practice.title + " guided practice.";
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: practice.title,
    description: description,
    url: canonical
  };
  return (
    '<meta property="og:type" content="website">' +
    '<meta property="og:site_name" content="CureSoulLife">' +
    '<meta property="og:title" content="' +
    escapeHtml(practice.title + " | CureSoulLife") +
    '">' +
    '<meta property="og:description" content="' +
    escapeHtml(description) +
    '">' +
    '<meta property="og:url" content="' +
    escapeHtml(canonical) +
    '">' +
    '<meta property="og:image" content="' +
    escapeHtml(image) +
    '">' +
    '<script type="application/ld+json">' +
    escapeJsonForHtml(jsonLd) +
    "</script>"
  );
}

function renderTemplateSection(practice) {
  const template = practice && practice.template;
  if (template !== "yoga" && template !== "ayurveda") return "";
  const bits = [];
  if (template === "ayurveda") {
    bits.push(
      '<p class="support" data-ayurveda-line>' +
        escapeHtml(practice.ayurveda_line || "Education only. Not treatment or a personal plan.") +
        "</p>"
    );
    if (practice.evidence_note) {
      bits.push(
        "<h3>Evidence note</h3><p class=\"support\">" + escapeHtml(practice.evidence_note) + "</p>"
      );
    }
  }
  if (template === "yoga") {
    if (practice.instructor) {
      bits.push("<h3>Instructor</h3><p class=\"support\">" + escapeHtml(practice.instructor) + "</p>");
    }
    if (practice.equipment) {
      bits.push("<h3>Equipment</h3><p class=\"support\">" + escapeHtml(practice.equipment) + "</p>");
    }
    if (practice.modifications) {
      bits.push(
        "<h3>Modifications</h3><p class=\"support\">" + escapeHtml(practice.modifications) + "</p>"
      );
    }
  }
  if (!bits.length) return "";
  return (
    '<section class="section section-white" aria-labelledby="practice-template-title" data-practice-template="' +
    escapeHtml(template) +
    '"><div class="container reading-block">' +
    '<h2 id="practice-template-title">' +
    (template === "yoga" ? "Yoga practice notes" : "Ayurveda education notes") +
    "</h2>" +
    bits.join("") +
    "</div></section>"
  );
}

function renderPublishedLanding(origin, practice) {
  const duration = minutesLabel(practice.duration_seconds);
  const canonical = origin + "/guided-practices/" + encodeURIComponent(practice.slug) + "/";
  const description = practice.description || practice.title + " guided practice.";
  const metaBits = [];
  if (duration) metaBits.push(escapeHtml(duration));
  if (practice.category) metaBits.push(escapeHtml(practice.category));
  if (practice.difficulty) metaBits.push(escapeHtml(practice.difficulty));
  if (practice.language) metaBits.push(escapeHtml(practice.language));

  const main =
    '<header class="page-hero practice-page" data-practice-landing data-practice-slug="' +
    escapeHtml(practice.slug) +
    '"><div class="container">' +
    '<nav class="breadcrumb" aria-label="Breadcrumb"><ol>' +
    '<li><a href="/index.html">Home</a></li>' +
    '<li><a href="/guided-practices/">Practices</a></li>' +
    '<li aria-current="page">' +
    escapeHtml(practice.title) +
    "</li></ol></nav>" +
    (practice.category
      ? '<p class="eyebrow"><span class="eyebrow-rule" aria-hidden="true"></span>' +
        escapeHtml(practice.category) +
        "</p>"
      : "") +
    "<h1>" +
    escapeHtml(practice.title) +
    "</h1>" +
    '<p class="lede">' +
    escapeHtml(practice.description) +
    "</p>" +
    (metaBits.length ? '<p class="practice-meta">' + metaBits.join(" · ") + "</p>" : "") +
    '<div class="practice-actions">' +
    '<a class="btn btn-primary" data-practice-listen href="' +
    escapeHtml(registerHref(practice.slug)) +
    '">Sign up free to listen</a>' +
    '<a class="btn btn-secondary" href="' +
    escapeHtml(loginHref(practice.slug)) +
    '">Log in</a>' +
    "</div>" +
    '<p class="section-note">Listening is free with a free account. Save progress, history, buy, book or the dashboard require sign-in.</p>' +
    "</div></header>" +
    (practice.preparation
      ? '<section class="section section-white" aria-labelledby="practice-prep-title"><div class="container reading-block">' +
        '<h2 id="practice-prep-title">Preparation</h2><p class="support">' +
        escapeHtml(practice.preparation) +
        "</p></div></section>"
      : "") +
    renderTemplateSection(practice) +
    '<section class="section" aria-labelledby="practice-safety-title"><div class="container reading-block">' +
    '<h2 id="practice-safety-title">Safety and precautions</h2>' +
    '<p class="support">' +
    escapeHtml(
      practice.precautions ||
        "Stop if you feel unwell. This practice is educational wellness material, not medical care."
    ) +
    "</p>" +
    '<p class="support" data-practice-safety-note>' +
    escapeHtml(safetyNote.SAFETY_NOTE.en) +
    "</p>" +
    '<p class="support" lang="hi" data-practice-safety-note-hi>' +
    escapeHtml(safetyNote.SAFETY_NOTE.hi) +
    "</p>" +
    '<p class="section-note">These practices are not medical treatment, a diagnosis, or a replacement for licensed care. <a href="/contact">Contact</a></p>' +
    "</div></section>";

  return pageShell({
    title: practice.title + " | CureSoulLife",
    description: description,
    canonical: canonical,
    robots: "index,follow",
    extraHead: publishedHead(origin, practice),
    main: main,
    scripts:
      '<script src="/js/auth-return.js" defer></script>' +
      '<script src="/js/auth-api.js" defer></script>' +
      '<script src="/js/practice-landing.js" defer></script>' +
      '<script src="/js/main.js" defer></script>'
  });
}

function renderUnavailable() {
  const main =
    '<header class="page-hero practice-page"><div class="container">' +
    "<h1>Please try again in a moment</h1>" +
    '<p class="lede">This page could not be loaded just now. Please try again in a moment.</p>' +
    '<div class="cta-row"><a class="btn btn-secondary" href="/guided-practices/">All public practices</a></div>' +
    "</div></header>";
  return pageShell({
    title: "Please try again in a moment | CureSoulLife",
    description: "Please try again in a moment.",
    robots: "noindex",
    main: main,
    scripts: '<script src="/js/main.js" defer></script>'
  });
}

function renderComingSoon(opts) {
  const title = opts.title || "Guided practice";
  const minutes = opts.minutes ? opts.minutes + " minute guided practice. " : "";
  const main =
    '<header class="page-hero practice-page"><div class="container">' +
    '<nav class="breadcrumb" aria-label="Breadcrumb"><ol>' +
    '<li><a href="/index.html">Home</a></li>' +
    '<li><a href="/guided-practices/">Practices</a></li>' +
    '<li aria-current="page">' +
    escapeHtml(title) +
    "</li></ol></nav>" +
    (opts.category
      ? '<p class="eyebrow"><span class="eyebrow-rule" aria-hidden="true"></span>' +
        escapeHtml(opts.category) +
        "</p>"
      : "") +
    "<h1>" +
    escapeHtml(title) +
    "</h1>" +
    '<p class="lede">' +
    escapeHtml(minutes) +
    "This public page can be opened without a player. The recording is not published yet.</p>" +
    '<div class="practice-meta"><span class="badge badge-soon">Coming Soon</span></div>' +
    "</div></header>" +
    '<section class="section section-white" aria-labelledby="practice-soon-title"><div class="container reading-block">' +
    '<div class="practice-soon"><h2 id="practice-soon-title">Coming Soon</h2>' +
    '<p class="support">This practice is not yet recorded and published. No player is shown until the audio is verified.</p>' +
    "</div></div></section>" +
    '<section class="section" aria-labelledby="practice-about-title"><div class="container reading-block">' +
    '<h2 id="practice-about-title">About this practice</h2>' +
    '<p class="support">' +
    escapeHtml(title) +
    " is listed for orientation. Educational guidance only — not medical advice, diagnosis or a treatment plan.</p>" +
    '<div class="cta-row"><a class="btn btn-secondary" href="/guided-practices/">All public practices</a></div>' +
    "</div></section>";

  return pageShell({
    title: title + " | CureSoulLife",
    description: title + ": Coming Soon. No player until published.",
    robots: "noindex",
    main: main,
    scripts: '<script src="/js/main.js" defer></script>'
  });
}

function renderListPage(cards, origin) {
  const site = origin || "https://curesoullife.org";
  const cardHtml = (cards || [])
    .map(function (card) {
      const href = "/guided-practices/" + encodeURIComponent(card.slug) + "/";
      const mins = card.minutes ? card.minutes + " min" : "";
      if (card.published) {
        return (
          "<article><h3><a href=\"" +
          escapeHtml(href) +
          '">' +
          escapeHtml(card.title) +
          "</a></h3><p>" +
          escapeHtml(mins ? mins + " · Free with a free account" : "Free with a free account") +
          "</p></article>"
        );
      }
      return (
        '<article><p class="home-practice-status">Coming Soon</p><h3><a href="' +
        escapeHtml(href) +
        '">' +
        escapeHtml(card.title) +
        "</a></h3><p>" +
        escapeHtml(mins ? mins + " · Free with a free account" : "Free with a free account") +
        "</p></article>"
      );
    })
    .join("");

  const main =
    '<header class="page-hero" id="practices-hero"><div class="container"><div class="reading-block">' +
    '<p class="eyebrow"><span class="eyebrow-rule" aria-hidden="true"></span>CureSoulLife · Guided Practices</p>' +
    "<h1>Guided Practices</h1>" +
    '<p class="lede">CureSoulLife is preparing an audio-first library for rest, grounding and a quieter kind of attention. A recording is added only after its audio file has been checked.</p>' +
    '<p class="section-note">Access: listening is free with a free account. Save progress, history, buy, book or the dashboard require sign-in.</p>' +
    '<p class="section-note" lang="hi">सुनना निःशुल्क खाते के साथ निःशुल्क है। प्रगति सहेजने, इतिहास, खरीद, बुकिंग या डैशबोर्ड के लिए साइन-इन चाहिए।</p>' +
    "</div></div></header>" +
    '<section class="section section-sand" id="practice-planned" aria-labelledby="practice-planned-title"><div class="container">' +
    '<div class="section-head reading-block"><h2 id="practice-planned-title">Practices</h2>' +
    '<p class="support">Coming Soon is shown only when a practice is not published. Published practices open their landing page. No audio is played on this list.</p></div>' +
    '<div class="community-cards community-wide">' +
    cardHtml +
    "</div>" +
    '<p class="section-note">These practices keep the public address <code>/guided-practices/&lt;slug&gt;/</code>.</p>' +
    "</div></section>";

  return pageShell({
    title: "Guided Practices | CureSoulLife",
    description:
      "CureSoulLife guided practices. Listening is free with a free account. Unpublished recordings stay Coming Soon.",
    canonical: null,
    robots: "index,follow",
    extraHead:
      '<link rel="canonical" href="' + escapeHtml(site + "/guided-practices/") + '">' +
      '<meta property="og:type" content="website"><meta property="og:site_name" content="CureSoulLife">' +
      '<meta property="og:title" content="Guided Practices | CureSoulLife">',
    main: main,
    scripts: '<script src="/js/main.js" defer></script>'
  });
}

function renderSitemap(publishedSlugs) {
  const urls = STATIC_SITEMAP_PATHS.map(function (path) {
    return "  <url><loc>" + escapeHtml(CANONICAL_ORIGIN + path) + "</loc></url>";
  });
  (publishedSlugs || []).forEach(function (slug) {
    urls.push(
      "  <url><loc>" +
        escapeHtml(CANONICAL_ORIGIN + "/guided-practices/" + encodeURIComponent(slug) + "/") +
        "</loc></url>"
    );
  });
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.join("\n") +
    "\n</urlset>\n"
  );
}

module.exports = {
  siteOriginFromEnv,
  playerReturnPath,
  registerHref,
  loginHref,
  renderPublishedLanding,
  renderComingSoon,
  renderUnavailable,
  renderListPage,
  renderSitemap,
  CANONICAL_ORIGIN,
  STATIC_SITEMAP_PATHS
};
