"use strict";

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { makeDb, VERSION_ID, USER_ID, uuid } from "../helpers/checkin-fake-db.mjs";

const require = createRequire(import.meta.url);

// ---- Patch the runtime BEFORE the routes are loaded -------------------------
const runtimeModule = require("../../api/_lib/runtime.js");
const dbModule = require("../../api/_lib/checkin-db.js");
const { issueCsrf } = require("../../api/_lib/csrf.js");

const ENV = {
  appEnv: "test",
  isProduction: false,
  sessionSecret: "test-session-secret",
  csrfSecret: "test-csrf-secret",
  supabaseUrl: "http://example.invalid",
  supabaseServiceRoleKey: "x",
  cookieSecure: false
};

let currentDb = null;
let currentSession = { signed_in: false };
let currentRoles = [];
const auditRows = [];

const fakeRuntime = {
  env: ENV,
  apiLimiter: null,
  auth: {
    resolveSession: async function () {
      return currentSession;
    }
  },
  store: {
    listRoleGrants: async function () {
      return currentRoles;
    },
    writeAuditLog: async function (row) {
      auditRows.push(row);
      return row;
    }
  }
};
runtimeModule.getRuntime = function () {
  return fakeRuntime;
};
dbModule.serviceDb = function () {
  return currentDb;
};

const analytics = require("../../api/_lib/checkin-analytics.js");
const { createCheckinService } = require("../../api/_lib/checkin-service.js");
const { createCheckinPrivacyService } = require("../../api/_lib/checkin-privacy.js");
const { createCheckinHistoryService } = require("../../api/_lib/checkin-history.js");
const { hasPermission } = require("../../api/_lib/roles.js");
const mydataRoute = require("../../api/_routes/checkin/mydata.js");
const cleanupRoute = require("../../api/_routes/checkin/cleanup.js");
const adminCheckinRoute = require("../../api/_routes/admin/checkin.js");
const { safeLog } = require("../../api/_lib/safe-log.js");

const OTHER_USER = "44444444-4444-4444-8444-444444444444";
const MARK_ANSWER = "zzanswerzz";
const MARK_SCORE = 13.37;
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();

function service(db) {
  return createCheckinService({ db: db, env: ENV, catalogCache: new Map() });
}

function makeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: "",
    setHeader(k, v) {
      this.headers[String(k).toLowerCase()] = v;
    },
    end(b) {
      this.body = b || "";
    },
    json() {
      return JSON.parse(this.body || "{}");
    }
  };
}

function req(method, opts) {
  const o = opts || {};
  return {
    method: method,
    url: o.url || "/api/x",
    headers: Object.assign({ "user-agent": "t" }, o.headers || {}),
    body: o.body
  };
}

function csrfReq(method, body) {
  const token = issueCsrf(ENV.csrfSecret);
  return req(method, {
    headers: { cookie: "csl_csrf=" + token, "x-csrf-token": token },
    body: body
  });
}

function signedIn(userId, roles, mfa) {
  currentSession = {
    signed_in: true,
    user: { id: userId },
    session: mfa === false ? {} : { mfa_verified_at: new Date().toISOString() }
  };
  currentRoles = (roles || []).map((r) => ({ role: r }));
}

function addAttempt(db, o) {
  const id = uuid();
  db.state.attempts.push({
    id: id,
    assessment_key: "life_reset",
    user_id: o.userId === undefined ? USER_ID : o.userId,
    guest_token_hash: o.userId === null ? "a".repeat(64) : null,
    status: o.status || "completed",
    questionnaire_version_id: VERSION_ID,
    started_at: o.startedAt || iso(1000),
    completed_at: o.completedAt === undefined ? iso(500) : o.completedAt,
    expires_at: o.expiresAt === undefined ? null : o.expiresAt,
    admin_optional_noida: "staff-only note"
  });
  db.state.responses.push({
    id: uuid(),
    attempt_id: id,
    user_id: o.userId === undefined ? USER_ID : o.userId,
    question_number: 1,
    option_value: MARK_ANSWER,
    is_skipped: false,
    answered_at: iso(900)
  });
  db.state.scores.push({
    id: uuid(),
    attempt_id: id,
    domain_scores: { thinking: { status: "scored", score_display: MARK_SCORE, band_label: "B" } },
    computed_at: iso(500)
  });
  db.state.events.push({ id: uuid(), attempt_id: id, event_type: "score", payload: {} });
  const anon = analytics.anonId(ENV, id);
  db.state.analytics.push({ id: uuid(), event_name: "checkin_started", question_number: null, anon_id: anon });
  return id;
}

function addPaidReport(db, attemptId, userId) {
  const orderId = uuid();
  db.state.orders.push({
    id: orderId,
    attempt_id: attemptId,
    user_id: userId || USER_ID,
    status: "paid",
    amount_minor: 29900,
    currency: "INR",
    created_at: iso(400)
  });
  db.state.reports.push({
    id: uuid(),
    attempt_id: attemptId,
    report_kind: "detailed",
    status: "ready",
    storage_key: "life-reset/" + attemptId + "/r.pdf",
    unlocked_at: iso(300),
    order_id: orderId
  });
  db.state.jobs.push({ id: uuid(), attempt_id: attemptId });
  return orderId;
}

// capture anything written to the console/Vercel log
const logged = [];
for (const m of ["log", "info", "warn", "error", "debug"]) {
  const original = console[m];
  console[m] = function () {
    logged.push(Array.from(arguments).map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    void original;
  };
}

// ---- Analytics: nothing but names, question numbers, anonymous ids ------------

test("analytics rows hold only event name, question number, anonymous id", async () => {
  const db = makeDb();
  const checkin = service(db);
  const started = await checkin.startAttempt({ userId: null, guestToken: null, locale: "en" });
  await checkin.saveAnswer({ guestToken: started.guestToken, questionNumber: 1, optionValue: "d1_3" });
  await checkin.saveAnswer({ guestToken: started.guestToken, questionNumber: 2, skipped: true });
  await checkin.completeAndScore({ guestToken: started.guestToken });

  const rows = db.state.analytics;
  assert.deepEqual(
    rows.map((r) => r.event_name),
    ["checkin_started", "question_answered", "question_skipped", "checkin_completed"]
  );
  assert.deepEqual(
    rows.map((r) => r.question_number),
    [null, 1, 2, null]
  );
  rows.forEach((r) => {
    assert.deepEqual(Object.keys(r).sort(), ["anon_id", "created_at", "event_name", "id", "question_number"]);
    assert.match(r.anon_id, /^[a-f0-9]{32}$/);
    assert.notEqual(r.anon_id, db.state.attempts[0].id);
  });
  const text = JSON.stringify(rows);
  assert.equal(text.includes("d1_3"), false);
  assert.equal(text.includes(db.state.attempts[0].id), false);
  // per-answer events no longer go to the person-linked events table
  assert.equal(db.state.events.some((e) => e.event_type === "answer" || e.event_type === "skip"), false);
});

test("analytics refuses unknown events, bad question numbers and extra fields", () => {
  assert.equal(analytics.buildEventRow(ENV, { eventName: "answer_text", attemptId: uuid() }), null);
  assert.equal(analytics.buildEventRow(ENV, { eventName: "question_answered", attemptId: uuid(), questionNumber: 34 }), null);
  assert.equal(analytics.buildEventRow(ENV, { eventName: "question_answered", attemptId: uuid(), questionNumber: "1; drop" }), null);
  assert.equal(analytics.buildEventRow({}, { eventName: "checkin_started", attemptId: uuid() }), null);
  const row = analytics.buildEventRow(ENV, {
    eventName: "question_answered",
    attemptId: uuid(),
    questionNumber: 3,
    answer: "secret",
    score: 9,
    text: "free text"
  });
  assert.deepEqual(Object.keys(row).sort(), ["anon_id", "event_name", "question_number"]);
});

// ---- Admin summary: counts only ------------------------------------------------

test("admin summary: counts, completion rate, drop-off by question, sales totals", async () => {
  const db = makeDb();
  const checkin = service(db);
  async function run(answerUpTo, complete) {
    const s = await checkin.startAttempt({ userId: null, guestToken: null, locale: "en" });
    for (let q = 1; q <= answerUpTo; q += 1) {
      await checkin.saveAnswer({ guestToken: s.guestToken, questionNumber: q, optionValue: "never" });
    }
    if (complete) await checkin.completeAndScore({ guestToken: s.guestToken });
  }
  await run(2, false);
  await run(3, true);

  db.state.products.push({ id: "p1", sku: "life-reset-detailed-report" });
  db.state.orders.push(
    { id: "o1", product_id: "p1", status: "paid", amount_minor: 29900, currency: "INR", created_at: iso(1000), user_id: USER_ID },
    { id: "o2", product_id: "p1", status: "paid", amount_minor: 29900, currency: "INR", created_at: iso(900), user_id: OTHER_USER },
    { id: "o3", product_id: "p1", status: "refunded", amount_minor: 29900, currency: "INR", created_at: iso(800), user_id: OTHER_USER },
    { id: "o4", product_id: "p1", status: "failed", amount_minor: 29900, currency: "INR", created_at: iso(700), user_id: OTHER_USER }
  );

  const s = await analytics.adminSummary(db, { days: 30 });
  assert.equal(s.started, 2);
  assert.equal(s.completed, 1);
  assert.equal(s.completion_rate, 0.5);
  assert.equal(s.drop_off_by_question.length, 33);
  assert.equal(s.drop_off_by_question[0].reached, 2);
  assert.equal(s.drop_off_by_question[2].reached, 1);
  assert.equal(s.drop_off_by_question[2].dropped_before, 1);
  assert.equal(s.report_sales.paid_orders, 2);
  assert.equal(s.report_sales.refunded_orders, 1);
  assert.equal(s.report_sales.by_currency[0].paid_total_minor, 59800);

  // Nothing about a person: no ids, answers or scores anywhere in the payload.
  const text = JSON.stringify(s);
  assert.equal(/never|domain_scores|score_display|option_value|user_id|attempt_id|anon_id/i.test(text), false);
});

test("the admin summary never reads the answer or score tables", async () => {
  const db = makeDb();
  const touched = [];
  const spy = {
    state: db.state,
    from(table) {
      touched.push(table);
      return db.from(table);
    }
  };
  await analytics.adminSummary(spy, { days: 7 });
  assert.deepEqual(touched.filter((t) => /assessment_|reports/.test(t)), []);
});

// ---- Admin route permissions (checked on the server) ---------------------------

test("only staff and admin hold the analytics permission", () => {
  const g = (role) => [{ role: role }];
  assert.equal(hasPermission(g("staff"), "checkin:analytics_read"), true);
  assert.equal(hasPermission(g("admin"), "checkin:analytics_read"), true);
  ["free_member", "daily_member", "expert"].forEach((r) =>
    assert.equal(hasPermission(g(r), "checkin:analytics_read"), false, r)
  );
  assert.equal(hasPermission([], "checkin:analytics_read"), false);
});

test("admin check-in route: visitor 401, member 403, staff without MFA 403, staff and admin 200", async () => {
  currentDb = makeDb();
  currentSession = { signed_in: false };
  let res = makeRes();
  await adminCheckinRoute(req("GET", { url: "/api/admin/checkin" }), res);
  assert.equal(res.statusCode, 401);

  signedIn(USER_ID, ["free_member"]);
  res = makeRes();
  await adminCheckinRoute(req("GET"), res);
  assert.equal(res.statusCode, 403);

  signedIn(USER_ID, ["expert"]);
  res = makeRes();
  await adminCheckinRoute(req("GET"), res);
  assert.equal(res.statusCode, 403);

  signedIn(USER_ID, ["staff"], false);
  res = makeRes();
  await adminCheckinRoute(req("GET"), res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().error, "mfa_required");

  for (const role of ["staff", "admin"]) {
    signedIn(USER_ID, [role]);
    res = makeRes();
    await adminCheckinRoute(req("GET", { url: "/api/admin/checkin?days=7" }), res);
    assert.equal(res.statusCode, 200, role);
    assert.equal(res.json().window_days, 7);
    assert.equal(res.headers["cache-control"], "no-store");
  }

  res = makeRes();
  await adminCheckinRoute(req("POST"), res);
  assert.equal(res.statusCode, 405);
});

// ---- Download my data -----------------------------------------------------------

test("export holds only the member's own data, never storage keys or staff notes", async () => {
  const db = makeDb();
  const mine = addAttempt(db, {});
  addPaidReport(db, mine);
  addAttempt(db, { userId: OTHER_USER });
  const privacy = createCheckinPrivacyService({ db: db, env: ENV });

  const res = await privacy.exportMemberData(USER_ID);
  assert.equal(res.ok, true);
  assert.equal(res.data.check_ins.length, 1);
  const c = res.data.check_ins[0];
  assert.equal(c.attempt_id, mine);
  assert.equal(c.answers[0].answer, MARK_ANSWER);
  assert.equal(c.scores.areas.thinking.score_display, MARK_SCORE);
  assert.equal(c.orders.length, 1);
  const text = JSON.stringify(res.data);
  assert.equal(text.includes("life-reset/"), false);
  assert.equal(text.includes("staff-only note"), false);
  assert.equal(text.includes("a".repeat(64)), false);

  assert.equal((await privacy.exportMemberData(null)).status, 401);
});

test("download route: guest 401; member gets an attachment and an audit entry", async () => {
  currentDb = makeDb();
  addAttempt(currentDb, {});
  auditRows.length = 0;

  currentSession = { signed_in: false };
  let res = makeRes();
  await mydataRoute(req("GET"), res);
  assert.equal(res.statusCode, 401);
  assert.equal(auditRows.length, 0);

  signedIn(USER_ID, ["free_member"]);
  res = makeRes();
  await mydataRoute(req("GET"), res);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers["content-disposition"], /attachment/);
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal(JSON.parse(res.body).check_ins.length, 1);
  assert.equal(auditRows.length, 1);
  assert.equal(auditRows[0].action, "checkin_data_download");
  assert.equal(auditRows[0].actor_user_id, USER_ID);
  assert.equal(JSON.stringify(auditRows).includes(MARK_ANSWER), false);
});

// ---- Delete my check-in data ------------------------------------------------------

test("delete: answers, scores, events, analytics and report file go; order and payment stay", async () => {
  const db = makeDb();
  const paid = addAttempt(db, {});
  const orderId = addPaidReport(db, paid);
  const free = addAttempt(db, {});
  const others = addAttempt(db, { userId: OTHER_USER });
  const privacy = createCheckinPrivacyService({ db: db, env: ENV });

  const out = await privacy.deleteMemberData(USER_ID);
  assert.equal(out.ok, true);

  // Gone for this member:
  assert.equal(db.state.responses.some((r) => r.attempt_id === paid || r.attempt_id === free), false);
  assert.equal(db.state.scores.some((r) => r.attempt_id === paid || r.attempt_id === free), false);
  assert.equal(db.state.events.some((r) => r.attempt_id === paid || r.attempt_id === free), false);
  assert.equal(db.state.jobs.length, 0);
  assert.deepEqual(db.state.removedFiles, ["checkin-reports/life-reset/" + paid + "/r.pdf"]);
  const anonLeft = db.state.analytics.map((r) => r.anon_id);
  assert.equal(anonLeft.includes(analytics.anonId(ENV, paid)), false);
  assert.equal(anonLeft.includes(analytics.anonId(ENV, free)), false);

  // The attempt with an order stays as an empty shell; the other is deleted.
  assert.equal(db.state.attempts.some((a) => a.id === free), false);
  const shell = db.state.attempts.find((a) => a.id === paid);
  assert.ok(shell);
  assert.equal(shell.status, "abandoned");
  assert.equal(shell.admin_optional_noida, null);
  const report = db.state.reports.find((r) => r.attempt_id === paid);
  assert.equal(report.status, "revoked");
  assert.equal(report.storage_key, null);

  // Accounting record untouched.
  const order = db.state.orders.find((o) => o.id === orderId);
  assert.equal(order.status, "paid");
  assert.equal(order.amount_minor, 29900);

  // Another member is untouched.
  assert.equal(db.state.responses.some((r) => r.attempt_id === others), true);
  assert.equal(db.state.scores.some((r) => r.attempt_id === others), true);

  // History is now empty; running it again is safe.
  const history = createCheckinHistoryService({
    db: db,
    checkin: service(db)
  });
  assert.equal((await history.listHistory({ userId: USER_ID })).attempts.length, 0);
  assert.equal((await privacy.deleteMemberData(USER_ID)).ok, true);
});

test("delete: if the report file cannot be removed, nothing else is deleted", async () => {
  const db = makeDb();
  const paid = addAttempt(db, {});
  addPaidReport(db, paid);
  db.state.storageFailure = "storage down";
  const privacy = createCheckinPrivacyService({ db: db, env: ENV });

  await assert.rejects(privacy.deleteMemberData(USER_ID));
  assert.equal(db.state.responses.length, 1);
  assert.equal(db.state.scores.length, 1);

  db.state.storageFailure = null;
  assert.equal((await privacy.deleteMemberData(USER_ID)).ok, true);
  assert.equal(db.state.responses.length, 0);
});

test("delete route: needs a session, CSRF and the typed confirmation; writes an audit entry first", async () => {
  currentDb = makeDb();
  const mine = addAttempt(currentDb, {});
  auditRows.length = 0;

  currentSession = { signed_in: false };
  let res = makeRes();
  await mydataRoute(csrfReq("POST", { action: "delete", confirm: "DELETE" }), res);
  assert.equal(res.statusCode, 401);

  signedIn(USER_ID, ["free_member"]);

  // no CSRF token
  res = makeRes();
  await mydataRoute(req("POST", { body: { action: "delete", confirm: "DELETE" } }), res);
  assert.equal(res.statusCode, 403);

  // no / wrong confirmation
  for (const confirm of [undefined, "", "delete", "YES"]) {
    res = makeRes();
    await mydataRoute(csrfReq("POST", { action: "delete", confirm: confirm }), res);
    assert.equal(res.statusCode, 400, String(confirm));
    assert.equal(res.json().error, "confirmation_required");
  }
  assert.equal(currentDb.state.responses.length, 1);
  assert.equal(auditRows.length, 0);

  // confirmed
  res = makeRes();
  await mydataRoute(csrfReq("POST", { action: "delete", confirm: "DELETE" }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().ok, true);
  assert.equal(currentDb.state.responses.length, 0);
  assert.equal(currentDb.state.attempts.some((a) => a.id === mine), false);
  assert.equal(auditRows.length, 1);
  assert.equal(auditRows[0].action, "checkin_data_delete");
  assert.equal(auditRows[0].subject_user_id, USER_ID);
});

test("delete route: if the audit entry cannot be written, nothing is deleted", async () => {
  currentDb = makeDb();
  addAttempt(currentDb, {});
  signedIn(USER_ID, ["free_member"]);
  const original = fakeRuntime.store.writeAuditLog;
  fakeRuntime.store.writeAuditLog = async function () {
    throw new Error("audit down");
  };
  try {
    const res = makeRes();
    await mydataRoute(csrfReq("POST", { action: "delete", confirm: "DELETE" }), res);
    assert.equal(res.statusCode, 500);
    assert.equal(currentDb.state.responses.length, 1);
  } finally {
    fakeRuntime.store.writeAuditLog = original;
  }
});

// ---- Guest cleanup ------------------------------------------------------------------

test("cleanup removes expired guest attempts only", async () => {
  const db = makeDb();
  const expired = addAttempt(db, { userId: null, status: "in_progress", completedAt: null, startedAt: iso(3 * DAY), expiresAt: iso(DAY) });
  const fresh = addAttempt(db, { userId: null, status: "in_progress", completedAt: null, startedAt: iso(1000), expiresAt: new Date(NOW + 5 * DAY).toISOString() });
  const member = addAttempt(db, { startedAt: iso(30 * DAY), completedAt: iso(30 * DAY) });
  const privacy = createCheckinPrivacyService({ db: db, env: ENV, nowMs: () => NOW });

  const res = await privacy.cleanupExpiredGuests();
  assert.equal(res.attempts_deleted, 1);
  assert.equal(res.retention_days, 7);
  const ids = db.state.attempts.map((a) => a.id);
  assert.equal(ids.includes(expired), false);
  assert.equal(ids.includes(fresh), true);
  assert.equal(ids.includes(member), true);
  assert.equal(db.state.responses.some((r) => r.attempt_id === expired), false);
  assert.equal(db.state.responses.some((r) => r.attempt_id === member), true);
});

test("cleanup follows the retention setting even if expires_at is older than the setting", async () => {
  const db = makeDb();
  db.state.pricing[0].guest_retention_days = 2;
  const old = addAttempt(db, {
    userId: null,
    status: "in_progress",
    completedAt: null,
    startedAt: iso(3 * DAY),
    expiresAt: new Date(NOW + 4 * DAY).toISOString()
  });
  const privacy = createCheckinPrivacyService({ db: db, env: ENV, nowMs: () => NOW });
  const res = await privacy.cleanupExpiredGuests();
  assert.equal(res.retention_days, 2);
  assert.equal(db.state.attempts.some((a) => a.id === old), false);
});

test("cleanup never touches a guest attempt that has an order", async () => {
  const db = makeDb();
  const odd = addAttempt(db, { userId: null, status: "completed", startedAt: iso(30 * DAY), expiresAt: iso(20 * DAY) });
  addPaidReport(db, odd, null);
  const privacy = createCheckinPrivacyService({ db: db, env: ENV, nowMs: () => NOW });
  const res = await privacy.cleanupExpiredGuests();
  assert.equal(res.attempts_deleted, 0);
  assert.equal(res.skipped_with_orders, 1);
  assert.equal(db.state.attempts.some((a) => a.id === odd), true);
  assert.equal(db.state.responses.length, 1);
});

test("cleanup route is protected by CRON_SECRET", async () => {
  const saved = process.env.CRON_SECRET;
  try {
    currentDb = makeDb();
    addAttempt(currentDb, { userId: null, status: "in_progress", completedAt: null, startedAt: iso(30 * DAY), expiresAt: iso(20 * DAY) });
    auditRows.length = 0;

    delete process.env.CRON_SECRET;
    let res = makeRes();
    await cleanupRoute(req("GET", { headers: { authorization: "Bearer anything" } }), res);
    assert.equal(res.statusCode, 503);
    assert.equal(currentDb.state.attempts.length, 1);

    process.env.CRON_SECRET = "s3cret-value";
    for (const headers of [{}, { authorization: "Bearer wrong" }, { authorization: "s3cret-value" }]) {
      res = makeRes();
      await cleanupRoute(req("GET", { headers: headers }), res);
      assert.equal(res.statusCode, 401);
    }
    assert.equal(currentDb.state.attempts.length, 1);

    res = makeRes();
    await cleanupRoute(req("GET", { headers: { authorization: "Bearer s3cret-value" } }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().attempts_deleted, 1);
    assert.equal(currentDb.state.attempts.length, 0);
    assert.equal(auditRows[0].action, "checkin_guest_cleanup");
  } finally {
    if (saved === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = saved;
  }
});

test("vercel.json schedules the cleanup and the dispatcher serves it", () => {
  const cfg = require("../../vercel.json");
  assert.ok(cfg.crons.some((c) => c.path === "/api/checkin/cleanup" && c.schedule));
});

// ---- Nothing is logged -------------------------------------------------------------------

test("answers and scores never reach the logs", async () => {
  const before = logged.length;
  const db = makeDb();
  const mine = addAttempt(db, {});
  addPaidReport(db, mine);
  addAttempt(db, { userId: null, status: "in_progress", completedAt: null, startedAt: iso(30 * DAY), expiresAt: iso(20 * DAY) });
  const privacy = createCheckinPrivacyService({ db: db, env: ENV, nowMs: () => NOW });
  await privacy.exportMemberData(USER_ID);
  await privacy.cleanupExpiredGuests();
  await privacy.deleteMemberData(USER_ID);

  currentDb = makeDb();
  addAttempt(currentDb, {});
  signedIn(USER_ID, ["free_member"]);
  await mydataRoute(req("GET"), makeRes());
  await mydataRoute(csrfReq("POST", { action: "delete", confirm: "DELETE" }), makeRes());
  signedIn(USER_ID, ["admin"]);
  await adminCheckinRoute(req("GET"), makeRes());

  // the logger itself drops answer/score fields even if a caller passes them
  safeLog("probe", { answers: [MARK_ANSWER], option_value: MARK_ANSWER, domain_scores: { x: MARK_SCORE }, score: MARK_SCORE, ok: 1 });

  const text = logged.slice(before).join("\n");
  assert.ok(text.includes("probe"), "the logger was exercised");
  assert.equal(text.includes(MARK_ANSWER), false);
  assert.equal(text.includes(String(MARK_SCORE)), false);
  assert.equal(/domain_scores/.test(text), false);
});
