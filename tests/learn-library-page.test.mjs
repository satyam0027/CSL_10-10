/**
 * Part 7 Step 4 — /app/learn/ library page and the /app/learn/module/ placeholder,
 * run in a vm against a fake DOM built from the real HTML files.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildDocument, makeEvent, tick } from "./helpers/fake-dom.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIBRARY_HTML = fs.readFileSync(path.join(root, "app/learn/index.html"), "utf8");
const MODULE_HTML = fs.readFileSync(path.join(root, "app/learn/module/index.html"), "utf8");
const LIBRARY_SRC = fs.readFileSync(path.join(root, "js/learn-library.js"), "utf8");
const MODULE_SRC = fs.readFileSync(path.join(root, "js/learn-module.js"), "utf8");
const library = require("../js/learn-library.js");
const learnModule = require("../js/learn-module.js");

const HOSTILE = "<img src=x onerror=alert(1)>";

const DOMAINS = [
  { slug: "living-well", title_en: "Living Well", title_hi: "अच्छा जीवन", sort_order: 2 },
  { slug: "understanding-the-human-being", title_en: "Understanding the Human Being", title_hi: "मानव को समझना", sort_order: 1 },
  { slug: "meaning-and-inner-development", title_en: "Meaning and Inner Development", title_hi: null, sort_order: 3 },
  { slug: "relationships-and-society", title_en: "Relationships and Society", title_hi: null, sort_order: 4 },
  { slug: "future-and-contribution", title_en: "Future and Contribution", title_hi: null, sort_order: 5 }
];

function card(extra) {
  return Object.assign(
    {
      slug: "zz-lib-a",
      module_code: "CSL-KM-902",
      title: "zz Breathing Basics",
      summary: "zz a short synthetic summary",
      language: "en",
      estimated_minutes: 8,
      knowledge_domain: { slug: "understanding-the-human-being", title_en: "Understanding the Human Being", title_hi: "मानव को समझना" },
      hos_dimensions: ["body"],
      main_media_kind: "youtube",
      knowledge_types: ["practical_exercise"],
      saved: false,
      progress: "not_started",
      last_viewed_at: null
    },
    extra || {}
  );
}

const MODULES = [
  card(),
  card({
    slug: "zz-lib-b",
    module_code: "CSL-KM-903",
    title: "zz हिंदी मॉड्यूल",
    summary: "zz परीक्षण सारांश",
    language: "hi",
    estimated_minutes: 15,
    knowledge_domain: { slug: "living-well", title_en: "Living Well", title_hi: "अच्छा जीवन" },
    main_media_kind: "none",
    saved: true,
    progress: "in_progress",
    last_viewed_at: "2026-12-11T09:00:00.000Z"
  }),
  card({
    slug: "zz-lib-c",
    module_code: "CSL-KM-904",
    title: HOSTILE,
    summary: "zz evening reflection",
    estimated_minutes: 25,
    knowledge_domain: { slug: "living-well", title_en: "Living Well", title_hi: "अच्छा जीवन" },
    main_media_kind: "hosted",
    progress: "completed"
  })
];

function ok(data) {
  return { ok: true, status: 200, data: Object.assign({ ok: true }, data) };
}

function payload(modules) {
  const list = modules || MODULES;
  return ok({
    view: "library",
    modules: list,
    domains: DOMAINS,
    counts: { available: list.length, completed: list.filter((m) => m.progress === "completed").length }
  });
}

async function mountLibrary(opts) {
  const o = opts || {};
  const doc = buildDocument(LIBRARY_HTML);
  const replaced = [];
  const requests = [];
  const activityCalls = [];
  const fetches = [];
  let libraryResponses = o.responses ? o.responses.slice() : null;
  const api = {
    getMemberLearningLibrary: async () => {
      requests.push("library");
      if (libraryResponses && libraryResponses.length) return libraryResponses.shift();
      return o.library ? o.library() : payload();
    }
  };
  if (o.pathways) {
    api.getMemberLearningPathways = async () => {
      requests.push("pathways");
      return o.pathways();
    };
  }
  const activity = {
    saveItem: async (p) => {
      activityCalls.push(["save", p]);
      return o.save ? o.save(p) : { ok: true, status: 200, data: { ok: true } };
    },
    unsaveItem: async (p) => {
      activityCalls.push(["unsave", p]);
      return o.save ? o.save(p) : { ok: true, status: 200, data: { ok: true } };
    }
  };
  const win = {
    CSLAuthApi: api,
    CSLMemberActivity: activity,
    location: {
      search: "",
      replace(url) {
        replaced.push(url);
      }
    }
  };
  const context = {
    document: doc,
    window: win,
    console,
    Promise,
    URLSearchParams,
    fetch: (...args) => {
      fetches.push(args);
      throw new Error("no direct fetch expected");
    }
  };
  vm.runInNewContext(LIBRARY_SRC, context, { filename: "learn-library.js" });
  await tick();
  const q = (sel) => doc.querySelector(sel);
  const qa = (sel) => doc.querySelectorAll(sel);
  return {
    doc,
    q,
    qa,
    replaced,
    requests,
    activityCalls,
    fetches,
    cards: () => qa("[data-learn-card]"),
    slugs: () => qa("[data-learn-card]").map((c) => c.getAttribute("data-learn-card")),
    visible: (sel) => !q(sel).hidden
  };
}

/** Objects made inside the vm have another realm's prototypes. */
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function setValue(page, id, value, type) {
  const el = page.doc.getElementById(id);
  el.value = value;
  el.dispatchEvent(makeEvent(type || "change"));
}

describe("learning library client (pure functions)", () => {
  test("filters by tab, domain, language, time and search in memory", () => {
    library.setLibrary(payload().data);
    const rows = library.getLoaded();
    const slugs = (f) => library.filterModules(rows, f).map((m) => m.slug);
    assert.deepEqual(slugs({ tab: "in_progress" }), ["zz-lib-b"]);
    assert.deepEqual(slugs({ tab: "saved" }), ["zz-lib-b"]);
    assert.deepEqual(slugs({ tab: "completed" }), ["zz-lib-c"]);
    assert.deepEqual(slugs({ domain: "living-well" }), ["zz-lib-b", "zz-lib-c"]);
    assert.deepEqual(slugs({ language: "hi" }), ["zz-lib-b"]);
    assert.deepEqual(slugs({ time: "under10" }), ["zz-lib-a"]);
    assert.deepEqual(slugs({ time: "10to20" }), ["zz-lib-b"]);
    assert.deepEqual(slugs({ time: "over20" }), ["zz-lib-c"]);
    assert.deepEqual(slugs({ search: "EVENING" }), ["zz-lib-c"]);
    assert.deepEqual(slugs({ search: "मानव" }), ["zz-lib-a"]);
    assert.deepEqual(slugs({ search: "km-903" }), ["zz-lib-b"]);
  });

  test("time boundaries: 10 and 20 minutes are in the 10–20 group; no minutes never matches a time filter", () => {
    assert.equal(library.timeMatches(9, "under10"), true);
    assert.equal(library.timeMatches(10, "under10"), false);
    assert.equal(library.timeMatches(10, "10to20"), true);
    assert.equal(library.timeMatches(20, "10to20"), true);
    assert.equal(library.timeMatches(21, "over20"), true);
    assert.equal(library.timeMatches(null, "under10"), false);
    assert.equal(library.timeMatches(null, ""), true);
  });

  test("view states and count line", () => {
    const rows = library.setLibrary(payload().data);
    assert.equal(library.viewState([], {}), "empty");
    assert.equal(library.viewState(rows, { tab: "all" }), "list");
    assert.equal(library.viewState(rows.filter((m) => !m.saved), { tab: "saved" }), "tab-empty");
    assert.equal(library.viewState(rows, { search: "nothing-like-this" }), "filtered");
    assert.equal(library.countLine("{x} of {n} available completed", 1, 3), "1 of 3 available completed");
    assert.doesNotMatch(library.countLine(undefined, 0, 5), /60/);
  });

  test("card links go to the module placeholder with the slug encoded", () => {
    assert.equal(library.moduleHref("zz-lib-a"), "/app/learn/module/?m=zz-lib-a");
    assert.equal(library.moduleHref("a b&c"), "/app/learn/module/?m=" + encodeURIComponent("a b&c"));
  });
});

describe("learning library page", () => {
  test("renders count, domain chips from the server, cards and badges as plain text", async () => {
    const page = await mountLibrary();
    assert.equal(page.requests.length, 1);
    assert.equal(page.q("[data-learn-count]").hidden, false);
    assert.equal(page.q("[data-learn-count]").textContent, "1 of 3 available completed");

    const chips = page.qa("[data-learn-domain]");
    assert.deepEqual(
      chips.map((c) => c.textContent),
      ["All", "Understanding the Human Being", "Living Well", "Meaning and Inner Development", "Relationships and Society", "Future and Contribution"]
    );
    assert.equal(chips[0].getAttribute("aria-pressed"), "true");

    assert.deepEqual(page.slugs(), ["zz-lib-a", "zz-lib-b", "zz-lib-c"]);
    const first = page.cards()[0];
    assert.equal(first.querySelector("a").href, "/app/learn/module/?m=zz-lib-a");
    assert.equal(first.querySelector("h3").textContent, "zz Breathing Basics");
    assert.match(first.textContent, /Understanding the Human Being/);
    assert.match(first.textContent, /8 min/);
    assert.match(first.textContent, /English/);
    assert.match(first.textContent, /Video/);
    assert.equal(first.querySelector("[data-progress]").textContent, "Not started");
    assert.equal(first.querySelector("svg").getAttribute("aria-hidden"), "true");

    const hindi = page.cards()[1];
    assert.equal(hindi.querySelector("h3").getAttribute("lang"), "hi");
    assert.equal(hindi.querySelector("h3").textContent, "zz हिंदी मॉड्यूल");
    assert.match(hindi.textContent, /Hindi/);
    assert.match(hindi.textContent, /Reading/);
    assert.equal(hindi.querySelector("[data-progress]").textContent, "In progress");

    const hostile = page.cards()[2];
    assert.equal(hostile.querySelector("h3").textContent, HOSTILE);
    assert.equal(hostile.querySelector("img"), null);
    assert.equal(hostile.querySelector("[data-progress]").textContent, "Completed");
    assert.match(hostile.textContent, /Audio or video/);
    assert.deepEqual(page.doc.innerHTMLWrites, []);
    assert.equal(page.fetches.length, 0);
  });

  test("domain chips and tabs filter; an empty tab and no-results have their own states", async () => {
    const page = await mountLibrary();
    page.q('[data-learn-domain="living-well"]').click();
    assert.deepEqual(page.slugs(), ["zz-lib-b", "zz-lib-c"]);
    assert.equal(page.q('[data-learn-domain="living-well"]').getAttribute("aria-pressed"), "true");
    assert.equal(page.q('[data-learn-domain=""]').getAttribute("aria-pressed"), "false");

    page.q('[data-learn-domain=""]').click();
    page.q('[data-learn-tab="in_progress"]').click();
    assert.deepEqual(page.slugs(), ["zz-lib-b"]);
    page.q('[data-learn-tab="saved"]').click();
    assert.deepEqual(page.slugs(), ["zz-lib-b"]);
    page.q('[data-learn-tab="completed"]').click();
    assert.deepEqual(page.slugs(), ["zz-lib-c"]);
    assert.equal(page.q('[data-learn-tab="completed"]').getAttribute("aria-pressed"), "true");

    page.q('[data-learn-domain="understanding-the-human-being"]').click();
    assert.equal(page.visible("[data-learn-filtered]"), true);
    assert.equal(page.q("[data-learn-grid]").hidden, true);
    page.q("[data-learn-clear]").click();
    assert.deepEqual(page.slugs(), ["zz-lib-c"]);

    const none = await mountLibrary({ library: () => payload(MODULES.map((m) => Object.assign({}, m, { saved: false }))) });
    none.q('[data-learn-tab="saved"]').click();
    assert.equal(none.visible("[data-learn-tab-empty]"), true);
    assert.match(none.q("[data-learn-tab-empty-copy]").textContent, /No saved modules yet/);
    assert.equal(none.visible("[data-learn-filtered]"), false);
  });

  test("search, language and time filters never make a request", async () => {
    const page = await mountLibrary();
    setValue(page, "learn-search", "evening", "input");
    assert.deepEqual(page.slugs(), ["zz-lib-c"]);
    setValue(page, "learn-search", "", "input");
    setValue(page, "learn-language", "hi");
    assert.deepEqual(page.slugs(), ["zz-lib-b"]);
    setValue(page, "learn-language", "");
    setValue(page, "learn-time", "over20");
    assert.deepEqual(page.slugs(), ["zz-lib-c"]);
    assert.equal(page.requests.length, 1);
    assert.equal(page.fetches.length, 0);
    assert.doesNotMatch(LIBRARY_SRC, /location\.(search|href|assign)|history\.(push|replace)State/);
    assert.doesNotMatch(LIBRARY_SRC, /localStorage|sessionStorage|gtag|dataLayer|console\./);
    const apiSrc = fs.readFileSync(path.join(root, "js/auth-api.js"), "utf8");
    assert.match(apiSrc, /fetch\("\/api\/member\/learning\?view=library",/);
  });

  test("no published modules shows 'The library is being prepared'", async () => {
    const page = await mountLibrary({ library: () => payload([]) });
    assert.equal(page.visible("[data-learn-empty]"), true);
    assert.match(page.q("[data-learn-empty]").textContent, /The library is being prepared/);
    assert.equal(page.q("[data-learn-count]").hidden, true);
    assert.equal(page.q("[data-learn-grid]").hidden, true);
  });

  test("a load error offers retry; 401 goes to sign-in with the return path", async () => {
    const page = await mountLibrary({
      responses: [{ ok: false, status: 500, data: { ok: false, error: "unavailable" } }, payload()]
    });
    assert.equal(page.visible("[data-learn-error]"), true);
    page.q("[data-learn-retry]").click();
    await tick();
    assert.equal(page.visible("[data-learn-error]"), false);
    assert.equal(page.cards().length, 3);
    assert.equal(page.requests.length, 2);

    const signedOut = await mountLibrary({ library: () => ({ ok: false, status: 401, data: { ok: false, error: "unauthorized" } }) });
    assert.deepEqual(signedOut.replaced, ["/app/login/index.html?return=" + encodeURIComponent("/app/learn/")]);
  });

  test("Save toggles through the saved-items path and updates the Saved tab", async () => {
    const page = await mountLibrary();
    const save = page.cards()[0].querySelector(".learn-save");
    assert.equal(save.textContent, "Save");
    assert.equal(save.getAttribute("aria-pressed"), "false");
    assert.equal(save.getAttribute("aria-label"), "Save: zz Breathing Basics");
    save.click();
    await tick();
    assert.deepEqual(plain(page.activityCalls), [["save", { item_kind: "learning_item", item_key: "zz-lib-a" }]]);
    const after = page.cards()[0].querySelector(".learn-save");
    assert.equal(after.textContent, "Saved");
    assert.equal(after.getAttribute("aria-pressed"), "true");
    page.q('[data-learn-tab="saved"]').click();
    assert.deepEqual(page.slugs(), ["zz-lib-a", "zz-lib-b"]);

    page.cards()[1].querySelector(".learn-save").click();
    await tick();
    assert.deepEqual(plain(page.activityCalls[1]), ["unsave", { item_kind: "learning_item", item_key: "zz-lib-b" }]);
    assert.deepEqual(page.slugs(), ["zz-lib-a"]);
    assert.equal(page.fetches.length, 0);
  });

  test("a failed save keeps the old state and says so; 401 on save goes to sign-in", async () => {
    const page = await mountLibrary({ save: () => ({ ok: false, status: 500, data: { ok: false } }) });
    page.cards()[0].querySelector(".learn-save").click();
    await tick();
    assert.equal(page.cards()[0].querySelector(".learn-save").textContent, "Save");
    assert.match(page.q("[data-learn-live]").textContent, /could not be saved/);

    const expired = await mountLibrary({ save: () => ({ ok: false, status: 401, data: { ok: false } }) });
    expired.cards()[0].querySelector(".learn-save").click();
    await tick();
    assert.equal(expired.replaced.length, 1);
    assert.match(expired.replaced[0], /^\/app\/login\/index\.html\?return=/);
  });

  test("page markup: noindex, labelled controls, 44px rule, session guard, no inline data", () => {
    assert.match(LIBRARY_HTML, /<meta name="robots" content="noindex,nofollow">/);
    assert.match(LIBRARY_HTML, /for="learn-search"/);
    assert.match(LIBRARY_HTML, /for="learn-language"/);
    assert.match(LIBRARY_HTML, /for="learn-time"/);
    assert.match(LIBRARY_HTML, /aria-live="polite"/);
    assert.match(LIBRARY_HTML, /\/css\/learn-library\.css/);
    assert.match(LIBRARY_HTML, /\/js\/learn-library\.js/);
    assert.match(LIBRARY_HTML, /\/js\/session-guard\.js/);
    assert.match(LIBRARY_HTML, /class="app-tab is-active" href="\/app\/learn\/index\.html"/);
    assert.doesNotMatch(LIBRARY_HTML, /of 60/);
    assert.doesNotMatch(LIBRARY_SRC, /innerHTML|insertAdjacentHTML|alert\(|confirm\(/);
    const css = fs.readFileSync(path.join(root, "css/learn-library.css"), "utf8");
    assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, "CSS variables only");
    for (const sel of [".learn-chip", ".learn-tab", ".learn-save", ".learn-card-link"]) {
      const rule = new RegExp(sel.replace(".", "\\.") + "[\\s,][^{]*\\{([^}]*)\\}").exec(css);
      assert.ok(rule, sel);
      assert.match(rule[1], /min-height: 44px/, sel);
    }
    const guard = fs.readFileSync(path.join(root, "js/session-guard.js"), "utf8");
    assert.match(guard, /\\\/app\\\/learn/);
  });

  test("Learn stays in every member menu with English and Hindi labels", () => {
    const en = JSON.parse(fs.readFileSync(path.join(root, "app/i18n/en.json"), "utf8"));
    const hi = JSON.parse(fs.readFileSync(path.join(root, "app/i18n/hi.json"), "utf8"));
    assert.equal(en["tab.learn"], "Learn");
    assert.equal(typeof hi["tab.learn"], "string");
    const pages = ["app/index.html", "app/practices/index.html", "app/practices/player/index.html", "app/learn/index.html", "app/learn/module/index.html", "app/account/index.html"];
    for (const file of pages) {
      const html = fs.readFileSync(path.join(root, file), "utf8");
      assert.match(html, /class="app-side-link[^"]*" href="\/app\/learn\/index\.html"/, file + " sidebar");
      assert.match(html, /class="app-tab[^"]*" href="\/app\/learn\/index\.html"/, file + " tab bar");
    }
    const keys = Array.from(LIBRARY_HTML.matchAll(/data-i18n(?:-placeholder|-aria)?="(learn[A-Za-z]*\.[A-Za-z0-9]+)"/g)).map((m) => m[1]);
    const moduleKeys = Array.from(MODULE_HTML.matchAll(/data-i18n(?:-page-title|-aria)?="((?:learn[A-Za-z]*|contentLang)\.[A-Za-z0-9_.]+)"/g)).map((m) => m[1]);
    const review = fs.readFileSync(path.join(root, "app/i18n/HI-REVIEW.md"), "utf8");
    for (const key of new Set(keys.concat(moduleKeys))) {
      assert.equal(typeof en[key], "string", "en " + key);
      assert.equal(typeof hi[key], "string", "hi " + key);
      assert.ok(review.includes("| " + key + " |"), "HI-REVIEW " + key);
    }
  });
});

describe("module page /app/learn/module/ (static file and routing; client tests in learn-module-page.test.mjs)", () => {
  test("member-only and noindex, with the module script and no placeholder text", () => {
    assert.match(MODULE_HTML, /<meta name="robots" content="noindex,nofollow">/);
    assert.doesNotMatch(MODULE_HTML, /built in the next step/);
    assert.match(MODULE_HTML, /\/js\/session-guard\.js/);
    assert.match(MODULE_HTML, /\/js\/learn-module\.js/);
    const code = MODULE_SRC.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(code, /innerHTML|insertAdjacentHTML|outerHTML|document\.write|fetch\(|alert\(|confirm\(/);
    assert.equal(learnModule.slugFromSearch("?m=ZZ-Lib-A"), "zz-lib-a");
    assert.equal(learnModule.slugFromSearch("?m=" + "a".repeat(81)), "");
  });

  test("static file: no rewrite needed, Vercel serves /app/learn/module/ from index.html", () => {
    assert.ok(fs.existsSync(path.join(root, "app/learn/module/index.html")));
    const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    const toRegex = (source) =>
      new RegExp(
        "^" +
          source
            .replace(/[.+?^${}()|[\]\\]/g, (c) => (c === "(" || c === ")" || c === "|" ? c : "\\" + c))
            .replace(/\/:[a-zA-Z]+\*/g, "(?:/.*)?")
            .replace(/:[a-zA-Z]+/g, "[^/]+") +
          "$"
      );
    for (const address of ["/app/learn/module/", "/app/learn/module/index.html", "/app/learn/", "/app/learn/index.html"]) {
      const hit = (vercel.rewrites || []).find((r) => toRegex(r.source).test(address));
      assert.equal(hit, undefined, address + " must be served as a static file, matched " + (hit && hit.source));
      const redirect = (vercel.redirects || []).find((r) => toRegex(r.source).test(address));
      assert.equal(redirect, undefined, address + " must not redirect");
    }
    const noindex = (vercel.headers || []).find((h) => h.source === "/app/:path*");
    assert.ok(noindex.headers.some((x) => x.key === "X-Robots-Tag" && /noindex/.test(x.value)));
  });

  test("sitemap and robots keep member pages out", () => {
    const { STATIC_SITEMAP_PATHS } = require("../api/_lib/practice-landing-html.js");
    assert.ok(Array.isArray(STATIC_SITEMAP_PATHS) && STATIC_SITEMAP_PATHS.length > 0);
    assert.equal(STATIC_SITEMAP_PATHS.some((p) => p.startsWith("/app")), false);
    const robots = fs.readFileSync(path.join(root, "robots.txt"), "utf8");
    assert.match(robots, /Disallow: \/app\//);
  });
});

describe("library page: Pathways section (Part 7 Step 9)", () => {
  const PATHWAYS = [
    { slug: "zz-calm-mind-pathway", title: "zz Calm Mind Pathway (TEST)", summary: "zz three short modules", language: "en", completed: 1, total: 3, href: "javascript:alert(1)" },
    { slug: "zz-hindi-path", title: HOSTILE, summary: "", language: "hi", completed: 0, total: 2 },
    { slug: "zz-empty", title: "zz empty", language: "en", completed: 0, total: 0 }
  ];

  test("cards show title, summary and X of N completed, link to the pathway page, and sit above the library", async () => {
    const p = await mountLibrary({ pathways: () => ok({ view: "pathways", pathways: PATHWAYS }) });
    assert.equal(p.visible("[data-learn-pathways]"), true);
    const cards = p.qa("[data-learn-pathway-card]");
    assert.deepEqual(cards.map((c) => c.getAttribute("data-learn-pathway-card")), ["zz-calm-mind-pathway", "zz-hindi-path"]);
    const first = cards[0];
    assert.equal(first.querySelector("a").getAttribute("href"), "/app/learn/pathway/?p=zz-calm-mind-pathway");
    assert.equal(first.querySelector("h3").textContent, "zz Calm Mind Pathway (TEST)");
    assert.equal(first.querySelector(".learn-card-summary").textContent, "zz three short modules");
    assert.equal(first.querySelector(".learn-pathway-count").textContent, "1 of 3 completed");
    assert.equal(cards[1].querySelector("h3").textContent, HOSTILE);
    assert.equal(cards[1].querySelector("h3").getAttribute("lang"), "hi");
    assert.equal(cards[1].querySelector(".learn-card-summary"), null);
    assert.deepEqual(p.doc.innerHTMLWrites, []);
    const order = p.qa("[data-learn-pathways], [data-learn-library]").map((el) => (el.hasAttribute("data-learn-pathways") ? "pathways" : "library"));
    assert.deepEqual(order, ["pathways", "library"]);
    assert.ok(p.requests.includes("pathways") && p.requests.includes("library"));
    assert.equal(p.cards().length, 3, "the library still renders");
  });

  test("no pathways, an error, or an older API keeps the section hidden and the library working", async () => {
    const none = await mountLibrary({ pathways: () => ok({ view: "pathways", pathways: [] }) });
    assert.equal(none.visible("[data-learn-pathways]"), false);
    const failed = await mountLibrary({ pathways: () => ({ ok: false, status: 500, data: { ok: false, error: "server_error" } }) });
    assert.equal(failed.visible("[data-learn-pathways]"), false);
    assert.equal(failed.cards().length, 3);
    const older = await mountLibrary();
    assert.equal(older.visible("[data-learn-pathways]"), false);
    assert.equal(older.cards().length, 3);
  });

  test("setPathways keeps only the API keys and drops empty pathways", () => {
    const rows = plain(library.setPathways({ pathways: PATHWAYS }));
    assert.deepEqual(rows.map((r) => Object.keys(r).sort()), [
      ["completed", "language", "slug", "summary", "title", "total"],
      ["completed", "language", "slug", "summary", "title", "total"]
    ]);
    assert.equal(library.pathwayHref("a b"), "/app/learn/pathway/?p=a%20b");
  });
});
