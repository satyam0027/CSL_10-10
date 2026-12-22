/**
 * Part 7 Step 6 — /app/progress/ (My Progress) with modules: "X of N modules
 * completed", Learning history, Recently viewed and Saved with Remove. Run in
 * a vm against a fake DOM built from the real generated HTML.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildDocument, tick } from "./helpers/fake-dom.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HTML = fs.readFileSync(path.join(root, "app/progress/index.html"), "utf8");
const SRC = fs.readFileSync(path.join(root, "js/progress-page.js"), "utf8");
const HOME_HTML = fs.readFileSync(path.join(root, "app/index.html"), "utf8");
const APP_SRC = fs.readFileSync(path.join(root, "app/js/app.js"), "utf8");

const HOSTILE = "<img src=x onerror=alert(1)>";
const MODULE_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const GONE_ID = "aaaaaaaa-0000-4000-8000-000000000002";

function ok(data) {
  return { ok: true, status: 200, data: Object.assign({ ok: true }, data) };
}

function responses(over) {
  const o = over || {};
  return {
    progress: ok({
      completion_percent: 90,
      ranges: {
        "7d": { active_days: 1, practice_minutes: 5, completed_practices: 0, learning_modules: 1, check_ins: 0 },
        "30d": { active_days: 2, practice_minutes: 9, completed_practices: 1, learning_modules: 1, check_ins: 0 },
        all: { active_days: 3, practice_minutes: 12, completed_practices: 1, learning_modules: 2, check_ins: 0 }
      },
      modules: "modules" in o ? o.modules : { completed: 2, published: 4 },
      note: "Private to you. No health score and no public leaderboard."
    }),
    history: ok({
      history: [],
      learning: "learning" in o
        ? o.learning
        : [
            { slug: "zz-lib-hindi", title: "zz हिंदी मॉड्यूल", href: "/app/learn/module/?m=zz-lib-hindi", language: "hi", activity: "opened", at: "2026-12-03T00:00:00.000Z" },
            { slug: "zz-lib-main", title: "zz Main", href: "/app/learn/module/?m=zz-lib-main", language: "en", activity: "completed", at: "2026-12-02T00:00:00.000Z" }
          ]
    }),
    recent: ok({
      recent: [
        { item_kind: "learning_item", item_id: MODULE_ID, item_key: "zz-lib-main", title: HOSTILE, language: "en", href: "javascript:alert(1)", viewed_at: "2026-12-03T00:00:00.000Z" }
      ]
    }),
    saved: ok({
      saved: "saved" in o
        ? o.saved
        : [
            {
              item_kind: "learning_item",
              item_id: MODULE_ID,
              available: true,
              slug: "zz-lib-main",
              title: "zz Main",
              href: "/app/learn/module/?m=zz-lib-main",
              knowledge_domain: { slug: "understanding-the-human-being", title_en: "Understanding the Human Being", title_hi: "मानव को समझना" },
              estimated_minutes: 8,
              language: "en",
              progress: "in_progress",
              saved_at: "2026-12-01T00:00:00.000Z"
            },
            { item_kind: "learning_item", item_id: GONE_ID, available: false, saved_at: "2026-11-30T00:00:00.000Z" }
          ]
    })
  };
}

async function mount(opts) {
  const o = opts || {};
  const doc = buildDocument(HTML);
  if (o.before) o.before(doc);
  const data = responses(o.over);
  const unsaves = [];
  const replaced = [];
  const activity = {
    get: async (view) => data[view],
    unsaveItem: async (p) => {
      unsaves.push(p);
      return o.unsave ? o.unsave(p) : { ok: true, status: 200, data: { ok: true } };
    }
  };
  const win = {
    CSLMemberActivity: activity,
    location: {
      replace(url) {
        replaced.push(url);
      }
    },
    addEventListener() {}
  };
  const alerts = [];
  const context = {
    document: doc,
    window: win,
    console,
    Promise,
    alert: (m) => alerts.push(m),
    confirm: (m) => alerts.push(m)
  };
  vm.runInNewContext(SRC, context, { filename: "progress-page.js" });
  await tick();
  const q = (sel) => doc.querySelector(sel);
  return { doc, q, qa: (sel) => doc.querySelectorAll(sel), unsaves, replaced, alerts };
}

function savedRows(page) {
  return page.qa("[data-progress-saved] li");
}

describe("My Progress page with modules", () => {
  test("X of N modules completed with a bar; the metric label says Modules completed", async () => {
    const page = await mount();
    const section = page.q("[data-progress-modules]");
    assert.equal(section.hidden, false);
    assert.equal(page.q("[data-progress-modules-line]").textContent, "2 of 4 modules completed");
    assert.equal(page.q("[data-progress-modules-bar]").style.width, "50%");
    assert.equal(page.q("[data-metric-learning-modules]").textContent, "1", "7 days by default");
    assert.match(HTML, /data-i18n="progress.learningModules">Modules completed</);
    assert.doesNotMatch(HTML, /of 60/);
  });

  test("the modules block is hidden when nothing is published or the count could not be read", async () => {
    for (const modules of [{ completed: 0, published: 0 }, null]) {
      const page = await mount({ over: { modules } });
      assert.equal(page.q("[data-progress-modules]").hidden, true, JSON.stringify(modules));
    }
  });

  test("Learning history shows Opened / Completed with a date, linked, with the content language", async () => {
    const page = await mount();
    const items = page.qa("[data-progress-learning-history] li");
    assert.equal(items.length, 2);
    const first = items[0];
    assert.equal(first.querySelector("a").getAttribute("href"), "/app/learn/module/?m=zz-lib-hindi");
    assert.equal(first.querySelector("a").getAttribute("lang"), "hi");
    assert.equal(first.querySelector("a").textContent, "zz हिंदी मॉड्यूल");
    assert.match(first.querySelector("[data-activity]").textContent, /^Opened · /);
    assert.equal(items[1].querySelector("[data-activity]").getAttribute("data-activity"), "completed");
    assert.match(items[1].querySelector("[data-activity]").textContent, /^Completed · /);
  });

  test("an empty learning history shows a note", async () => {
    const page = await mount({ over: { learning: [] } });
    assert.match(page.q("[data-progress-learning-history]").textContent, /No learning history yet/);
  });

  test("Recently viewed: a bad href falls back to the library and a hostile title stays text", async () => {
    const page = await mount();
    const link = page.q("[data-progress-recent] a");
    assert.equal(link.getAttribute("href"), "/app/learn/");
    assert.equal(link.textContent, HOSTILE);
    assert.deepEqual(page.doc.innerHTMLWrites, []);
  });

  test("Saved: a module shows its link, domain, minutes, language, progress badge and a 44px Remove", async () => {
    const page = await mount();
    const row = savedRows(page)[0];
    assert.equal(row.querySelector("a").getAttribute("href"), "/app/learn/module/?m=zz-lib-main");
    assert.equal(row.querySelector("a").textContent, "zz Main");
    assert.equal(row.querySelector(".app-home-meta").textContent, "Understanding the Human Being · 8 min · English");
    const badge = row.querySelector(".app-saved-badge");
    assert.equal(badge.textContent, "In progress");
    assert.equal(badge.getAttribute("data-progress"), "in_progress");
    const btn = row.querySelector("button");
    assert.equal(btn.textContent, "Remove");
    assert.equal(btn.getAttribute("aria-label"), "Remove zz Main from saved");
    assert.ok(btn.className.includes("app-saved-remove"));
  });

  test("Saved: an unavailable module shows only the neutral label and Remove", async () => {
    const page = await mount();
    const row = savedRows(page)[1];
    assert.equal(row.children.length, 2);
    assert.equal(row.children[0].textContent, "No longer available");
    assert.equal(row.children[1].tagName, "BUTTON");
    assert.equal(row.children[1].getAttribute("aria-label"), "Remove this unavailable item from saved");
    assert.equal(row.querySelector("a"), null);
    assert.equal(row.textContent, "No longer availableRemove");
  });

  test("Remove calls the existing unsave path, removes the row, announces it and keeps focus in Saved", async () => {
    const page = await mount();
    savedRows(page)[1].querySelector("button").click();
    await tick();
    assert.deepEqual(JSON.parse(JSON.stringify(page.unsaves)), [{ item_kind: "learning_item", item_id: GONE_ID }]);
    assert.equal(savedRows(page).length, 1);
    assert.equal(page.q("[data-progress-saved-status]").textContent, "Removed from saved.");
    assert.equal(page.doc.activeElement, page.q('[id="progress-saved-title"]'));
    assert.deepEqual(page.alerts, []);
  });

  test("a failed Remove keeps the row, re-enables the button and says so; 401 goes to sign in", async () => {
    const page = await mount({ unsave: () => ({ ok: false, status: 500, data: { ok: false } }) });
    const btn = savedRows(page)[0].querySelector("button");
    btn.click();
    await tick();
    assert.equal(savedRows(page).length, 2);
    assert.equal(btn.disabled, false);
    assert.equal(page.q("[data-progress-saved-status]").textContent, "That could not be removed. Please try again.");

    const signedOut = await mount({ unsave: () => ({ ok: false, status: 401, data: { ok: false } }) });
    savedRows(signedOut)[0].querySelector("button").click();
    await tick();
    assert.deepEqual(signedOut.replaced, ["/app/login/index.html?return=%2Fapp%2Fprogress%2F"]);
  });

  test("Hindi: labels come from the translated page strings and the domain uses its Hindi title", async () => {
    const hi = JSON.parse(fs.readFileSync(path.join(root, "app/i18n/hi.json"), "utf8"));
    const page = await mount({
      before(doc) {
        doc.documentElement.setAttribute("lang", "hi");
        doc.querySelectorAll("[data-progress-i18n] [data-i18n]").forEach((el) => {
          const key = el.getAttribute("data-i18n");
          if (hi[key]) el.textContent = hi[key];
        });
      }
    });
    assert.equal(page.q("[data-progress-modules-line]").textContent, "4 में से 2 मॉड्यूल पूर्ण");
    assert.equal(savedRows(page)[1].children[0].textContent, "अब उपलब्ध नहीं");
    assert.equal(savedRows(page)[0].querySelector(".app-home-meta").textContent, "मानव को समझना · 8 मिनट · अंग्रेज़ी");
    assert.equal(savedRows(page)[0].querySelector(".app-saved-badge").textContent, "जारी");
    assert.match(page.qa("[data-progress-learning-history] [data-activity]")[0].textContent, /^खोला गया · /);
  });

  test("no innerHTML, alert or confirm in the page script", () => {
    assert.doesNotMatch(SRC, /innerHTML|insertAdjacentHTML|alert\(|confirm\(/);
  });
});

describe("Home Continue learning card markup", () => {
  test("the card exists, starts hidden and has the three states", () => {
    assert.match(HOME_HTML, /data-home-section="continue_learning"[^>]*hidden/);
    for (const mode of ["continue", "start", "all_done"]) {
      assert.match(HOME_HTML, new RegExp('data-home-learning-heading="' + mode + '"'));
      assert.match(HOME_HTML, new RegExp('data-home-learning-cta="' + mode + '"'));
    }
  });

  test("app.js fills the card with textContent and only accepts a module page link", () => {
    const start = APP_SRC.indexOf("sections.continue_learning");
    const block = APP_SRC.slice(start, APP_SRC.indexOf("// Today's practice", start));
    assert.ok(start !== -1 && block.length > 0);
    assert.match(block, /textContent/);
    assert.doesNotMatch(block, /innerHTML/);
    assert.match(block, /\^\\\/app\\\/learn\\\/module\\\/\\\?m=\[a-z0-9-\]\+\$/);
    assert.match(block, /continue\|start\|all_done/);
  });
});
