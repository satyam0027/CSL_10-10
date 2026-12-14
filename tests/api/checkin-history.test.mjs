"use strict";

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { makeDb, VERSION_ID, USER_ID, uuid } from "../helpers/checkin-fake-db.mjs";

const require = createRequire(import.meta.url);
const { createCheckinService } = require("../../api/_lib/checkin-service.js");
const {
  createCheckinHistoryService,
  buildComparison,
  CAPTION
} = require("../../api/_lib/checkin-history.js");
const { DOMAIN_ORDER } = require("../../api/_lib/checkin-result.js");

const OTHER_USER = "44444444-4444-4444-8444-444444444444";
const OTHER_VERSION = "55555555-5555-4555-8555-555555555555";
const NOW = Date.parse("2026-12-12T00:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

function build(db, appEnv) {
  const env = {
    appEnv: appEnv || "test",
    isProduction: appEnv === "production",
    otpPepper: "p",
    sessionSecret: "s"
  };
  const checkin = createCheckinService({ db: db, env: env, catalogCache: new Map() });
  return createCheckinHistoryService({ db: db, checkin: checkin, nowMs: () => NOW });
}

function domainScores(values) {
  const out = {};
  DOMAIN_ORDER.forEach(function (key, i) {
    const v = values[i];
    out[key] =
      v == null
        ? { status: "insufficient" }
        : { status: "scored", score_display: v, band_key: "b" + i, band_label: "Band " + i };
  });
  return out;
}

function addAttempt(db, opts) {
  const id = uuid();
  db.state.attempts.push({
    id: id,
    user_id: opts.userId === undefined ? USER_ID : opts.userId,
    assessment_key: "life_reset",
    status: opts.status || "completed",
    questionnaire_version_id: opts.versionId || VERSION_ID,
    completed_at: opts.completedAt
  });
  if (opts.scores) {
    db.state.scores.push({ attempt_id: id, domain_scores: domainScores(opts.scores) });
  }
  return id;
}

const DAY_ISO = function (daysAgo) {
  return new Date(NOW - daysAgo * DAY).toISOString();
};

// ---- History ---------------------------------------------------------------

test("guests have no history", async () => {
  const db = makeDb();
  addAttempt(db, { userId: null, completedAt: DAY_ISO(1), scores: [1, 2, 3, 4, 5, 6] });
  const res = await build(db).listHistory({ userId: null });
  assert.equal(res.ok, false);
  assert.equal(res.status, 401);
});

test("history lists only this member's completed attempts, newest first", async () => {
  const db = makeDb();
  const old = addAttempt(db, { completedAt: DAY_ISO(60), scores: [9, 8, 7, 6, 5, 4] });
  const recent = addAttempt(db, { completedAt: DAY_ISO(5), scores: [2, 3, 4, 5, 6, 7] });
  addAttempt(db, { status: "in_progress", completedAt: null, scores: null });
  const others = addAttempt(db, { userId: OTHER_USER, completedAt: DAY_ISO(2), scores: [1, 1, 1, 1, 1, 1] });

  const res = await build(db).listHistory({ userId: USER_ID });
  assert.equal(res.ok, true);
  assert.deepEqual(
    res.attempts.map((a) => a.attempt_id),
    [recent, old]
  );
  assert.ok(!res.attempts.some((a) => a.attempt_id === others));
  assert.equal(res.latest_attempt_id, recent);

  const other = await build(db).listHistory({ userId: OTHER_USER });
  assert.deepEqual(
    other.attempts.map((a) => a.attempt_id),
    [others]
  );
});

test("each history row shows six areas with one-decimal scores and band labels", async () => {
  const db = makeDb();
  addAttempt(db, { completedAt: DAY_ISO(3), scores: [4.25, 9, 0, 15, 7.5, null] });
  const res = await build(db).listHistory({ userId: USER_ID });
  const row = res.attempts[0];
  assert.equal(row.domains.length, 6);
  assert.equal(row.domains[0].score_label, "4.3");
  assert.equal(row.domains[1].score_label, "9.0");
  assert.equal(row.domains[0].band_label, "Band 0");
  assert.equal(row.domains[5].status, "insufficient");
  assert.equal(row.domains[5].score_label, null);
  assert.ok(row.completed_label);
  assert.equal(res.caption, CAPTION);
  assert.match(res.caption, /not a rating of health/);
  // History never carries meaning text, templates or scoring rules.
  assert.equal(JSON.stringify(res).includes("meaning"), false);
});

test("history does not hand out an overall score", async () => {
  const db = makeDb();
  addAttempt(db, { completedAt: DAY_ISO(3), scores: [1, 2, 3, 4, 5, 6] });
  const text = JSON.stringify(await build(db).listHistory({ userId: USER_ID }));
  assert.equal(/overall|total/i.test(text), false);
});

// ---- Retake interval -------------------------------------------------------

test("before the interval ends: friendly next date, last result still listed", async () => {
  const db = makeDb(); // retake_interval_days = 30
  const last = addAttempt(db, { completedAt: DAY_ISO(10), scores: [1, 2, 3, 4, 5, 6] });
  const res = await build(db).listHistory({ userId: USER_ID });
  assert.equal(res.retake.can_start_new, false);
  assert.equal(res.retake.retake_interval_days, 30);
  assert.equal(res.retake.next_available_at, new Date(NOW + 20 * DAY).toISOString());
  assert.ok(res.retake.next_available_label);
  assert.equal(res.attempts[0].attempt_id, last);
  assert.equal(res.latest_attempt_id, last);
});

test("after the interval ends a new check-in is allowed", async () => {
  const db = makeDb();
  addAttempt(db, { completedAt: DAY_ISO(31), scores: [1, 2, 3, 4, 5, 6] });
  const res = await build(db).listHistory({ userId: USER_ID });
  assert.equal(res.retake.can_start_new, true);
  assert.equal(res.retake.next_available_at, null);
});

test("interval comes from the setting", async () => {
  const db = makeDb();
  db.state.pricing[0].retake_interval_days = 7;
  addAttempt(db, { completedAt: DAY_ISO(10), scores: [1, 2, 3, 4, 5, 6] });
  const res = await build(db).listHistory({ userId: USER_ID });
  assert.equal(res.retake.retake_interval_days, 7);
  assert.equal(res.retake.can_start_new, true);
});

test("interval 0 is honoured in test mode only", async () => {
  const dbTest = makeDb();
  dbTest.state.pricing[0].retake_interval_days = 0;
  addAttempt(dbTest, { completedAt: DAY_ISO(0), scores: [1, 2, 3, 4, 5, 6] });
  const inTest = await build(dbTest, "test").listHistory({ userId: USER_ID });
  assert.equal(inTest.retake.can_start_new, true);
  assert.equal(inTest.retake.retake_interval_days, 0);

  const dbProd = makeDb();
  dbProd.state.pricing[0].retake_interval_days = 0;
  addAttempt(dbProd, { completedAt: DAY_ISO(0), scores: [1, 2, 3, 4, 5, 6] });
  const inProd = await build(dbProd, "production").listHistory({ userId: USER_ID });
  assert.equal(inProd.retake.can_start_new, false);
  assert.equal(inProd.retake.retake_interval_days, 30);
});

test("the server still refuses a too-early new check-in", async () => {
  const db = makeDb();
  addAttempt(db, { completedAt: DAY_ISO(2), scores: [1, 2, 3, 4, 5, 6] });
  const checkin = createCheckinService({
    db: db,
    env: { appEnv: "production", isProduction: false, otpPepper: "p", sessionSecret: "s" },
    catalogCache: new Map(),
    nowMs: () => NOW
  });
  const started = await checkin.startAttempt({ userId: USER_ID, guestToken: null, locale: "en" });
  assert.equal(started.ok, false);
  assert.ok(
    started.error === "retake_too_early" || started.error === "already_completed",
    "got " + started.error
  );
});

// ---- Compare ---------------------------------------------------------------

test("compare: plain-language direction per area, no overall score", async () => {
  const db = makeDb();
  const a = addAttempt(db, { completedAt: DAY_ISO(60), scores: [9, 3, 6, 6, 8, null] });
  const b = addAttempt(db, { completedAt: DAY_ISO(5), scores: [4, 9, 6.2, 6, 8, 5] });
  const res = await build(db).compareAttempts({ userId: USER_ID, a: b, b: a });
  assert.equal(res.ok, true);
  assert.equal(res.comparable, true);
  // Order is by date, whichever way the two ids were given.
  assert.equal(res.earlier.attempt_id, a);
  assert.equal(res.later.attempt_id, b);
  const byKey = {};
  res.differences.forEach((d) => (byKey[d.domain_key] = d));
  assert.equal(byKey[DOMAIN_ORDER[0]].direction, "fewer");
  assert.match(byKey[DOMAIN_ORDER[0]].text, /reported on fewer days/);
  assert.equal(byKey[DOMAIN_ORDER[1]].direction, "more");
  assert.match(byKey[DOMAIN_ORDER[1]].text, /reported on more days/);
  assert.equal(byKey[DOMAIN_ORDER[2]].direction, "same");
  assert.match(byKey[DOMAIN_ORDER[2]].text, /about the same number of days/);
  assert.equal(byKey[DOMAIN_ORDER[5]].direction, "not_comparable");
  assert.equal(res.differences.length, 6);
  assert.equal(res.caption, CAPTION);
  const text = JSON.stringify(res);
  assert.equal(/overall|total score|improv|worse|better|healthy|diagnos/i.test(text), false);
});

test("compare: different questionnaire versions are not compared, and it says so", async () => {
  const db = makeDb();
  db.state.versions.push({
    id: OTHER_VERSION,
    assessment_key: "life_reset",
    version_code: "part5-v2",
    status: "approved",
    domain_labels_i18n: {}
  });
  const a = addAttempt(db, { completedAt: DAY_ISO(60), scores: [9, 3, 6, 6, 8, 5] });
  const b = addAttempt(db, {
    completedAt: DAY_ISO(5),
    versionId: OTHER_VERSION,
    scores: [4, 9, 6, 6, 8, 5]
  });
  const res = await build(db).compareAttempts({ userId: USER_ID, a: a, b: b });
  assert.equal(res.ok, true);
  assert.equal(res.comparable, false);
  assert.equal(res.reason, "different_versions");
  assert.match(res.message, /different versions of the questions/);
  assert.deepEqual(res.differences, []);
  assert.equal(res.earlier.questions_version, "part5-test");
  assert.equal(res.later.questions_version, "part5-v2");
});

test("compare: guests, other members' attempts and bad ids are refused", async () => {
  const db = makeDb();
  const mine = addAttempt(db, { completedAt: DAY_ISO(60), scores: [1, 2, 3, 4, 5, 6] });
  const mine2 = addAttempt(db, { completedAt: DAY_ISO(5), scores: [1, 2, 3, 4, 5, 6] });
  const theirs = addAttempt(db, { userId: OTHER_USER, completedAt: DAY_ISO(5), scores: [1, 2, 3, 4, 5, 6] });
  const inProgress = addAttempt(db, { status: "in_progress", completedAt: null, scores: null });
  const svc = build(db);

  assert.equal((await svc.compareAttempts({ userId: null, a: mine, b: mine2 })).status, 401);
  const foreign = await svc.compareAttempts({ userId: USER_ID, a: mine, b: theirs });
  assert.equal(foreign.ok, false);
  assert.equal(foreign.status, 404);
  assert.equal((await svc.compareAttempts({ userId: USER_ID, a: mine, b: inProgress })).status, 404);
  assert.equal((await svc.compareAttempts({ userId: USER_ID, a: mine, b: mine })).status, 400);
  assert.equal((await svc.compareAttempts({ userId: USER_ID, a: "nope", b: mine })).status, 400);
});

test("buildComparison treats a small move as 'about the same'", () => {
  const mk = (v) => [{ domain_key: "thinking", name: "Thinking", status: "scored", score_display: v, score_label: v.toFixed(1) }];
  assert.equal(buildComparison(mk(5), mk(5.4))[0].direction, "same");
  assert.equal(buildComparison(mk(5), mk(5.6))[0].direction, "more");
  assert.equal(buildComparison(mk(5), mk(4.4))[0].direction, "fewer");
});

// ---- Report ownership per attempt -----------------------------------------

test("report state belongs to each attempt: old paid report stays, new attempt has none", async () => {
  const db = makeDb();
  const old = addAttempt(db, { completedAt: DAY_ISO(60), scores: [1, 2, 3, 4, 5, 6] });
  const fresh = addAttempt(db, { completedAt: DAY_ISO(1), scores: [1, 2, 3, 4, 5, 6] });
  db.state.reports.push({
    attempt_id: old,
    report_kind: "detailed",
    status: "ready",
    storage_key: "reports/old.pdf",
    unlocked_at: DAY_ISO(59)
  });
  const res = await build(db).listHistory({ userId: USER_ID });
  const byId = {};
  res.attempts.forEach((a) => (byId[a.attempt_id] = a));
  assert.equal(byId[old].report.state, "ready");
  assert.equal(byId[fresh].report.state, "none");
  // The link opens that attempt's own result page (where Download lives).
  assert.equal(byId[old].result_href, "/app/assessment/result/" + old + "/");
  // Storage keys are never sent to the browser.
  assert.equal(JSON.stringify(res).includes("reports/old.pdf"), false);
});

// ---- Routing ---------------------------------------------------------------

test("dispatcher knows history and compare, one segment only", async () => {
  const handler = require("../../api/checkin/[...path].js");
  function fakeRes() {
    return {
      statusCode: 0,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      end(body) { this.body = body; }
    };
  }
  const res = fakeRes();
  await handler({ method: "GET", url: "/api/checkin/history/extra", headers: {}, query: {} }, res);
  assert.equal(res.statusCode, 404);
});

// ---- Paid-report warning data (delete confirmation) ------------------------

test("paid_reports lists only check-ins that have a paid report", async () => {
  const db = makeDb();
  const none = addAttempt(db, { completedAt: DAY_ISO(90), scores: [1, 2, 3, 4, 5, 6] });
  const ready = addAttempt(db, { completedAt: DAY_ISO(60), scores: [1, 2, 3, 4, 5, 6] });
  const unlocked = addAttempt(db, { completedAt: DAY_ISO(30), scores: [1, 2, 3, 4, 5, 6] });
  const theirs = addAttempt(db, { userId: OTHER_USER, completedAt: DAY_ISO(20), scores: [1, 2, 3, 4, 5, 6] });
  db.state.reports.push(
    { attempt_id: ready, report_kind: "detailed", status: "ready", storage_key: "k1", unlocked_at: DAY_ISO(59) },
    { attempt_id: unlocked, report_kind: "detailed", status: "pending", storage_key: null, unlocked_at: DAY_ISO(29) },
    { attempt_id: theirs, report_kind: "detailed", status: "ready", storage_key: "k3", unlocked_at: DAY_ISO(19) },
    // a report row that was never paid for does not count
    { attempt_id: none, report_kind: "detailed", status: "pending", storage_key: null, unlocked_at: null }
  );
  const res = await build(db).listHistory({ userId: USER_ID });
  const byId = {};
  res.paid_reports.forEach((p) => (byId[p.attempt_id] = p));
  assert.deepEqual(Object.keys(byId).sort(), [ready, unlocked].sort());
  assert.equal(byId[ready].downloadable, true);
  assert.equal(byId[unlocked].downloadable, false);
  assert.equal(JSON.stringify(res.paid_reports).includes("k1"), false);

  const noReport = makeDb();
  addAttempt(noReport, { completedAt: DAY_ISO(5), scores: [1, 2, 3, 4, 5, 6] });
  assert.deepEqual((await build(noReport).listHistory({ userId: USER_ID })).paid_reports, []);
});
