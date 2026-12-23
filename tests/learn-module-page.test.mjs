/**
 * Part 7 Step 5 — /app/learn/module/?m=<slug> member module page, run in a vm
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
const MODULE_HTML = fs.readFileSync(path.join(root, "app/learn/module/index.html"), "utf8");
const MODULE_SRC = fs.readFileSync(path.join(root, "js/learn-module.js"), "utf8");
const page = require("../js/learn-module.js");
const { renderLearningMarkdown } = require("../api/_lib/learning-markdown.js");

const SECRET_ANSWER = "zz private answer 7f3a";
const VIDEO_ID = "abcDEF12_-x";

function moduleData(extra) {
  return Object.assign(
    {
      slug: "zz-lib-understanding",
      module_code: "CSL-KM-902",
      title: "zz Understanding (TEST)",
      summary: "zz synthetic summary",
      language: "en",
      estimated_minutes: 12,
      knowledge_domain: { slug: "understanding-the-human-being", title_en: "Understanding the Human Being", title_hi: "मानव को समझना" },
      hos_dimensions: ["body", "mind"],
      main_media_kind: "youtube",
      youtube_video_id: VIDEO_ID,
      written_html: renderLearningMarkdown(
        "## zz Heading\n\nSome **bold** text and a [zz link](https://example.com/zz-test) here.\n\n- zz one\n- zz two\n\n<script>alert(1)</script>"
      ),
      key_insights: ["zz insight one", "zz insight two", "zz insight three"],
      reflection_questions: ["zz question one?", "zz question two?"],
      daily_action: "zz daily action",
      references_list: [
        { text: "zz reference https://example.com/zz-reference-1", url: "https://example.com/zz-reference-1" },
        { text: "zz book reference, no link", url: null }
      ],
      knowledge_types: ["established_science", "practical_exercise"],
      author_name: "zz Author",
      reviewer_name: "zz Reviewer",
      expert_reviewer_name: "zz Expert",
      expert_type: "yoga",
      last_reviewed_at: "2026-12-01T00:00:00.000Z"
    },
    extra || {}
  );
}

function ok(data) {
  return { ok: true, status: 200, data: Object.assign({ ok: true }, data) };
}

function payload(moduleExtra, extra) {
  return ok(
    Object.assign(
      {
        view: "module",
        module: moduleData(moduleExtra),
        member: { saved: false, progress: "not_started", last_viewed_at: null },
        related_practices: [{ slug: "test-morning-breath", title: "Morning Breath (TEST)", minutes: 10, href: "/app/practices/player/?slug=test-morning-breath" }],
        related_modules: [
          {
            slug: "zz-lib-living",
            module_code: "CSL-KM-903",
            title: "zz हिंदी मॉड्यूल",
            summary: "zz",
            language: "hi",
            estimated_minutes: 9,
            knowledge_domain: { slug: "living-well", title_en: "Living Well", title_hi: "अच्छा जीवन" },
            hos_dimensions: [],
            main_media_kind: "none",
            knowledge_types: ["ancient_wisdom"]
          }
        ],
        previous: null,
        next: { slug: "zz-lib-meaning", title: "zz Meaning (TEST)" }
      },
      extra || {}
    )
  );
}

function recordingStorage(log) {
  return {
    getItem: (k) => (log.push(["get", k]), null),
    setItem: (k, v) => log.push(["set", k, v]),
    removeItem: (k) => log.push(["remove", k]),
    clear: () => log.push(["clear"])
  };
}

async function mount(opts) {
  const o = opts || {};
  const doc = buildDocument(MODULE_HTML);
  const replaced = [];
  const requests = [];
  const activityCalls = [];
  const fetches = [];
  const storage = [];
  const clipboard = [];
  const printed = [];
  const observers = [];
  const responses = o.responses ? o.responses.slice() : null;
  const api = {
    getMemberLearningModule: async (slug) => {
      requests.push(slug);
      if (responses && responses.length) return responses.shift();
      return o.module ? o.module(slug) : payload();
    }
  };
  const done = (extra) => ({ ok: true, status: 200, data: Object.assign({ ok: true }, extra || {}) });
  const activity = {
    openModule: async (slug) => (activityCalls.push(["open", slug]), done({ first_open: true })),
    completeModule: async (slug) => (activityCalls.push(["complete", slug]), o.complete ? o.complete(slug) : done({ progress: "completed" })),
    uncompleteModule: async (slug) => (activityCalls.push(["uncomplete", slug]), done({ progress: "in_progress" })),
    saveItem: async (p) => (activityCalls.push(["save", p]), done()),
    unsaveItem: async (p) => (activityCalls.push(["unsave", p]), done())
  };
  const win = {
    CSLAuthApi: api,
    CSLMemberActivity: activity,
    location: {
      search: o.search === undefined ? "?m=zz-lib-understanding" : o.search,
      replace(url) {
        replaced.push(url);
      }
    },
    print() {
      const sheet = doc.querySelector("[data-module-print-sheet]");
      const body = doc.querySelector("body");
      printed.push({ text: sheet.textContent, hidden: sheet.hidden, printing: body.getAttribute("data-printing-reflection") });
    },
    addEventListener() {},
    removeEventListener() {}
  };
  if (o.noPrint) delete win.print;
  const context = {
    document: doc,
    window: win,
    console: { log() {}, info() {}, warn() {}, error() {} },
    Promise,
    URLSearchParams,
    Date,
    navigator: o.noClipboard ? {} : { clipboard: { writeText: async (text) => clipboard.push(text) } },
    localStorage: recordingStorage(storage),
    sessionStorage: recordingStorage(storage),
    MutationObserver: class {
      constructor(fn) {
        this.fn = fn;
        observers.push(this);
      }
      observe() {}
    },
    fetch: (...args) => {
      fetches.push(args);
      throw new Error("no direct fetch expected");
    }
  };
  win.localStorage = context.localStorage;
  win.sessionStorage = context.sessionStorage;
  vm.runInNewContext(MODULE_SRC, context, { filename: "learn-module.js" });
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
    storage,
    clipboard,
    printed,
    observers,
    visible: (sel) => !q(sel).hidden,
    text: (sel) => q(sel).textContent
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

describe("module page pure helpers", () => {
  test("slug from ?m= is validated and capped", () => {
    assert.equal(page.slugFromSearch("?m=zz-lib-understanding"), "zz-lib-understanding");
    assert.equal(page.slugFromSearch("?m=ZZ-Lib-A"), "zz-lib-a");
    ["", "?m=", "?m=../x", "?m=a--b", "?m=-a", "?m=a b", "?m=%3Cscript%3E", "?slug=zz-a"].forEach((s) =>
      assert.equal(page.slugFromSearch(s), "", s)
    );
    assert.equal(page.slugFromSearch("?m=" + "a".repeat(80)), "a".repeat(80));
    assert.equal(page.slugFromSearch("?m=" + "a".repeat(81)), "");
  });

  test("YouTube urls only for an 11-character id, embed always on youtube-nocookie.com", () => {
    assert.equal(page.embedUrl(VIDEO_ID), "https://www.youtube-nocookie.com/embed/" + VIDEO_ID);
    assert.equal(page.watchUrl(VIDEO_ID), "https://www.youtube.com/watch?v=" + VIDEO_ID);
    ["", "short", "abcDEF12_-xy", "https://youtu.be/abcDEF12_-x", "abcDEF12/-x", "abc\"EF12_-x"].forEach((id) => {
      assert.equal(page.embedUrl(id), "", id);
      assert.equal(page.watchUrl(id), "", id);
    });
  });

  test("practice links go only to the practice player", () => {
    assert.equal(page.practiceHref({ slug: "test-a", href: "/app/practices/player/?slug=test-a" }), "/app/practices/player/?slug=test-a");
    assert.equal(page.practiceHref({ slug: "test-a", href: "javascript:alert(1)" }), "/app/practices/player/?slug=test-a");
    assert.equal(page.practiceHref({ slug: "test-a", href: "https://evil.example/x" }), "/app/practices/player/?slug=test-a");
    assert.equal(page.moduleHref("zz-a"), "/app/learn/module/?m=zz-a");
  });

  test("perspective note only for ancient wisdom, philosophy and founder perspective", () => {
    ["ancient_wisdom", "philosophical_interpretation", "founder_perspective"].forEach((t) => assert.equal(page.needsPerspectiveNote([t]), true, t));
    ["established_science", "emerging_research", "expert_experience", "practical_exercise"].forEach((t) =>
      assert.equal(page.needsPerspectiveNote([t]), false, t)
    );
    assert.equal(page.needsPerspectiveNote(null), false);
    assert.deepEqual(Object.keys(page.TYPE_LABELS).sort(), [
      "ancient_wisdom",
      "emerging_research",
      "established_science",
      "expert_experience",
      "founder_perspective",
      "philosophical_interpretation",
      "practical_exercise"
    ]);
  });

  test("references split into text and at most one https link", () => {
    assert.deepEqual(plain(page.referenceParts({ text: "Book https://example.com/x p.4", url: "https://example.com/x" })), [
      { text: "Book " },
      { href: "https://example.com/x", text: "https://example.com/x" },
      { text: " p.4" }
    ]);
    assert.deepEqual(plain(page.referenceParts({ text: "Plain", url: "javascript:alert(1)" })), [{ text: "Plain" }]);
    assert.deepEqual(plain(page.referenceParts({ text: "Plain", url: "http://example.com" })), [{ text: "Plain" }]);
  });

  test("reflection text is built from what is passed in, with a dash for empty answers", () => {
    assert.equal(page.reflectionText("Notes", ["Q1?", "Q2?"], ["  A1 ", ""]), "Notes\n\n1. Q1?\nA1\n\n2. Q2?\n—\n");
    assert.equal(page.hasAnyAnswer(["", "  "]), false);
    assert.equal(page.hasAnyAnswer(["", "x"]), true);
  });

  test("iframe permissions stay tight", () => {
    assert.doesNotMatch(page.IFRAME_SANDBOX, /allow-top-navigation|allow-forms|allow-modals|allow-downloads/);
    assert.doesNotMatch(page.IFRAME_ALLOW, /camera|microphone|geolocation|autoplay|clipboard/);
  });
});

describe("module page in the browser (fake DOM)", () => {
  test("renders the full module with textContent only and no direct fetch or storage", async () => {
    const p = await mount();
    assert.deepEqual(p.requests, ["zz-lib-understanding"]);
    assert.deepEqual(p.doc.innerHTMLWrites, []);
    assert.deepEqual(p.fetches, []);
    assert.deepEqual(p.storage, []);
    assert.equal(p.visible("[data-module-content]"), true);
    assert.equal(p.visible("[data-module-loading]"), false);
    assert.equal(p.q("[data-learn-module]").getAttribute("aria-busy"), "false");
    assert.equal(p.text("[data-module-title]"), "zz Understanding (TEST)");
    assert.equal(p.q("[data-module-title]").getAttribute("lang"), "en");
    assert.equal(p.text("[data-module-domain]"), "Understanding the Human Being");
    assert.equal(p.doc.title, "zz Understanding (TEST) · CureSoulLife App");
    const facts = p.qa("[data-module-facts] li").map((li) => li.textContent);
    assert.equal(facts.length, 3);
    assert.ok(facts.some((f) => /12/.test(f)));
    assert.ok(facts.some((f) => /CSL-KM-902/.test(f)));
    assert.deepEqual(p.qa("[data-module-types] li").map((li) => li.getAttribute("data-type")), ["established_science", "practical_exercise"]);
    assert.equal(p.visible("[data-module-perspective]"), false);
    const byline = p.text("[data-module-byline]");
    ["zz Author", "zz Reviewer", "zz Expert", "2026"].forEach((s) => assert.ok(byline.includes(s), s));
    assert.match(MODULE_HTML, /data-i18n="learnModule\.generalNote"/);
    assert.deepEqual(p.qa("[data-module-insight-list] li").map((li) => li.textContent), ["zz insight one", "zz insight two", "zz insight three"]);
    assert.equal(p.text("[data-module-daily-action]"), "zz daily action");
    assert.doesNotMatch(MODULE_HTML, /Coming Soon<\/p>\s*<h1/);
  });

  test("YouTube iframe: nocookie embed, title, lazy, strict referrer, sandbox and allow; plus an Open on YouTube link", async () => {
    const p = await mount();
    const frames = p.qa("[data-module-video] iframe");
    assert.equal(frames.length, 1);
    const f = frames[0];
    assert.equal(f.getAttribute("src"), "https://www.youtube-nocookie.com/embed/" + VIDEO_ID);
    assert.match(f.getAttribute("title"), /zz Understanding \(TEST\)/);
    assert.equal(f.getAttribute("loading"), "lazy");
    assert.equal(f.getAttribute("referrerpolicy"), "strict-origin-when-cross-origin");
    assert.equal(f.getAttribute("sandbox"), page.IFRAME_SANDBOX);
    assert.equal(f.getAttribute("allow"), page.IFRAME_ALLOW);
    const link = p.q("[data-module-youtube-link]");
    assert.equal(link.getAttribute("href"), "https://www.youtube.com/watch?v=" + VIDEO_ID);
    assert.equal(link.getAttribute("rel"), "noopener noreferrer");
    assert.equal(p.activityCalls.filter((c) => c[0] !== "open").length, 0, "YouTube is never counted as watched");
  });

  test("no media section without a valid YouTube id", async () => {
    const p = await mount({ module: () => payload({ main_media_kind: "none", youtube_video_id: undefined }) });
    assert.equal(p.visible("[data-module-media]"), false);
    assert.equal(p.qa("iframe").length, 0);
    const bad = await mount({ module: () => payload({ youtube_video_id: "https://youtu.be/x" }) });
    assert.equal(bad.visible("[data-module-media]"), false);
    assert.equal(bad.qa("iframe").length, 0);
  });

  test("written lesson is rebuilt from an allow-list; an escaped script stays text", async () => {
    const p = await mount();
    const box = p.q("[data-module-written]");
    assert.equal(box.querySelector("h3").textContent, "zz Heading");
    assert.equal(box.querySelector("strong").textContent, "bold");
    assert.deepEqual(box.querySelectorAll("li").map((li) => li.textContent), ["zz one", "zz two"]);
    const a = box.querySelector("a");
    assert.equal(a.getAttribute("href"), "https://example.com/zz-test");
    assert.equal(a.getAttribute("rel"), "noopener noreferrer nofollow");
    assert.equal(a.getAttribute("target"), "_blank");
    assert.equal(box.querySelectorAll("script").length, 0);
    assert.ok(box.textContent.includes("<script>alert(1)</script>"));
    assert.equal(box.querySelectorAll("h2").length, 0);
  });

  test("hostile written html never becomes an element", async () => {
    const p = await mount({ module: () => payload({ written_html: '<p>ok</p><img src=x onerror=alert(1)><a href="javascript:alert(1)">x</a><iframe src="https://evil"></iframe>' }) });
    const box = p.q("[data-module-written]");
    assert.equal(box.querySelectorAll("img").length + box.querySelectorAll("iframe").length + box.querySelectorAll("a").length, 0);
    assert.ok(box.textContent.includes("<img src=x onerror=alert(1)>"));
  });

  test("references: https links with rel noopener noreferrer nofollow, plain text otherwise", async () => {
    const p = await mount();
    const items = p.qa("[data-module-reference-list] li");
    assert.equal(items.length, 2);
    const a = items[0].querySelector("a");
    assert.equal(a.getAttribute("href"), "https://example.com/zz-reference-1");
    assert.equal(a.getAttribute("rel"), "noopener noreferrer nofollow");
    assert.equal(items[1].querySelectorAll("a").length, 0);
    assert.equal(items[1].textContent, "zz book reference, no link");
  });

  test("related practice opens the practice player; related modules and next link to module pages", async () => {
    const p = await mount();
    const practice = p.q("[data-module-practice-list] a");
    assert.equal(practice.getAttribute("href"), "/app/practices/player/?slug=test-morning-breath");
    const related = p.q("[data-module-related-list] a");
    assert.equal(related.getAttribute("href"), "/app/learn/module/?m=zz-lib-living");
    assert.equal(related.getAttribute("lang"), "hi");
    assert.equal(related.textContent, "zz हिंदी मॉड्यूल");
    assert.equal(p.q("[data-module-prev]").hidden, true);
    assert.equal(p.q("[data-module-next]").getAttribute("href"), "/app/learn/module/?m=zz-lib-meaning");
    assert.match(p.text("[data-module-next]"), /zz Meaning \(TEST\)/);
  });

  test("perspective note appears for ancient wisdom; Hindi content is tagged lang=hi", async () => {
    const p = await mount({ module: () => payload({ language: "hi", title: "zz प्राचीन ज्ञान", knowledge_types: ["ancient_wisdom"] }) });
    assert.equal(p.visible("[data-module-perspective]"), true);
    assert.match(p.text("[data-module-perspective]"), /not scientific proof/);
    assert.equal(p.q("[data-module-title]").getAttribute("lang"), "hi");
    assert.equal(p.text("[data-module-title]"), "zz प्राचीन ज्ञान");
    assert.equal(p.q("[data-module-written]").getAttribute("lang"), "hi");
  });

  test("reflection boxes: no name, not in a form; answers never reach the network, activity or storage", async () => {
    const p = await mount();
    assert.match(p.text("[data-module-reflection]"), /Your answers stay on this device and are not saved\./);
    const boxes = p.qa("[data-module-answer]");
    assert.equal(boxes.length, 2);
    boxes.forEach((b) => {
      assert.equal(b.tagName, "TEXTAREA");
      assert.equal(b.hasAttribute("name"), false);
      assert.equal(b.closest("form"), null);
      assert.ok(p.q('label[for="' + b.getAttribute("id") + '"]'));
    });
    boxes[0].value = SECRET_ANSWER;
    p.q("[data-module-copy]").click();
    await tick();
    assert.equal(p.clipboard.length, 1);
    assert.ok(p.clipboard[0].includes(SECRET_ANSWER));
    assert.ok(p.clipboard[0].includes("zz question one?"));
    assert.match(p.text("[data-module-reflection-status]"), /only on this device/);

    p.q("[data-module-print]").click();
    assert.equal(p.printed.length, 1);
    assert.ok(p.printed[0].text.includes(SECRET_ANSWER));
    assert.equal(p.printed[0].hidden, false);
    assert.equal(p.printed[0].printing, "true");
    assert.equal(p.q("[data-module-print-sheet]").textContent, "");
    assert.equal(p.q("[data-module-print-sheet]").hidden, true);
    assert.equal(p.q("body").hasAttribute("data-printing-reflection"), false);

    p.q("[data-module-complete]").click();
    p.q("[data-module-save]").click();
    await tick();
    assert.doesNotMatch(JSON.stringify(p.activityCalls), /zz private answer/);
    assert.deepEqual(p.storage, []);
    assert.deepEqual(p.fetches, []);
    assert.doesNotMatch(JSON.stringify(p.requests), /zz private answer/);
  });

  test("copy with no answers or no clipboard explains itself instead of failing silently", async () => {
    const p = await mount();
    p.q("[data-module-copy]").click();
    await tick();
    assert.equal(p.clipboard.length, 0);
    assert.match(p.text("[data-module-reflection-status]"), /no answers to copy/);
    const n = await mount({ noClipboard: true });
    n.qa("[data-module-answer]")[0].value = "zz";
    n.q("[data-module-copy]").click();
    await tick();
    assert.match(n.text("[data-module-reflection-status]"), /Copy is not available/);
  });

  test("a language change re-renders without clearing typed answers or reloading the video", async () => {
    const p = await mount();
    const frame = p.q("[data-module-video] iframe");
    p.qa("[data-module-answer]")[1].value = "zz kept";
    p.doc.documentElement.setAttribute("lang", "hi");
    p.observers.forEach((o) => o.fn());
    assert.equal(p.qa("[data-module-answer]")[1].value, "zz kept");
    assert.equal(p.q("[data-module-video] iframe"), frame);
    assert.equal(p.text("[data-module-domain]"), "मानव को समझना");
  });

  test("opening records once; complete and un-complete toggle with aria-pressed and a confirmation line", async () => {
    const p = await mount();
    assert.deepEqual(p.activityCalls, [["open", "zz-lib-understanding"]]);
    const complete = p.q("[data-module-complete]");
    assert.equal(complete.getAttribute("aria-pressed"), "false");
    assert.equal(complete.textContent, "Mark as completed");
    assert.match(p.text("[data-module-progress-line]"), /not marked as completed/);

    complete.click();
    await tick();
    assert.equal(complete.getAttribute("aria-pressed"), "true");
    assert.equal(complete.textContent, "Mark as not completed");
    assert.match(p.text("[data-module-status]"), /Marked as completed/);
    assert.match(p.text("[data-module-progress-line]"), /You marked this module as completed/);

    complete.click();
    await tick();
    assert.equal(complete.getAttribute("aria-pressed"), "false");
    assert.match(p.text("[data-module-status]"), /Marked as not completed/);
    assert.deepEqual(
      p.activityCalls.map((c) => c[0]),
      ["open", "complete", "uncomplete"]
    );
  });

  test("save toggles with aria-pressed; a failed change says so and keeps the old state", async () => {
    const p = await mount();
    const save = p.q("[data-module-save]");
    save.click();
    await tick();
    assert.equal(save.getAttribute("aria-pressed"), "true");
    assert.match(p.text("[data-module-status]"), /Saved to your library/);
    save.click();
    await tick();
    assert.equal(save.getAttribute("aria-pressed"), "false");
    assert.deepEqual(plain(p.activityCalls.slice(1)), [
      ["save", { item_kind: "learning_item", item_key: "zz-lib-understanding" }],
      ["unsave", { item_kind: "learning_item", item_key: "zz-lib-understanding" }]
    ]);

    const f = await mount({ complete: () => ({ ok: false, status: 500, data: { ok: false, error: "unavailable" } }) });
    f.q("[data-module-complete]").click();
    await tick();
    assert.equal(f.q("[data-module-complete]").getAttribute("aria-pressed"), "false");
    assert.match(f.text("[data-module-status]"), /could not be saved/);
  });

  test("starts from the member's saved and completed state", async () => {
    const p = await mount({ module: () => payload({}, { member: { saved: true, progress: "completed", last_viewed_at: "2026-12-10T00:00:00Z" } }) });
    assert.equal(p.q("[data-module-save]").getAttribute("aria-pressed"), "true");
    assert.equal(p.q("[data-module-complete]").getAttribute("aria-pressed"), "true");
  });

  test("404 shows not found with a link to the library", async () => {
    const p = await mount({ module: () => ({ ok: false, status: 404, data: { ok: false, error: "not_found" } }) });
    assert.equal(p.visible("[data-module-not-found]"), true);
    assert.equal(p.visible("[data-module-content]"), false);
    assert.ok(p.q("[data-module-not-found] a[href=\"/app/learn/\"]"));
    assert.deepEqual(p.activityCalls, []);
  });

  test("401 sends the member to sign in and back to this module", async () => {
    const p = await mount({ module: () => ({ ok: false, status: 401, data: { ok: false, error: "unauthorized" } }) });
    assert.deepEqual(p.replaced, ["/app/login/index.html?return=" + encodeURIComponent("/app/learn/module/?m=zz-lib-understanding")]);
  });

  test("an error shows Try again, which loads again", async () => {
    const p = await mount({ responses: [{ ok: false, status: 500, data: { ok: false, error: "unavailable" } }, payload()] });
    assert.equal(p.visible("[data-module-error]"), true);
    p.q("[data-module-retry]").click();
    await tick();
    assert.equal(p.requests.length, 2);
    assert.equal(p.visible("[data-module-content]"), true);
    assert.equal(p.visible("[data-module-error]"), false);
  });

  test("a missing or malformed slug shows not found without calling the API", async () => {
    for (const search of ["", "?m=", "?m=../../etc", "?m=" + "a".repeat(81)]) {
      const p = await mount({ search });
      assert.deepEqual(p.requests, [], search);
      assert.equal(p.visible("[data-module-not-found]"), true, search);
    }
  });
});

describe("module page file and routing", () => {
  test("static page: noindex, every key in en and hi, DRAFT copy flagged for review", () => {
    assert.match(MODULE_HTML, /<meta name="robots" content="noindex,nofollow">/);
    assert.match(MODULE_HTML, /<script src="\/js\/learn-module\.js[^"]*" defer><\/script>/);
    const en = JSON.parse(fs.readFileSync(path.join(root, "app/i18n/en.json"), "utf8"));
    const hi = JSON.parse(fs.readFileSync(path.join(root, "app/i18n/hi.json"), "utf8"));
    const keys = [...new Set([...MODULE_HTML.matchAll(/data-i18n(?:-aria)?="(learnModule\.[A-Za-z0-9_.]+)"/g)].map((m) => m[1]))];
    assert.ok(keys.length > 40);
    keys.forEach((k) => {
      assert.ok(en[k], "en " + k);
      assert.ok(hi[k], "hi " + k);
    });
    const review = fs.readFileSync(path.join(root, "app/i18n/HI-REVIEW.md"), "utf8");
    ["learnModule.perspectiveNote", "learnModule.generalNote"].forEach((k) => assert.match(review, new RegExp(k.replace(".", "\\.") + "[^\\n]*DRAFT COPY")));
    assert.match(en["learnModule.generalNote"], /not medical, psychological or financial advice/);
  });

  test("/app/learn/module/?m= is served as the static file, with no rewrite", () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    const url = new URL("https://example.org/app/learn/module/?m=zz-lib-understanding");
    const hits = (vercel.rewrites || []).filter((r) => {
      const re = new RegExp("^" + r.source.replace(/:[a-z]+\*/gi, ".*").replace(/:[a-z]+/gi, "[^/]+") + "$");
      return re.test(url.pathname) || re.test(url.pathname.replace(/\/$/, ""));
    });
    assert.deepEqual(hits, []);
    assert.ok(fs.existsSync(path.join(root, "app/learn/module/index.html")));
  });

  test("vercel.json has no CSP that would need changing and no buildCommand", () => {
    const raw = fs.readFileSync(path.join(root, "vercel.json"), "utf8");
    assert.doesNotMatch(raw, /Content-Security-Policy/i);
    assert.equal("buildCommand" in JSON.parse(raw), false);
  });
});

describe("module page: Part of pathway links (Part 7 Step 9)", () => {
  test("lists each pathway as a text link to /app/learn/pathway/?p=; bad slugs are skipped", async () => {
    const p = await mount({
      module: () =>
        payload(null, {
          pathways: [
            { slug: "zz-calm-mind-pathway", title: "<b>zz Calm Mind</b>", language: "en", href: "javascript:alert(1)" },
            { slug: "zz-hindi-path", title: "zz हिंदी पथ", language: "hi" },
            { slug: "Bad Slug!", title: "zz bad" }
          ]
        })
    });
    assert.equal(p.visible("[data-module-partof]"), true);
    const links = p.qa("[data-module-partof-links] a");
    assert.deepEqual(
      links.map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("lang")]),
      [
        ["<b>zz Calm Mind</b>", "/app/learn/pathway/?p=zz-calm-mind-pathway", "en"],
        ["zz हिंदी पथ", "/app/learn/pathway/?p=zz-hindi-path", "hi"]
      ]
    );
    assert.deepEqual(p.doc.innerHTMLWrites, []);
  });

  test("no pathways keeps the line hidden", async () => {
    const p = await mount({ module: () => payload(null, { pathways: [] }) });
    assert.equal(p.visible("[data-module-partof]"), false);
    const q = await mount();
    assert.equal(q.visible("[data-module-partof]"), false);
  });
});
