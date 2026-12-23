/**
 * Part 7 Step 9 — member pathway page /app/learn/pathway/?p=<slug>, run in a vm
 * against a fake DOM built from the real generated HTML file.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildDocument, tick } from "./helpers/fake-dom.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HTML = fs.readFileSync(path.join(root, "app/learn/pathway/index.html"), "utf8");
const SRC = fs.readFileSync(path.join(root, "js/learn-pathway.js"), "utf8");
const pathwayPage = require("../js/learn-pathway.js");

const HOSTILE = "<img src=x onerror=alert(1)>";

function card(slug, code, progress, extra) {
  return Object.assign(
    {
      slug,
      module_code: code,
      title: "zz " + slug,
      summary: "zz",
      language: "en",
      estimated_minutes: 10,
      knowledge_domain: null,
      hos_dimensions: [],
      main_media_kind: "none",
      knowledge_types: [],
      saved: false,
      progress,
      last_viewed_at: null
    },
    extra || {}
  );
}

function ok(data) {
  return { ok: true, status: 200, data: Object.assign({ ok: true }, data) };
}

function payload(extra) {
  return ok(
    Object.assign(
      {
        view: "pathway",
        pathway: { slug: "zz-calm-mind-pathway", title: "zz Calm Mind Pathway (TEST)", summary: "zz three short modules", language: "en" },
        modules: [
          card("zz-mod-902", "CSL-KM-902", "completed"),
          card("zz-mod-904", "CSL-KM-904", "in_progress", { title: HOSTILE }),
          card("zz-mod-905", "CSL-KM-905", "not_started", { language: "hi", title: "zz हिंदी मॉड्यूल", estimated_minutes: null })
        ],
        progress: { completed: 1, total: 3 },
        next: { slug: "zz-mod-904", title: HOSTILE, language: "en", href: "/app/learn/module/?m=zz-mod-904" }
      },
      extra || {}
    )
  );
}

async function mount(opts) {
  const o = opts || {};
  const doc = buildDocument(HTML);
  const replaced = [];
  const requests = [];
  const fetches = [];
  const api = {
    getMemberLearningPathway: async (slug) => {
      requests.push(slug);
      return o.response ? o.response(slug) : payload();
    }
  };
  const win = {
    CSLAuthApi: api,
    location: {
      search: o.search === undefined ? "?p=zz-calm-mind-pathway" : o.search,
      replace(url) {
        replaced.push(url);
      }
    }
  };
  const context = {
    document: doc,
    window: win,
    console: { log() {}, info() {}, warn() {}, error() {} },
    Promise,
    URLSearchParams,
    fetch: (...args) => {
      fetches.push(args);
      throw new Error("no direct fetch expected");
    }
  };
  vm.runInNewContext(SRC, context, { filename: "learn-pathway.js" });
  await tick();
  const q = (sel) => doc.querySelector(sel);
  return {
    doc,
    q,
    qa: (sel) => doc.querySelectorAll(sel),
    replaced,
    requests,
    fetches,
    visible: (sel) => !q(sel).hidden,
    text: (sel) => q(sel).textContent
  };
}

describe("pathway page pure helpers", () => {
  test("slug from ?p= is validated and capped", () => {
    assert.equal(pathwayPage.slugFromSearch("?p=zz-calm-mind-pathway"), "zz-calm-mind-pathway");
    assert.equal(pathwayPage.slugFromSearch("?p=ZZ-Calm"), "zz-calm");
    assert.equal(pathwayPage.slugFromSearch("?p=bad slug"), "");
    assert.equal(pathwayPage.slugFromSearch("?p=" + "a".repeat(81)), "");
    assert.equal(pathwayPage.slugFromSearch("?m=zz-mod"), "");
    assert.equal(pathwayPage.pathwayHref("zz-a"), "/app/learn/pathway/?p=zz-a");
    assert.equal(pathwayPage.moduleHref("zz-a"), "/app/learn/module/?m=zz-a");
  });

  test("progress counts never exceed the total", () => {
    assert.deepEqual(pathwayPage.progressCounts({ completed: 5, total: 3 }, []), { completed: 3, total: 3 });
    assert.deepEqual(pathwayPage.progressCounts({ completed: -1, total: 2 }, []), { completed: 0, total: 2 });
    assert.deepEqual(pathwayPage.progressCounts(null, [1, 2]), { completed: 0, total: 2 });
  });
});

describe("pathway page in the browser shell", () => {
  test("ordered modules, X of N, progress bar and Continue to the next module", async () => {
    const p = await mount();
    assert.deepEqual(p.requests, ["zz-calm-mind-pathway"]);
    assert.equal(p.visible("[data-pathway-content]"), true);
    assert.equal(p.visible("[data-pathway-loading]"), false);
    assert.equal(p.q("[data-learn-pathway]").getAttribute("aria-busy"), "false");
    assert.equal(p.text("[data-pathway-title]"), "zz Calm Mind Pathway (TEST)");
    assert.equal(p.text("[data-pathway-summary]"), "zz three short modules");
    assert.equal(p.text("[data-pathway-progress-line]"), "1 of 3 completed");
    const bar = p.q("[data-pathway-progress]");
    assert.equal(bar.getAttribute("value"), "1");
    assert.equal(bar.getAttribute("max"), "3");
    assert.equal(bar.getAttribute("aria-labelledby"), "pathway-progress-line");
    assert.equal(p.visible("[data-pathway-continue-wrap]"), true);
    const go = p.q("[data-pathway-continue]");
    assert.equal(go.textContent, "Continue: " + HOSTILE);
    assert.equal(go.getAttribute("href"), "/app/learn/module/?m=zz-mod-904");
    assert.equal(p.visible("[data-pathway-done]"), false);

    const items = p.qa("[data-pathway-item]");
    assert.deepEqual(items.map((li) => li.getAttribute("data-pathway-item")), ["zz-mod-902", "zz-mod-904", "zz-mod-905"]);
    assert.deepEqual(items.map((li) => li.querySelector(".learn-pathway-step").textContent), ["Step 1", "Step 2", "Step 3"]);
    assert.deepEqual(items.map((li) => li.querySelector("a").getAttribute("href")), [
      "/app/learn/module/?m=zz-mod-902",
      "/app/learn/module/?m=zz-mod-904",
      "/app/learn/module/?m=zz-mod-905"
    ]);
    assert.deepEqual(items.map((li) => li.querySelector(".learn-badge").textContent), ["Completed", "In progress", "Not started"]);
    assert.equal(items[1].querySelector("a").textContent, HOSTILE);
    assert.equal(items[2].querySelector("a").getAttribute("lang"), "hi");
    assert.equal(items[2].querySelector(".learn-card-meta").textContent, "CSL-KM-905 · Time not set · Hindi");
    assert.deepEqual(p.doc.innerHTMLWrites, []);
    assert.deepEqual(p.fetches, []);
  });

  test("all completed: no Continue, the done line shows", async () => {
    const p = await mount({
      response: () =>
        payload({
          modules: [card("zz-mod-902", "CSL-KM-902", "completed"), card("zz-mod-903", "CSL-KM-903", "completed")],
          progress: { completed: 2, total: 2 },
          next: null
        })
    });
    assert.equal(p.text("[data-pathway-progress-line]"), "2 of 2 completed");
    assert.equal(p.visible("[data-pathway-continue-wrap]"), false);
    assert.equal(p.visible("[data-pathway-done]"), true);
  });

  test("404 shows not available; a bad slug never calls the API; 401 goes to sign-in and back", async () => {
    const missing = await mount({ response: () => ({ ok: false, status: 404, data: { ok: false, error: "not_found" } }) });
    assert.equal(missing.visible("[data-pathway-not-found]"), true);
    assert.equal(missing.visible("[data-pathway-content]"), false);

    const bad = await mount({ search: "?p=<script>" });
    assert.deepEqual(bad.requests, []);
    assert.equal(bad.visible("[data-pathway-not-found]"), true);

    const out = await mount({ response: () => ({ ok: false, status: 401, data: { ok: false, error: "unauthorized" } }) });
    assert.deepEqual(out.replaced, ["/app/login/index.html?return=" + encodeURIComponent("/app/learn/pathway/?p=zz-calm-mind-pathway")]);
  });

  test("a server error offers Try again, which loads again", async () => {
    let calls = 0;
    const p = await mount({
      response: () => {
        calls += 1;
        return calls === 1 ? { ok: false, status: 500, data: { ok: false, error: "server_error" } } : payload();
      }
    });
    assert.equal(p.visible("[data-pathway-error]"), true);
    p.q("[data-pathway-retry]").click();
    await tick();
    assert.equal(p.visible("[data-pathway-content]"), true);
    assert.equal(calls, 2);
  });
});

describe("pathway page file, routing and strings", () => {
  test("noindex, session guard, the pathway script and learn styles; no inline data", () => {
    assert.match(HTML, /<meta name="robots" content="noindex,nofollow">/);
    assert.match(HTML, /<script src="\/js\/session-guard\.js" defer><\/script>/);
    assert.match(HTML, /<script src="\/js\/learn-pathway\.js" defer><\/script>/);
    assert.match(HTML, /<link rel="stylesheet" href="\/css\/learn-library\.css">/);
    assert.match(HTML, /data-i18n-page-title="learnPathway\.title"/);
    assert.doesNotMatch(HTML, /<script>(?!\s*<\/script>)[^<]*zz-/);
  });

  test("/app/learn/pathway/?p= is served as the static file, with no rewrite", () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    const url = new URL("https://example.org/app/learn/pathway/?p=zz-calm-mind-pathway");
    const hits = (vercel.rewrites || []).filter((r) => {
      const re = new RegExp("^" + r.source.replace(/:[a-z]+\*/gi, ".*").replace(/:[a-z]+/gi, "[^/]+") + "$");
      return re.test(url.pathname) || re.test(url.pathname.replace(/\/$/, ""));
    });
    assert.deepEqual(hits, []);
    assert.ok(fs.existsSync(path.join(root, "app/learn/pathway/index.html")));
    const noindex = (vercel.headers || []).find((h) => h.source === "/app/:path*");
    assert.ok(noindex && JSON.stringify(noindex.headers).includes("noindex"), "the /app noindex header covers the pathway page");
  });

  test("every learnPathway string on the page exists in en.json and hi.json and is listed for Hindi review", () => {
    const en = JSON.parse(fs.readFileSync(path.join(root, "app/i18n/en.json"), "utf8"));
    const hi = JSON.parse(fs.readFileSync(path.join(root, "app/i18n/hi.json"), "utf8"));
    const review = fs.readFileSync(path.join(root, "app/i18n/HI-REVIEW.md"), "utf8");
    const keys = Array.from(new Set(Array.from(HTML.matchAll(/data-i18n="((?:learnPathway|learn\.pathway)[^"]*)"/g)).map((m) => m[1])));
    keys.push("learn.pathways", "learn.pathwaysNote", "learn.pathwayCount", "learnModule.partOf", "learnPathway.title");
    assert.ok(keys.length > 10);
    keys.forEach((k) => {
      assert.ok(en[k], "en " + k);
      assert.ok(hi[k], "hi " + k);
      assert.ok(review.includes("`" + k + "`") || review.includes(k), "HI-REVIEW lists " + k);
    });
  });
});
