/**
 * Part 7 Step 8 — public knowledge hub, learning overview, SEO and sitemap.
 * Reads the generated pages, vercel.json and the real sitemap output.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const { createMemoryAuthStore } = require("../api/_lib/auth-store-memory.js");
const { resetRuntimeForTests } = require("../api/_lib/runtime.js");
const memberRouter = require("../api/member/[...path].js");
const {
  STATIC_SITEMAP_PATHS,
  CANONICAL_ORIGIN,
  renderSitemap,
  renderListPage
} = require("../api/_lib/practice-landing-html.js");

const ORIGIN = "https://curesoullife.org";
const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const KNOWLEDGE = "knowledge/index.html";
const LEARNING = "knowledge/learning/index.html";
const PAGES = [KNOWLEDGE, LEARNING];

/** Every URL the sitemap listed before Step 8 (Part 6 output). */
const PRE_STEP8_SITEMAP_PATHS = [
  "/", "/curesoullife", "/human-transformation", "/human-operating-system", "/knowledge", "/research",
  "/experiences", "/experiences/stories", "/guided-practices", "/community", "/community/global-network",
  "/about", "/about/founder", "/human-transformation/life-decoding", "/experiences/retreats",
  "/personal-guidance", "/programs", "/programs/life-reset-7", "/programs/life-reset-one-day",
  "/programs/inner-balance-transformation", "/contact", "/blog",
  "/blog/how-to-understand-yourself-better", "/blog/how-to-build-an-unbreakable-mindset",
  "/blog/human-transformation-journey-of-self-discovery", "/blog/how-to-stop-overthinking-and-find-mental-peace",
  "/blog/how-to-let-go-of-the-past-and-move-forward", "/blog/how-to-build-a-healthy-daily-routine",
  "/blog/understanding-conscious-living", "/blog/how-silence-can-help-you-understand-yourself-better",
  "/blog/what-is-spiritual-wellness", "/blog/mind-body-connection-explained",
  "/blog/how-to-practice-gratitude-every-day", "/privacy-policy", "/terms-of-use", "/wellness-disclaimer",
  "/programs/life-reset-check-in", "/practices", "/practices/yoga-nidra", "/practices/deep-sleep-meditation",
  "/practices/sleep-body-scan", "/practices/nervous-system-reset", "/practices/grounding",
  "/practices/progressive-muscle-relaxation", "/practices/emotional-release", "/practices/overthinking-reset",
  "/practices/inner-silence-meditation", "/practices/mental-clarity", "/mentorship", "/academy",
  "/yoga-ayurveda", "/yoga", "/meditation", "/ayurveda", "/guidance/free-expert", "/guidance/yoga-expert",
  "/guidance/ayurveda-expert", "/academy/learning-pathways", "/academy/human-operating-system-education",
  "/membership/daily", "/help", "/refund-cancellation", "/login", "/register", "/my-account"
];

// --- Vercel simulation -------------------------------------------------------

/** Vercel source pattern to RegExp (:name, :name*, and raw regex groups). */
function sourceRegex(source) {
  const body = source.replace(/:([A-Za-z_]+)\*/g, ".*").replace(/:([A-Za-z_]+)/g, "[^/]+");
  return new RegExp("^" + body + "$");
}

function matching(rules, urlPath) {
  return (rules || []).filter((rule) => sourceRegex(rule.source).test(urlPath));
}

/** Filesystem file Vercel serves for a path (no cleanUrls / trailingSlash: served as is). */
function staticFile(urlPath) {
  const clean = urlPath.replace(/^\/+|\/+$/g, "");
  const rel = clean ? clean + "/index.html" : "index.html";
  return fs.existsSync(path.join(root, rel)) ? rel : null;
}

/** Vercel order: redirects, then the filesystem, then rewrites. */
function resolveVercel(urlPath) {
  const redirect = matching(vercel.redirects, urlPath)[0];
  if (redirect) return { kind: "redirect", to: redirect.destination };
  const file = staticFile(urlPath);
  if (file) return { kind: "file", file };
  const rewrite = matching(vercel.rewrites, urlPath)[0];
  if (rewrite) return { kind: "rewrite", to: rewrite.destination };
  return { kind: "missing" };
}

function noindexHeaderRules(urlPath) {
  return matching(vercel.headers, urlPath).filter((rule) =>
    (rule.headers || []).some((h) => /x-robots-tag/i.test(h.key) && /noindex/i.test(h.value))
  );
}

function listVercelFunctions(dir, acc) {
  const out = acc || [];
  for (const name of fs.readdirSync(dir)) {
    if (name === "_lib" || name === "_routes") continue;
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) listVercelFunctions(full, out);
    else if (name.endsWith(".js")) out.push(path.relative(root, full).replace(/\\/g, "/"));
  }
  return out;
}

// --- Sitemap as served -------------------------------------------------------

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(body) {
      this.body = body == null ? "" : String(body);
    }
  };
}

async function servedSitemap() {
  const store = createMemoryAuthStore();
  const practice = await store.createPractice({
    slug: "zz-published-rest",
    title: "zz Published Rest",
    summary: "A short rest practice.",
    duration_seconds: 600,
    category: "Rest & Sleep",
    language: "en",
    difficulty: "beginner",
    access_level: "open",
    preparation: "Sit comfortably.",
    precautions: "Stop if you feel unwell.",
    publication_status: "draft",
    is_published: false
  });
  await store.upsertPracticeMedia({
    practice_id: practice.id,
    streaming_file_key: "practices/zz/v1/stream.mp3",
    master_file_key: "masters/zz/v1/master.wav",
    rights_confirmed: true,
    approved_by: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
  });
  await store.updatePractice(practice.id, { publication_status: "published", is_published: true });
  // A preview deployment's own host must never leak into the sitemap.
  resetRuntimeForTests({
    store,
    env: {
      otpPepper: "seo-pepper",
      sessionSecret: "seo-session",
      csrfSecret: "seo-csrf",
      sessionDays: 30,
      staffSessionHours: 8,
      cookieSecure: false,
      deliveryMode: "stub_ok",
      isProduction: false,
      authRedirectBase: "https://csl-git-preview-zz.vercel.app",
      siteUrl: "https://csl-git-preview-zz.vercel.app"
    }
  });
  const res = mockRes();
  await memberRouter(
    {
      method: "GET",
      url: "/sitemap.xml",
      query: { path: "guided-practice", view: "sitemap" },
      headers: {}
    },
    res
  );
  assert.equal(res.statusCode, 200);
  assert.match(res.headers["content-type"], /xml/);
  return [...res.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
}

// --- HTML helpers -------------------------------------------------------------

function mainOf(html) {
  const start = html.indexOf("<main");
  const end = html.indexOf("</main>");
  assert.ok(start !== -1 && end > start, "page has a <main>");
  return html.slice(start, end);
}

function canonicalOf(html) {
  const m = html.match(/<link rel="canonical" href="([^"]+)">/);
  return m ? m[1] : null;
}

function metaContent(html, attr, name) {
  const m = html.match(new RegExp("<meta " + attr + '="' + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '" content="([^"]*)"'));
  return m ? m[1] : null;
}

function textOf(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

function idsIn(html) {
  return new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
}

describe("sitemap (Part 7 Step 8)", () => {
  test("every sitemap URL is a real, indexable, non-redirecting public page on the canonical host", async () => {
    const locs = await servedSitemap();
    assert.equal(new Set(locs).size, locs.length, "no duplicate URLs");
    assert.equal(CANONICAL_ORIGIN, ORIGIN);
    assert.ok(locs.includes(ORIGIN + "/knowledge"));
    assert.ok(locs.includes(ORIGIN + "/knowledge/learning"));
    assert.ok(locs.includes(ORIGIN + "/guided-practices/zz-published-rest/"), "published practice listed");

    for (const loc of locs) {
      assert.ok(loc.startsWith(ORIGIN + "/"), loc + " uses the canonical host");
      const urlPath = loc.slice(ORIGIN.length);
      assert.equal(/^\/app(\/|$)/.test(urlPath), false, loc + " is a member /app/ URL");
      assert.deepEqual(matching(vercel.redirects, urlPath), [], loc + " matches a redirect");
      assert.deepEqual(noindexHeaderRules(urlPath), [], loc + " gets an X-Robots-Tag noindex header");

      const served = resolveVercel(urlPath);
      if (served.kind === "file") {
        const html = read(served.file);
        assert.doesNotMatch(html, /<meta name="robots" content="[^"]*noindex/i, loc + " is noindex");
        assert.equal(canonicalOf(html), loc, loc + " is not the page's own canonical URL");
      } else {
        assert.equal(served.kind, "rewrite", loc + " has no generated file and no known route");
        assert.match(served.to, /^\/api\/member\/guided-practice\?/, loc + " rewrites to an unknown route");
        if (urlPath === "/guided-practices/") {
          assert.match(renderListPage([], ORIGIN), new RegExp('rel="canonical" href="' + ORIGIN + '/guided-practices/"'));
          assert.match(renderListPage([], ORIGIN), /name="robots" content="index,follow"/);
        } else {
          assert.match(urlPath, /^\/guided-practices\/[a-z0-9-]+\/$/, loc);
        }
      }
    }
  });

  test("the static list and the renderer agree; published slugs keep the trailing-slash canonical", () => {
    const xml = renderSitemap(["a-b"]);
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    assert.deepEqual(locs, STATIC_SITEMAP_PATHS.map((p) => ORIGIN + p).concat([ORIGIN + "/guided-practices/a-b/"]));
    assert.equal(STATIC_SITEMAP_PATHS.some((p) => p.startsWith("/app")), false);
  });

  test("the ten /practices/<slug> addresses still redirect, and are not listed; /practices itself is a 200 page", () => {
    const slugs = PRE_STEP8_SITEMAP_PATHS.filter((p) => /^\/practices\/[a-z-]+$/.test(p));
    assert.equal(slugs.length, 10);
    for (const p of slugs) {
      const served = resolveVercel(p);
      assert.equal(served.kind, "redirect", p);
      assert.equal(resolveVercel(p + "/").kind, "redirect", p + "/");
      assert.equal(STATIC_SITEMAP_PATHS.includes(p), false, p);
    }
    assert.equal(resolveVercel("/practices").kind, "file");
    assert.ok(STATIC_SITEMAP_PATHS.includes("/practices"));
  });

  test("robots.txt still blocks member areas and names the canonical sitemap", () => {
    const robots = read("robots.txt");
    assert.equal(robots, "User-agent: *\nAllow: /\nDisallow: /app/\nDisallow: /styleguide/\n\nSitemap: https://curesoullife.org/sitemap.xml\n");
    assert.ok(read("scripts/render-site.mjs").includes("Disallow: /app/\nDisallow: /styleguide/\n\nSitemap: https://curesoullife.org/sitemap.xml"));
    assert.equal(fs.existsSync(path.join(root, "sitemap.xml")), false, "sitemap stays generated");
  });
});

describe("public URLs and routing (Part 7 Step 8)", () => {
  test("every URL listed before Step 8 still resolves (file, redirect to a live route, or rewrite)", () => {
    for (const p of PRE_STEP8_SITEMAP_PATHS) {
      const served = resolveVercel(p);
      assert.notEqual(served.kind, "missing", p + " no longer exists");
      if (served.kind === "redirect") {
        const target = served.to.replace(":slug", p.split("/").pop());
        assert.notEqual(resolveVercel(target).kind, "missing", p + " redirects to a missing page");
      }
    }
  });

  test("/knowledge/learning is a static folder: no rewrite or redirect, served as is with or without a slash", () => {
    assert.equal("cleanUrls" in vercel, false);
    assert.equal("trailingSlash" in vercel, false);
    assert.equal("buildCommand" in vercel, false);
    for (const p of ["/knowledge/learning", "/knowledge/learning/", "/knowledge/learning/index.html"]) {
      assert.deepEqual(matching(vercel.redirects, p), [], p);
      assert.deepEqual(matching(vercel.rewrites, p), [], p);
      assert.deepEqual(noindexHeaderRules(p), [], p);
    }
    assert.deepEqual(resolveVercel("/knowledge/learning"), { kind: "file", file: LEARNING });
    assert.deepEqual(resolveVercel("/knowledge/learning/"), { kind: "file", file: LEARNING });
    assert.deepEqual(resolveVercel("/knowledge"), { kind: "file", file: KNOWLEDGE });
    assert.equal(canonicalOf(read(LEARNING)), ORIGIN + "/knowledge/learning");
    // The security headers rule still covers the new page.
    assert.ok(matching(vercel.headers, "/knowledge/learning").some((r) => r.source === "/(.*)"));
  });

  test("function count stays 9", () => {
    const functions = listVercelFunctions(path.join(root, "api"));
    assert.equal(functions.length, 9, functions.join(", "));
  });

  test("/knowledge/learning is reachable in two clicks from the home page", () => {
    const home = read("index.html");
    assert.ok(home.includes('href="knowledge/index.html"'), "home links to /knowledge");
    const knowledge = read(KNOWLEDGE);
    assert.ok(knowledge.includes('href="../knowledge/learning/index.html"'), "/knowledge links to /knowledge/learning");
  });
});

describe("knowledge pages (Part 7 Step 8)", () => {
  test("every internal link points to a generated file or a known route, and every #anchor exists", () => {
    for (const page of PAGES) {
      const html = read(page);
      const dir = path.dirname(path.join(root, page));
      const refs = [...html.matchAll(/(?:href|src|srcset)="([^"]+)"/g)].map((m) => m[1].split(/\s+/)[0]);
      assert.ok(refs.length > 20, page + " has links");
      for (const ref of refs) {
        if (/^(https?:|mailto:|tel:)/.test(ref)) continue;
        assert.notEqual(ref, "#", page + " has a placeholder link");
        if (ref.startsWith("#")) {
          assert.ok(idsIn(html).has(ref.slice(1)), page + " links to missing anchor " + ref);
          continue;
        }
        if (ref.startsWith("?")) continue;
        const [pathPart, hash] = ref.split("#");
        const clean = decodeURIComponent(pathPart.split("?")[0]);
        const target = clean.startsWith("/") ? path.join(root, clean) : path.normalize(path.join(dir, clean));
        assert.ok(target.startsWith(root), page + " escapes the site via " + ref);
        const rel = path.relative(root, target).split(path.sep).join("/");
        const knownRoute = /^guided-practices(\/|$)/.test(rel);
        assert.ok(fs.existsSync(target) || knownRoute, page + " -> " + ref + " does not exist");
        if (hash && fs.existsSync(target) && target.endsWith(".html")) {
          assert.ok(idsIn(fs.readFileSync(target, "utf8")).has(hash), page + " -> " + ref + " anchor missing");
        }
      }
    }
  });

  test("SEO: unique title and description, one h1, logical headings, canonical, Open Graph and Twitter tags", () => {
    const titles = new Map();
    const descriptions = new Map();
    (function walk(dir) {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (ent.name.startsWith(".") || ent.name.startsWith("_") || ["node_modules", "app", "assets", "scripts", "tests", "styleguide"].includes(ent.name)) continue;
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(full);
        else if (ent.name === "index.html") {
          const html = fs.readFileSync(full, "utf8");
          const rel = path.relative(root, full).split(path.sep).join("/");
          const t = (html.match(/<title>([^<]*)<\/title>/) || [])[1];
          const d = metaContent(html, "name", "description");
          if (t) titles.set(rel, t);
          if (d) descriptions.set(rel, d);
        }
      }
    })(root);
    const expected = { [KNOWLEDGE]: ORIGIN + "/knowledge", [LEARNING]: ORIGIN + "/knowledge/learning" };
    for (const page of PAGES) {
      const html = read(page);
      const title = titles.get(page);
      const description = descriptions.get(page);
      assert.ok(title && description, page);
      for (const [other, t] of titles) if (other !== page) assert.notEqual(t, title, page + " shares its title with " + other);
      for (const [other, d] of descriptions) if (other !== page) assert.notEqual(d, description, page + " shares its description with " + other);
      assert.ok(description.length >= 70 && description.length <= 200, page + " description length " + description.length);
      assert.equal((html.match(/<h1\b/g) || []).length, 1, page + " has one h1");
      assert.equal(canonicalOf(html), expected[page]);
      assert.equal(metaContent(html, "property", "og:url"), expected[page]);
      assert.equal(metaContent(html, "property", "og:title"), title);
      assert.equal(metaContent(html, "property", "og:description"), description);
      assert.equal(metaContent(html, "property", "og:type"), "website");
      assert.equal(metaContent(html, "name", "twitter:card"), "summary");
      assert.equal(metaContent(html, "name", "twitter:title"), title);
      assert.equal(metaContent(html, "name", "twitter:description"), description);
      assert.doesNotMatch(html, /<meta name="robots" content="[^"]*noindex/i);
      // Headings never skip a level inside <main>.
      const levels = [...mainOf(html).matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
      assert.equal(levels[0], 1, page + " starts with its h1");
      for (let i = 1; i < levels.length; i += 1) {
        assert.ok(levels[i] <= levels[i - 1] + 1, page + " jumps from h" + levels[i - 1] + " to h" + levels[i]);
      }
    }
  });

  test("structured data follows the existing WebPage pattern with a breadcrumb; no medical, review or rating schema", () => {
    const crumbs = {
      [KNOWLEDGE]: [["Home", ORIGIN + "/"], ["Knowledge", ORIGIN + "/knowledge"]],
      [LEARNING]: [["Home", ORIGIN + "/"], ["Knowledge", ORIGIN + "/knowledge"], ["Learning Library", ORIGIN + "/knowledge/learning"]]
    };
    for (const page of PAGES) {
      const html = read(page);
      const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
      assert.equal(blocks.length, 1, page);
      assert.doesNotMatch(blocks[0], /[<>&]/, "JSON-LD is escaped for HTML");
      const data = JSON.parse(blocks[0]);
      assert.equal(data["@context"], "https://schema.org");
      assert.equal(data["@type"], "WebPage");
      assert.equal(data.url, canonicalOf(html));
      assert.equal(data.name, (html.match(/<title>([^<]*)<\/title>/) || [])[1]);
      assert.equal(data.publisher["@type"], "Organization");
      assert.equal(data.breadcrumb["@type"], "BreadcrumbList");
      assert.deepEqual(
        data.breadcrumb.itemListElement.map((i) => [i.position, i.name, i.item]),
        crumbs[page].map(([n, u], idx) => [idx + 1, n, u])
      );
      // The visible breadcrumb matches the structured one.
      const visible = [...(html.match(/<nav class="breadcrumb"[\s\S]*?<\/nav>/) || [""])[0].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => textOf(m[1]).trim());
      assert.deepEqual(visible, crumbs[page].map(([n]) => n));
      const types = JSON.stringify(data).match(/"@type":"[^"]+"/g);
      for (const t of types) {
        assert.match(t, /"@type":"(WebPage|WebSite|Organization|BreadcrumbList|ListItem)"/, page + " uses " + t);
      }
      assert.doesNotMatch(blocks[0], /Medical|Review|Rating|Drug|Condition|Therapy|Health/i);
    }
  });

  test("no module titles, slugs, summaries, lesson text or database counts on either page", () => {
    const seed = read("scripts/seed-test-users.mjs");
    const slugs = [...seed.matchAll(/slug: "((?:zz-|test-learn-)[a-z0-9-]+)"/g)].map((m) => m[1]);
    const learnTitles = [...seed.matchAll(/slug: "test-learn-[^"]+", title: "([^"]+)"/g)].map((m) => m[1]);
    const sequences = [...seed.matchAll(/slug: "zz-lib-[^"]+", sequence: (\d+)/g)].map((m) => m[1]);
    assert.ok(slugs.length >= 5 && learnTitles.length >= 2 && sequences.length === 5, "seed data was read");
    const moduleTitles = sequences.flatMap((n) => ["zz Test Module " + n, "zz परीक्षण मॉड्यूल " + n]);
    for (const page of PAGES) {
      const html = read(page);
      for (const s of slugs) assert.equal(html.includes(s), false, page + " shows module slug " + s);
      for (const t of learnTitles.concat(moduleTitles)) assert.equal(html.includes(t), false, page + " shows title " + t);
      assert.doesNotMatch(html, /\bzz[- ]|\(TEST\)|CSL-KM-|\/app\/learn\/module|learn\/module\//, page);
      assert.doesNotMatch(textOf(mainOf(html)), /\b\d+\s+(modules?|lessons?|members?|articles?|topics?)\b/i, page + " shows a count");
    }
    assert.equal(read(LEARNING).includes("data-learn-"), false, "no member library widgets on the public page");
  });

  test("no cure, treat, diagnose or heal claims and nothing presented as proven", () => {
    // Existing, approved /knowledge copy that uses "treated" in a non-claim sense.
    const allowed = ["knowledge is not treated as an isolated collection of information"];
    const claim = /\b(cure|cures|cured|curing|treat|treats|treated|treating|treatment|treatments|diagnos\w*|heal|heals|healed|healing|healer)\b/i;
    for (const page of PAGES) {
      let text = textOf(mainOf(read(page)));
      for (const phrase of allowed) text = text.split(phrase).join(" ");
      const hit = text.match(claim);
      assert.equal(hit, null, page + " uses a claim word: " + (hit && text.slice(Math.max(0, hit.index - 60), hit.index + 40)));
      // Existing copy negates these ("not a ... guaranteed process"); only positive claim forms are refused.
      assert.doesNotMatch(text, /\b(scientifically|clinically) proven\b|\bproven to\b|\bguaranteed (results?|outcomes?|to)\b|\bmiracle/i, page);
      assert.doesNotMatch((read(page).match(/<title>([^<]*)<\/title>/) || [])[1], claim, page + " title");
      assert.doesNotMatch(metaContent(read(page), "name", "description"), claim, page + " description");
    }
  });

  test("the registered-trademark symbol never appears; Human Operating System always carries ™", () => {
    const sources = PAGES.map(read).concat([read("scripts/render-site.mjs"), read("api/_lib/practice-landing-html.js")]);
    for (const src of sources) {
      assert.doesNotMatch(src, /®|&reg;|&#174;|&#x0*ae;/i);
    }
    for (const page of PAGES) {
      const html = read(page);
      const mentions = [...html.matchAll(/Human Operating System(.)/g)];
      assert.ok(mentions.length >= 1, page + " mentions the Human Operating System™");
      for (const m of mentions) assert.equal(m[1], "™", page + " has Human Operating System without ™");
    }
  });

  test("the five domains use the migration's slugs, English and Hindi titles, and stay separate from the nine dimensions", () => {
    const sql = read("supabase/migrations/20261219100000_part07_knowledge_domains.sql");
    const domains = [...sql.matchAll(/\(\s*'([a-z-]+)',\s*'([^']+)',\s*'([^']+)',/g)].map((m) => ({ slug: m[1], en: m[2], hi: m[3] }));
    assert.equal(domains.length, 5);
    const knowledge = read(KNOWLEDGE);
    const learning = read(LEARNING);
    for (const d of domains) {
      for (const html of [knowledge, learning]) {
        assert.ok(html.includes('data-domain="' + d.slug + '"'), d.slug);
        assert.ok(html.includes("<h3>" + d.en + "</h3>"), d.en);
        assert.ok(html.includes('<p lang="hi">' + d.hi + "</p>"), d.hi);
      }
    }
    const dims = knowledge.match(/<section[^>]*id="knowledge-dimensions"[\s\S]*?<\/section>/)[0];
    const names = [...dims.matchAll(/<li><h3>([^<]+)<\/h3>/g)].map((m) => m[1]);
    assert.deepEqual(names, ["Body", "Mind", "Emotion", "Energy", "Relationships", "Purpose", "Work &amp; Wealth", "Consciousness", "Legacy"]);
    for (const d of domains) assert.equal(dims.includes(d.en), false, "a domain is mixed into the dimensions");
    const domainSection = knowledge.match(/<section[^>]*id="knowledge-domains"[\s\S]*?<\/section>/)[0];
    for (const n of ["Body", "Mind", "Emotion", "Consciousness", "Legacy"]) {
      assert.equal(new RegExp("<h3>" + n + "</h3>").test(domainSection), false, "a dimension is mixed into the domains");
    }
  });

  test("/knowledge keeps every existing section and adds the new structure, links and join call to action", () => {
    const html = read(KNOWLEDGE);
    const ids = idsIn(html);
    for (const id of [
      "knowledge-hero", "knowledge-context", "knowledge-domains", "knowledge-formats", "knowledge-levels",
      "knowledge-featured", "knowledge-public-articles", "knowledge-topics", "knowledge-frameworks",
      "knowledge-library", "knowledge-continue", "knowledge-closing",
      "knowledge-about", "knowledge-dimensions", "knowledge-types", "knowledge-review", "knowledge-learning-library"
    ]) {
      assert.ok(ids.has(id), "missing section " + id);
    }
    for (const line of [
      "Understand more. Explore deeper. Live with greater awareness.",
      "Knowledge becomes more useful when it connects to life.",
      "separate from the nine dimensions",
      "Search the Knowledge Hub",
      "Public knowledge articles",
      "Let curiosity lead to deeper understanding.",
      "Perspectives and traditions are offered for reflection, not as scientific proof.",
      "This is general learning, not medical, psychological or financial advice."
    ]) {
      assert.ok(html.includes(line), "missing copy: " + line);
    }
    assert.equal(html.includes("Join Free is Coming Soon"), false, "joining is live; the old Coming Soon note is gone");
    const types = html.match(/<section[^>]*id="knowledge-types"[\s\S]*?<\/section>/)[0];
    assert.deepEqual([...types.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1]), [
      "Established science", "Emerging research", "Ancient wisdom", "Philosophical interpretation",
      "Founder perspective", "Expert experience", "Practical exercise"
    ]);
    const review = html.match(/<section[^>]*id="knowledge-review"[\s\S]*?<\/section>/)[0];
    for (const word of ["Author", "Reviewer", "Last-reviewed date", "Expert review where needed"]) assert.ok(review.includes(word), word);
    assert.ok(html.includes('href="../blog/index.html"'));
    assert.ok(html.includes('href="../knowledge/learning/index.html"'));
    assert.ok(html.includes('href="../register/index.html?return=%2Fapp%2Flearn%2F"'), "join free call to action");
    const blogLinks = new Set([...html.matchAll(/href="\.\.\/blog\/([a-z0-9-]+)\/index\.html"/g)].map((m) => m[1]));
    assert.equal(blogLinks.size, 6, "the six public article links are kept");
  });

  test("/knowledge/learning explains the library with join and sign-in buttons and the general learning line", () => {
    const html = read(LEARNING);
    const main = mainOf(html);
    for (const line of [
      "The Learning Library for free members.",
      "Your reflection answers stay on your screen and are never stored.",
      "This is general learning, not medical, psychological or financial advice.",
      "Perspectives and traditions are offered for reflection, not as scientific proof.",
      "Key insights",
      "A daily action",
      "Save and track",
      "Some include a video; others are written for reading."
    ]) {
      assert.ok(main.includes(line), "missing copy: " + line);
    }
    assert.ok(main.includes('href="../../register/index.html?return=%2Fapp%2Flearn%2F"'), "Join free");
    assert.ok(main.includes('href="../../login/index.html?return=%2Fapp%2Flearn%2F"'), "Sign in");
    assert.ok(html.includes('aria-label="Primary"') && html.includes("© CureSoulLife.org · सृजन, साधना और मोक्ष"), "shared header and footer");
    assert.ok(html.includes('<link rel="stylesheet" href="../../css/styles.css">'), "shared design system");
    assert.match(html, /googletagmanager\.com\/gtm\.js\?id=GTM-WL45HBQ3/, "same GA4 tag as other public pages");
    assert.match(html, /ad_storage: 'denied'[\s\S]*ad_user_data: 'denied'[\s\S]*ad_personalization: 'denied'/, "ad consent stays denied");
    assert.equal(/data-ga-event=/.test(main), false, "no new tracking events on the page");
  });

  test("new DRAFT COPY is marked in the generator and listed for Sarvesh's review", () => {
    const src = read("scripts/render-site.mjs");
    assert.ok((src.match(/DRAFT COPY \(Part 7 Step 8/g) || []).length >= 5);
    const review = read("app/i18n/HI-REVIEW.md");
    assert.ok(review.includes("Part 7 Step 8"));
    for (const line of [
      "Perspectives and traditions are offered for reflection, not as scientific proof.",
      "This is general learning, not medical, psychological or financial advice.",
      "Your reflection answers stay on your screen and are never stored."
    ]) {
      assert.ok(review.includes(line), "HI-REVIEW.md lists: " + line);
    }
  });

  test("labels are described as optional, because a module can be published without one (Part 7 Step 9)", () => {
    for (const page of PAGES) {
      const text = textOf(mainOf(read(page)));
      assert.doesNotMatch(text, /\b(every|each)( learning)? module carries\b/i, page + " says every module carries labels");
      assert.doesNotMatch(text, /\bevery module (is|has been) labelled\b/i, page);
    }
    const knowledge = textOf(mainOf(read(KNOWLEDGE)));
    assert.ok(knowledge.includes("Modules can carry labels that say what kind of knowledge they share."));
    assert.ok(knowledge.includes("A learning module can carry one or more of these labels. Where a label applies,"));
    assert.ok(textOf(mainOf(read(LEARNING))).includes("Modules can carry knowledge-type labels"));
    const src = read("scripts/render-site.mjs");
    assert.match(src, /DRAFT COPY \(Part 7 Step 9[^\n]*\n[^\n]*\nconst LABELS_CARD_LINE/, "the new wording is marked DRAFT COPY");
    const review = read("app/i18n/HI-REVIEW.md");
    for (const name of ["LABELS_CARD_LINE", "LABELS_INTRO_LINE", "LEARNING_TRUST_LINE"]) {
      const value = src.match(new RegExp("const " + name + ' = "([^"]+)"'))[1];
      assert.ok(review.includes(value), "HI-REVIEW.md lists " + name);
    }
  });

  test("the free Learning Library and the paid Academy are told apart, with no dates, prices or certificates (Part 7 loose ends)", () => {
    const src = read("scripts/render-site.mjs");
    assert.match(src, /DRAFT COPY \(Part 7 loose ends[^\n]*\n[^\n]*\nconst LIBRARY_VS_ACADEMY_LINE/, "marked DRAFT COPY");
    const review = read("app/i18n/HI-REVIEW.md");
    for (const [name, page] of [["LIBRARY_VS_ACADEMY_LINE", LEARNING], ["ACADEMY_VS_LIBRARY_LINE", "academy/index.html"]]) {
      const value = src.match(new RegExp("const " + name + ' = "([^"]+)"'))[1];
      assert.ok(review.includes(value), "HI-REVIEW.md lists " + name);
      assert.ok(textOf(mainOf(read(page))).includes(value), page + " shows " + name);
      assert.match(value, /free for members/);
      assert.match(value, /stays free/);
      assert.match(value, /separate/);
      assert.match(value, /paid offering/);
      assert.doesNotMatch(value, /₹|\$|£|€|\bINR\b|\bprice|\bfee|certif|\b20\d\d\b|\bsoon\b|\bwill\b|launch/i, name + " promises nothing");
    }
    assert.match(read("academy/index.html"), /It is not part of the Learning Library, which is free for members and stays free\. <a href="\.\.\/knowledge\/learning\/index\.html">About the Learning Library<\/a>/);
  });
});
