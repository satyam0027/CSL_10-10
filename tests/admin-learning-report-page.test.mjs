/**
 * Part 7 Step 10 — /app/admin/learning-report/ run in a vm against a fake DOM
 * built from the real HTML. CSLAuthApi calls go through the real /api/admin
 * catch-all (real session, MFA, permissions) over the memory store.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildDocument, makeEvent, tick } from "./helpers/fake-dom.mjs";
import { httpHarness } from "./helpers/admin-http.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HTML = fs.readFileSync(path.join(root, "app/admin/learning-report/index.html"), "utf8");
const SRC = fs.readFileSync(path.join(root, "js/admin-learning-report.js"), "utf8");
const AUTH_SRC = fs.readFileSync(path.join(root, "js/auth-api.js"), "utf8");
const page = require("../js/admin-learning-report.js");
const analytics = require("../api/_lib/learning-analytics-service.js");

const HOSTILE = "<img src=x onerror=alert(1)>";
const MONTHS = analytics.reportMonths();

function bridge(h, token, opts) {
  const o = opts || {};
  const sent = [];
  const call = (month, format) => {
    const query = { path: ["modules"], view: "report" };
    if (month) query.month = month;
    if (format) query.format = format;
    const search = new URLSearchParams(Object.entries(query).filter(([k]) => k !== "path")).toString();
    return h.call({ method: "GET", token, url: "/api/admin/modules?" + search, query });
  };
  return {
    sent,
    exports: [],
    getMe: async () => o.me || { ok: true, status: 200, data: { ok: true, signed_in: true, mfa_required: true, mfa_verified: true } },
    async adminLearningReportGet(month) {
      sent.push(["GET", month]);
      const r = await call(month);
      return { ok: r.status < 400, status: r.status, data: r.body || {} };
    },
    async adminLearningReportCsv(month) {
      sent.push(["CSV", month]);
      const r = await call(month, "csv");
      this.exports.push({ status: r.status, raw: r.raw, headers: r.headers });
      return r.status < 400 ? { ok: true, status: r.status } : { ok: false, status: r.status, error: (r.body && r.body.error) || "csv_failed" };
    }
  };
}

async function mountPage(api) {
  const doc = buildDocument(HTML);
  const context = {
    document: doc,
    CSLAuthApi: api,
    console: { log() {}, info() {}, warn() {}, error() {} },
    Promise,
    fetch: () => {
      throw new Error("no direct fetch expected");
    }
  };
  vm.runInNewContext(SRC, context, { filename: "admin-learning-report.js" });
  await tick(60);
  const q = (sel) => doc.querySelector(sel);
  return { doc, q, qa: (sel) => doc.querySelectorAll(sel), text: (sel) => q(sel).textContent, settle: () => tick(60) };
}

async function seed(store) {
  const domain = (await store.listKnowledgeDomains())[0];
  const mod = await store.createModule({
    slug: "zz-page-901",
    title: HOSTILE,
    language: "en",
    knowledge_domain_id: domain.id,
    sequence_number: 901,
    module_code: "CSL-KM-901",
    estimated_minutes: 15
  });
  await store.updateModule(mod.id, { publication_status: "published", knowledge_types: ["ancient_wisdom"] });
  const a = crypto.createHash("sha256").update("zz-page-a").digest("hex").slice(0, 32);
  for (const name of ["module_start", "module_complete", "module_saved"]) {
    await store.insertLearningAnalyticsEvent({ event_name: name, learning_item_id: mod.id, anon_id: a, event_date: MONTHS[0] + "-02" });
  }
  return mod;
}

describe("admin learning report page", () => {
  test("staff with MFA: eight tiles, the small-counts note, twelve months, breakdowns and top tables, all as text", async () => {
    const h = await httpHarness();
    await seed(h.store);
    const staff = await h.user("zz-staff.page.report@curesoullife.test", "staff", true);
    const api = bridge(h, staff.token);
    const p = await mountPage(api);
    assert.equal(p.q("[data-admin-console]").hidden, false);
    assert.equal(p.q("[data-forbidden]").hidden, true);
    const tiles = p.qa("[data-report-tiles] li");
    assert.equal(tiles.length, 8);
    const pairs = tiles.map((li) => li.children.map((c) => c.textContent));
    assert.deepEqual(pairs[0], ["Published modules (now)", "1"]);
    assert.deepEqual(pairs[4], ["Estimated learning minutes (ESTIMATED)", "15"]);
    assert.deepEqual(pairs.map((x) => x[0]), page.TILES.map((t) => t[1]));
    assert.equal(p.text("[data-report-note]"), "Small counts come from very few members. Treat them as indicative.");
    assert.match(p.text("[data-report-rates]"), /Completion rate \(completed \/ started\): 100%/);
    const options = p.qa("[data-report-month] option");
    assert.equal(options.length, 12);
    assert.deepEqual(options.map((o) => o.value), MONTHS);
    assert.equal(p.q("[data-report-month]").value, MONTHS[0]);
    assert.equal(p.q('[data-report-section="by_knowledge_type"]').hidden, false);
    assert.equal(p.q('[data-breakdown="by_knowledge_type"]').children[0].children[0].textContent, "Ancient wisdom");
    const topTitle = p.q('[data-top="top_by_starts"]').children[0].children[1];
    assert.equal(topTitle.textContent, HOSTILE, "a hostile title is shown as text");
    assert.equal(topTitle.children.length, 0, "and never parsed into elements");
    assert.equal(p.q("[data-report-empty]").hidden, true);
    assert.match(p.text("[data-admin-status]"), /^Showing /);
  });

  test("changing the month reloads that month; an empty month hides the tables and says so", async () => {
    const h = await httpHarness();
    await seed(h.store);
    const staff = await h.user("zz-staff.month.page@curesoullife.test", "staff", true);
    const api = bridge(h, staff.token);
    const p = await mountPage(api);
    const select = p.q("[data-report-month]");
    select.value = MONTHS[3];
    select.dispatchEvent(makeEvent("change"));
    await p.settle();
    assert.deepEqual(api.sent.map((s) => s[1]), ["", MONTHS[3]]);
    assert.equal(select.value, MONTHS[3]);
    assert.equal(p.q("[data-report-empty]").hidden, false);
    assert.equal(p.q('[data-report-section="by_domain"]').hidden, true);
    assert.equal(p.q('[data-report-section="top_by_starts"]').hidden, true);
    assert.equal(p.qa("[data-report-tiles] li")[1].children[1].textContent, "0");
  });

  test("Download CSV asks for the shown month and the server answers with the note and an audit row", async () => {
    const h = await httpHarness();
    await seed(h.store);
    const staff = await h.user("zz-staff.csv.page@curesoullife.test", "staff", true);
    const api = bridge(h, staff.token);
    const p = await mountPage(api);
    p.q("[data-report-csv]").dispatchEvent(makeEvent("click"));
    await p.settle();
    assert.deepEqual(api.sent[api.sent.length - 1], ["CSV", MONTHS[0]]);
    assert.equal(api.exports.length, 1);
    assert.equal(api.exports[0].status, 200);
    assert.match(api.exports[0].raw, /Note,Small counts come from very few members\. Treat them as indicative\./);
    assert.equal(p.text("[data-admin-status]"), "CSV downloaded.");
    assert.equal(Array.from(h.store._auditLogs.values()).filter((a) => a.action === "learning_report_export").length, 1);
  });

  test("a member sees the no-access message and nothing from the report", async () => {
    const h = await httpHarness();
    await seed(h.store);
    const member = await h.user("zz-member.page.report@curesoullife.test", null, false);
    const p = await mountPage(bridge(h, member.token));
    assert.equal(p.q("[data-forbidden]").hidden, false);
    assert.equal(p.q("[data-admin-console]").hidden, true);
    assert.equal(p.qa("[data-report-tiles] li").length, 0);
  });

  test("signed out shows the sign-in gate; staff without MFA sees the MFA box", async () => {
    const h = await httpHarness();
    const out = await mountPage(bridge(h, null, { me: { ok: true, status: 200, data: { ok: true, signed_in: false } } }));
    assert.equal(out.q("[data-admin-gate]").hidden, false);
    assert.equal(out.q("[data-admin-console]").hidden, true);
    const mfa = await mountPage(bridge(h, null, { me: { ok: true, status: 200, data: { ok: true, signed_in: true, mfa_required: true, mfa_verified: false } } }));
    assert.equal(mfa.q("[data-admin-mfa]").hidden, false);
    assert.equal(mfa.q("[data-admin-console]").hidden, true);
  });

  test("helpers: month labels, the 12-month list and the completion rate wording", () => {
    assert.equal(page.monthLabel("2026-12"), "December 2026");
    assert.equal(page.monthLabel("bad"), "bad");
    assert.deepEqual(page.lastMonths(Date.UTC(2026, 0, 15)).slice(0, 3), ["2026-01", "2025-12", "2025-11"]);
    assert.deepEqual(page.lastMonths(), MONTHS, "the page and the server offer the same months");
    assert.equal(page.percent(0.667), "66.7%");
    assert.equal(page.percent(null), "not available (no modules started)");
  });

  test("the page is noindex, loads only first-party scripts, has no inline handlers, and the script never uses innerHTML, alert or confirm", () => {
    assert.match(HTML, /<meta name="robots" content="noindex,nofollow">/);
    assert.doesNotMatch(HTML, /\son[a-z]+=/i);
    assert.doesNotMatch(HTML, /<script src="https?:/);
    assert.doesNotMatch(HTML, /googletagmanager|gtag|dataLayer/);
    assert.match(HTML, /<p class="app-note" data-report-note>Small counts come from very few members\. Treat them as indicative\.<\/p>/);
    assert.match(HTML, /ESTIMATED|Estimated learning minutes/);
    assert.doesNotMatch(SRC, /\.innerHTML\s*=|insertAdjacentHTML\(|outerHTML|\balert\(|\bconfirm\(|document\.write/);
  });

  test("auth-api has the two report helpers on the existing /api/admin/modules address", () => {
    assert.match(AUTH_SRC, /adminLearningReportGet/);
    assert.match(AUTH_SRC, /adminLearningReportCsv/);
    assert.match(AUTH_SRC, /\/api\/admin\/modules\?view=report/);
  });
});
