/**
 * Part 7 Step 10 — the monthly learning report: GET /api/admin/modules?view=report
 * through the real admin catch-all (real staff MFA, memory store). Permission
 * before any data (spy store), aggregate counts only, month picker limits, CSV
 * with the small-counts note, an audit row with counts only, Vercel-style routing.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { httpHarness } from "../helpers/admin-http.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const roles = require("../../api/_lib/roles.js");
const analytics = require("../../api/_lib/learning-analytics-service.js");

const REPORT_STORE_METHODS = [
  "learningAnalyticsMonthly",
  "learningAnalyticsMonthlyTotals",
  "listKnowledgeDomains",
  "listPathwaysAdmin",
  "listPathwayItems"
];

const MONTH = analytics.reportMonths()[0];
const day = (d) => MONTH + "-" + String(d).padStart(2, "0");
const anon = (n) => crypto.createHash("sha256").update("zz-anon-" + n).digest("hex").slice(0, 32);

function getReport(h, token, query, url) {
  const q = Object.assign({ path: ["modules"], view: "report" }, query || {});
  const search = new URLSearchParams(Object.entries(q).filter(([k]) => k !== "path")).toString();
  return h.call({ method: "GET", token, url: url || "/api/admin/modules?" + search, query: q });
}

async function seedModule(store, seq, extra, status) {
  const domains = await store.listKnowledgeDomains();
  const e = extra || {};
  const row = await store.createModule({
    slug: "zz-rp-" + seq,
    title: "zz Report Module " + seq,
    language: e.language || "en",
    knowledge_domain_id: (e.domain || domains[0]).id,
    sequence_number: seq,
    module_code: "CSL-KM-" + String(seq).padStart(3, "0"),
    estimated_minutes: e.estimated_minutes === undefined ? 10 : e.estimated_minutes
  });
  const patch = { publication_status: status || "published" };
  if (e.knowledge_types) patch.knowledge_types = e.knowledge_types;
  await store.updateModule(row.id, patch);
  return row;
}

async function seedReport(store) {
  const domains = await store.listKnowledgeDomains();
  const m1 = await seedModule(store, 901, { knowledge_types: ["established_science", "practical_exercise"] });
  const m2 = await seedModule(store, 902, { language: "hi", domain: domains[1], estimated_minutes: null });
  const m3 = await seedModule(store, 903, {});
  const pw = await store.createPathway({ slug: "zz-rp-path", title: "zz Report Pathway", language: "en" });
  await store.replacePathwayItems(pw.id, [m1.id]);
  const ev = (name, item, a, d) => store.insertLearningAnalyticsEvent({ event_name: name, learning_item_id: item.id, anon_id: anon(a), event_date: day(d) });
  // Learner 1: starts and completes m1 on day 1, resumes m2 on day 2 (returning).
  await ev("module_start", m1, 1, 1);
  await ev("module_complete", m1, 1, 1);
  await ev("module_start", m2, 1, 1);
  await ev("learning_resume", m2, 1, 2);
  // Learner 2: starts m1, saves it, opens a related practice; completes m2 (no minutes).
  await ev("module_start", m1, 2, 1);
  await ev("module_saved", m1, 2, 1);
  await ev("related_practice_open", m1, 2, 1);
  await ev("module_complete", m2, 2, 1);
  // Last year: never in this month's report.
  await store.insertLearningAnalyticsEvent({ event_name: "module_start", learning_item_id: m3.id, anon_id: anon(3), event_date: "2025-01-15" });
  return { m1, m2, m3, pw, domains };
}

describe("GET /api/admin/modules?view=report — module:review before any data", () => {
  test("signed out 401; member and expert 403; staff without MFA 403 mfa_required; no report data read", async () => {
    const h = await httpHarness({ spy: REPORT_STORE_METHODS });
    const member = await h.user("zz-member.report@curesoullife.test", null, false);
    const expert = await h.user("zz-expert.report@curesoullife.test", "expert", true);
    const staffNoMfa = await h.user("zz-staff.nomfa.report@curesoullife.test", "staff", false);
    for (const q of [{}, { format: "csv" }, { month: MONTH }]) {
      assert.equal((await getReport(h, null, q)).status, 401);
      for (const [token, error] of [[member.token, "forbidden"], [expert.token, "forbidden"], [staffNoMfa.token, "mfa_required"]]) {
        const r = await getReport(h, token, q);
        assert.equal(r.status, 403, JSON.stringify(q));
        assert.equal(r.body.error, error);
        assert.match(String(r.headers["cache-control"]), /no-store/);
      }
    }
    assert.deepEqual(h.calls, [], "no report store method may run before the permission check");
    const exports = Array.from((h.store._auditLogs || new Map()).values()).filter((a) => a.action === "learning_report_export");
    assert.equal(exports.length, 0);
  });

  test("staff with MFA and module:edit but without module:review: 403, nothing read", async () => {
    const h = await httpHarness({ spy: REPORT_STORE_METHODS });
    const staff = await h.user("zz-staff.noreview.report@curesoullife.test", "staff", true);
    const saved = roles.PERMISSIONS["module:review"];
    roles.PERMISSIONS["module:review"] = ["admin"];
    try {
      for (const q of [{}, { format: "csv" }]) {
        const r = await getReport(h, staff.token, q);
        assert.equal(r.status, 403);
        assert.equal(r.body.error, "forbidden");
      }
      assert.deepEqual(h.calls, []);
    } finally {
      roles.PERMISSIONS["module:review"] = saved;
    }
  });

  test("POST cannot reach the report: no CSRF 403, unknown action 400", async () => {
    const h = await httpHarness({ spy: REPORT_STORE_METHODS });
    const staff = await h.user("zz-staff.post.report@curesoullife.test", "staff", true);
    const noCsrf = await h.call({ method: "POST", token: staff.token, url: "/api/admin/modules", query: { path: ["modules"] }, body: { action: "report" }, csrf: false });
    assert.equal(noCsrf.status, 403);
    const unknown = await h.call({ method: "POST", token: staff.token, url: "/api/admin/modules", query: { path: ["modules"] }, body: { action: "report" } });
    assert.equal(unknown.status, 400);
    assert.deepEqual(h.calls, []);
  });
});

describe("the report body: aggregate counts only", () => {
  test("tiles, completion rate, returning and repeat learning, breakdowns and top modules", async () => {
    const h = await httpHarness();
    const { m1, m2 } = await seedReport(h.store);
    const staff = await h.user("zz-staff.body.report@curesoullife.test", "staff", true);
    const r = await getReport(h, staff.token, {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(String(r.headers["cache-control"]), /no-store/);
    const b = r.body;
    assert.equal(b.month, MONTH, "default is the current month");
    assert.deepEqual(b.months, analytics.reportMonths());
    assert.equal(b.months.length, 12);
    assert.equal(b.note, "Small counts come from very few members. Treat them as indicative.");
    assert.match(b.estimate_note, /estimate/i);
    assert.deepEqual(b.tiles, {
      published_modules: 3,
      active_learners: 2,
      modules_started: 3,
      modules_completed: 2,
      estimated_learning_minutes: 10,
      saved_modules: 1,
      returning_learners: 1,
      practice_referrals: 1
    });
    assert.equal(b.completion_rate, 0.667);
    assert.deepEqual(b.repeat_learning, { resume_count: 1, repeat_learners: 1 });
    assert.equal(b.completed_without_minutes, 1);

    assert.deepEqual(b.by_language.map((g) => [g.label, g.start_count, g.complete_count]), [["English", 2, 1], ["Hindi", 1, 1]]);
    assert.equal(b.by_domain.length, 2);
    assert.deepEqual(
      b.by_knowledge_type.map((g) => [g.label, g.start_count]),
      [["Established science", 2], ["Practical exercise", 2], ["No label", 1]],
      "a module with two labels counts under both"
    );
    assert.deepEqual(b.by_pathway.map((g) => [g.label, g.start_count]), [["zz Report Pathway", 2], ["Not in a pathway", 1]]);
    assert.equal(b.by_domain.some((g) => g.start_count + g.complete_count + g.saved_count + g.resume_count + g.practice_open_count === 0), false, "zero-event groups are left out");
    assert.deepEqual(b.top_by_starts.map((m) => [m.module_code, m.start_count]), [["CSL-KM-901", 2], ["CSL-KM-902", 1]]);
    assert.deepEqual(b.top_by_completions.map((m) => m.module_code), ["CSL-KM-901", "CSL-KM-902"]);
    assert.deepEqual(b.modules.map((m) => m.module_code), ["CSL-KM-901", "CSL-KM-902"], "a module with no events this month is left out");
    assert.equal(b.modules[0].learner_count, 2);

    const text = JSON.stringify(b);
    for (let n = 1; n <= 3; n += 1) assert.equal(text.includes(anon(n)), false, "no anonymous id in the report");
    assert.equal(text.includes(staff.id), false);
    assert.equal(/anon_id|user_id|email|display_name|learning_item_id/.test(text), false);
    assert.ok(m1 && m2);
  });

  test("an empty month returns zero tiles and empty lists, not an error", async () => {
    const h = await httpHarness();
    await seedReport(h.store);
    const staff = await h.user("zz-staff.empty.report@curesoullife.test", "staff", true);
    const r = await getReport(h, staff.token, { month: analytics.reportMonths()[11] });
    assert.equal(r.status, 200);
    assert.equal(r.body.tiles.active_learners, 0);
    assert.equal(r.body.tiles.published_modules, 3);
    assert.equal(r.body.completion_rate, null);
    assert.deepEqual(r.body.modules, []);
    assert.deepEqual(r.body.by_domain, []);
  });

  test("month must be one of the last 12 months in YYYY-MM form; 422 otherwise and nothing is read", async () => {
    const h = await httpHarness({ spy: REPORT_STORE_METHODS });
    const staff = await h.user("zz-staff.month.report@curesoullife.test", "staff", true);
    const months = analytics.reportMonths();
    const [y, m] = months[11].split("-").map(Number);
    const tooOld = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
    const [cy, cm] = months[0].split("-").map(Number);
    const future = new Date(Date.UTC(cy, cm, 1)).toISOString().slice(0, 7);
    for (const bad of [tooOld, future, "2026-13", "2026-1", "december", "2026-12-01", "' OR 1=1"]) {
      h.calls.length = 0;
      const r = await getReport(h, staff.token, { month: bad });
      assert.equal(r.status, 422, bad);
      assert.equal(r.body.error, "invalid_month");
      assert.deepEqual(h.calls, [], bad);
    }
    for (const ok of months) assert.equal((await getReport(h, staff.token, { month: ok })).status, 200, ok);
  });

  test("a store failure gives a plain error, never database detail", async () => {
    const h = await httpHarness();
    const staff = await h.user("zz-staff.fail.report@curesoullife.test", "staff", true);
    h.store.learningAnalyticsMonthly = async () => {
      throw new Error("learning_analytics_unavailable");
    };
    const r = await getReport(h, staff.token, {});
    assert.ok(r.status >= 500);
    assert.equal(/select|relation|postgres/i.test(r.raw || ""), false);
  });
});

describe("CSV export", () => {
  test("attachment, no-store, the small-counts note, injection-safe cells, and an audit row with counts only", async () => {
    const h = await httpHarness();
    const { m1 } = await seedReport(h.store);
    await h.store.updateModule(m1.id, { title: "=HYPERLINK(\"http://x\")" });
    const staff = await h.user("zz-staff.csv.report@curesoullife.test", "staff", true);
    const r = await getReport(h, staff.token, { format: "csv" });
    assert.equal(r.status, 200);
    assert.match(String(r.headers["content-type"]), /^text\/csv; charset=utf-8/);
    assert.equal(r.headers["content-disposition"], 'attachment; filename="learning-report-' + MONTH + '.csv"');
    assert.match(String(r.headers["cache-control"]), /no-store/);
    const lines = r.raw.split("\r\n");
    assert.equal(lines[0], "Monthly learning report," + MONTH);
    assert.equal(lines[1], "Note,Small counts come from very few members. Treat them as indicative.");
    assert.match(lines[2], /^Note,.*estimate/i);
    assert.ok(lines.includes("Active learners,2"));
    assert.ok(lines.includes("Estimated learning minutes (ESTIMATED),10"));
    assert.ok(lines.includes("Returning learners,1"));
    assert.ok(lines.some((l) => l.startsWith("knowledge_domain,started")));
    assert.ok(lines.some((l) => l.startsWith("pathway,started")));
    assert.ok(r.raw.includes("'=HYPERLINK"), "formula cells are neutralised by csvCell");
    assert.equal(/(^|,)=HYPERLINK/m.test(r.raw), false);
    for (let n = 1; n <= 3; n += 1) assert.equal(r.raw.includes(anon(n)), false);

    const audits = Array.from(h.store._auditLogs.values()).filter((a) => a.action === "learning_report_export");
    assert.equal(audits.length, 1);
    assert.equal(audits[0].actor_user_id, staff.id);
    assert.equal(audits[0].resource_type, "learning_report");
    assert.deepEqual(audits[0].details, { month: MONTH, module_rows: 2, active_learners: 2, modules_started: 3, modules_completed: 2 });
  });

  test("viewing the report on screen writes no audit row", async () => {
    const h = await httpHarness();
    await seedReport(h.store);
    const staff = await h.user("zz-staff.noaudit.report@curesoullife.test", "staff", true);
    await getReport(h, staff.token, {});
    const audits = Array.from((h.store._auditLogs || new Map()).values()).filter((a) => a.action === "learning_report_export");
    assert.equal(audits.length, 0);
  });
});

describe("Vercel-style routing for the report", () => {
  test("one segment after /api/admin: no rewrite captures /api/admin/modules", () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    for (const rw of vercel.rewrites || []) {
      const re = new RegExp("^" + String(rw.source).replace(/:[a-z_]+\*/gi, ".*").replace(/:[a-z_]+/gi, "[^/]+") + "$");
      assert.equal(re.test("/api/admin/modules"), false, rw.source);
    }
    assert.equal("buildCommand" in vercel, false);
  });

  test("original req.url kept; query.path as array, string or absent reaches the report", async () => {
    const h = await httpHarness();
    await seedReport(h.store);
    const staff = await h.user("zz-staff.route.report@curesoullife.test", "staff", true);
    const url = "/api/admin/modules?view=report&month=" + MONTH;
    for (const query of [{ path: ["modules"], view: "report", month: MONTH }, { path: "modules", view: "report", month: MONTH }, { view: "report", month: MONTH }]) {
      const r = await h.call({ method: "GET", token: staff.token, url, query });
      assert.equal(r.status, 200, JSON.stringify(query) + " " + JSON.stringify(r.body));
      assert.equal(r.body.month, MONTH);
    }
  });

  test("function count stays at 9 (limit 12); the report lives in the admin modules route", () => {
    const apiDir = path.join(root, "api");
    const found = [];
    (function walk(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith("_") || entry.name.startsWith(".")) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(m?js|ts)$/.test(entry.name)) found.push(path.relative(apiDir, full).replace(/\\/g, "/"));
      }
    })(apiDir);
    assert.equal(found.length, 9, found.join(", "));
    assert.equal(found.some((f) => /report|learning/.test(f)), false, found.join(", "));
    const catchAll = fs.readFileSync(path.join(root, "api/admin/[...path].js"), "utf8");
    assert.match(catchAll, /modules: require\("\.\.\/_routes\/admin\/modules"\)/);
  });
});
