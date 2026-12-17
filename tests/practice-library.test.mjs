/**
 * Part 6 Step 7 — browser library search and filters.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const library = require("../js/practice-library.js");
const AuthApi = require("../js/auth-api.js");

const sample = [
  {
    slug: "calm-rest",
    title: "Calm Rest",
    description: "Soft evening breathing",
    duration_seconds: 480,
    category: "Rest",
    difficulty: "beginner",
    language: "en",
    saved: false,
    has_progress: true,
    progress_percent: 40
  },
  {
    slug: "focus-reset",
    title: "Focus Reset",
    description: "Clear attention",
    duration_seconds: 900,
    category: "Attention",
    difficulty: "intermediate",
    language: "hi",
    saved: true,
    has_progress: false,
    progress_percent: 0
  },
  {
    slug: "long-nidra",
    title: "Yoga Nidra",
    description: "Long rest",
    duration_seconds: 1800,
    category: "Rest",
    difficulty: "advanced",
    language: "en",
    saved: false,
    has_progress: false,
    progress_percent: 0
  }
];

describe("practice library client", () => {
  test("filters and search stay in memory over title, description and category", () => {
    assert.equal(library.filterPractices(sample, { search: "evening" }).length, 1);
    assert.equal(library.filterPractices(sample, { search: "attention" })[0].slug, "focus-reset");
    assert.equal(library.filterPractices(sample, { category: "Rest" }).length, 2);
    assert.equal(library.filterPractices(sample, { length: "under10" })[0].slug, "calm-rest");
    assert.equal(library.filterPractices(sample, { length: "10to20" })[0].slug, "focus-reset");
    assert.equal(library.filterPractices(sample, { length: "20plus" })[0].slug, "long-nidra");
    assert.equal(library.filterPractices(sample, { difficulty: "advanced" })[0].slug, "long-nidra");
    assert.equal(library.filterPractices(sample, { language: "hi" })[0].slug, "focus-reset");
  });

  test("card links encode the slug and never include search text", () => {
    assert.equal(
      library.playerHref("calm rest"),
      "/app/practices/player/?slug=" + encodeURIComponent("calm rest")
    );
    assert.doesNotMatch(library.playerHref("calm-rest"), /search|q=/);
  });

  test("changing search makes no request", async () => {
    const calls = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async function (url) {
      calls.push(String(url));
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, signed_in: true, practices: sample })
      };
    };
    try {
      library.setLoadedPractices(sample);
      const before = calls.length;
      const rows = library.applySearchText("nidra");
      assert.equal(rows.length, 1);
      assert.equal(rows[0].slug, "long-nidra");
      assert.equal(calls.length, before);

      const src = fs.readFileSync(path.join(root, "js/practice-library.js"), "utf8");
      assert.match(src, /search\.addEventListener\("input"/);
      assert.match(src, /applySearchText\(search\.value\)/);
      assert.doesNotMatch(src, /function applySearchText[\s\S]{0,220}fetch\(/);
      assert.doesNotMatch(src, /search\.addEventListener\("input"[\s\S]{0,180}fetch\(/);
      assert.doesNotMatch(src, /history\.(push|replace)State/);
      assert.doesNotMatch(src, /location\.(search|href|assign)/);
      const apiSrc = fs.readFileSync(path.join(root, "js/auth-api.js"), "utf8");
      assert.match(apiSrc, /fetch\("\/api\/member\/practices"/);
      assert.doesNotMatch(apiSrc, /\/api\/member\/practices\?/);
      assert.match(src, /getMemberPractices/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("getMemberPractices requests the list with no search query", async () => {
    const calls = [];
    const originalFetch = globalThis.fetch;
    const originalSession = globalThis.sessionStorage;
    globalThis.sessionStorage = {
      getItem() {
        return "d_test";
      },
      setItem() {}
    };
    globalThis.fetch = async function (url) {
      calls.push(String(url));
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, practices: [] })
      };
    };
    try {
      await AuthApi.getMemberPractices();
      assert.deepEqual(calls, ["/api/member/practices"]);
    } finally {
      globalThis.fetch = originalFetch;
      globalThis.sessionStorage = originalSession;
    }
  });

  test("practices page has labelled filters, empty states, no audio, and i18n keys", () => {
    const html = fs.readFileSync(path.join(root, "app/practices/index.html"), "utf8");
    const en = JSON.parse(fs.readFileSync(path.join(root, "app/i18n/en.json"), "utf8"));
    const hi = JSON.parse(fs.readFileSync(path.join(root, "app/i18n/hi.json"), "utf8"));
    assert.match(html, /data-practice-library/);
    assert.match(html, /for="library-search"/);
    assert.match(html, /id="library-search"/);
    assert.match(html, /id="library-category"/);
    assert.match(html, /id="library-length"/);
    assert.match(html, /id="library-difficulty"/);
    assert.match(html, /id="library-language"/);
    assert.match(html, /data-library-clear/);
    assert.match(html, /data-library-retry/);
    assert.match(html, /aria-live="polite"/);
    assert.match(html, /practice-library\.js/);
    const js = fs.readFileSync(path.join(root, "js/practice-library.js"), "utf8");
    assert.doesNotMatch(js, /innerHTML/);
    assert.match(js, /encodeURIComponent\(String\(slug \|\| ""\)\)/);
    assert.match(js, /title\.textContent = practice\.title \|\| practice\.slug/);
    assert.match(js, /copy\.textContent = practice\.description \|\| ""/);
    assert.doesNotMatch(html, /<audio/i);
    assert.doesNotMatch(html, /autoplay/);
    assert.doesNotMatch(html, /data-practice-session/);
    [
      "practices.searchLabel",
      "practices.clearFilters",
      "practices.emptyPublished",
      "practices.noFilterResults",
      "practices.loadError",
      "practices.retry",
      "practices.continue",
      "practices.favourite"
    ].forEach((key) => {
      assert.equal(typeof en[key], "string", key);
      assert.equal(typeof hi[key], "string", key);
    });
  });
});
