"use strict";

/**
 * Part 6 Step 10 Piece 4 — monthly analytics and CSV.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const { resetRuntimeForTests, SESSION_COOKIE } = require("../../api/_lib/runtime.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const adminRouter = require("../../api/admin/[...path].js");
const { totp } = require("../../api/_lib/totp.js");
const analytics = require("../../api/_lib/practice-analytics-service.js");

const UA = "Mozilla/5.0 PracticeAnalyticsTest";
const DEVICE = "d_analyticsmember1";
const STAFF_DEVICE = "d_analyticsstaff01";

const env = {
  otpPepper: "practice-analytics-pepper",
  sessionSecret: "practice-analytics-session",
  csrfSecret: "practice-analytics-csrf",
  sessionDays: 30,
  staffSessionHours: 8,
  cookieSecure: false,
  deliveryMode: "stub_ok",
  isProduction: false,
  emailConfirmRequired: false,
  minPasswordLength: 8
};

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(body) {
      this.body = body;
    }
  };
}

describe("practice monthly analytics", () => {
  let store;
  let lastCode;
  let memberToken;
  let staffToken;
  let staffNoMfaToken;
  let practiceKnown;
  let practiceUnknown;
  let rpcCalls;

  beforeEach(async () => {
    store = createMemoryAuthStore();
    lastCode = "";
    rpcCalls = 0;
    const monthly = store.practiceAnalyticsMonthly.bind(store);
    const totals = store.practiceAnalyticsMonthlyTotals.bind(store);
    store.practiceAnalyticsMonthly = async function (month) {
      rpcCalls += 1;
      return monthly(month);
    };
    store.practiceAnalyticsMonthlyTotals = async function (month) {
      rpcCalls += 1;
      return totals(month);
    };
    store.listPracticeAnalyticsEvents = async function () {
      throw new Error("raw events must not be read");
    };

    practiceKnown = await store.createPractice({
      slug: "sized-practice",
      title: "=Hacked Title",
      duration_seconds: 120,
      publication_status: "published",
      is_published: true
    });
    practiceUnknown = await store.createPractice({
      slug: "unsized-practice",
      title: "Comma, Title",
      duration_seconds: 60,
      publication_status: "published",
      is_published: true
    });
    await store.upsertPracticeMedia({
      practice_id: practiceKnown.id,
      streaming_file_key: "practices/" + practiceKnown.id + "/v1/a.mp3",
      streaming_file_bytes: 2048
    });
    await store.upsertPracticeMedia({
      practice_id: practiceUnknown.id,
      streaming_file_key: "practices/" + practiceUnknown.id + "/v1/a.mp3"
    });

    const month = analytics.currentUtcMonth();
    store._practiceAnalytics = [
      {
        practice_id: practiceKnown.id,
        event_name: "practice_open",
        anon_id: "anon-a",
        created_at: month + "-02T00:00:00.000Z"
      },
      {
        practice_id: practiceKnown.id,
        event_name: "practice_play",
        anon_id: "anon-a",
        created_at: month + "-02T00:01:00.000Z"
      },
      {
        practice_id: practiceKnown.id,
        event_name: "practice_complete",
        anon_id: "anon-a",
        created_at: month + "-02T00:02:00.000Z"
      },
      {
        practice_id: practiceUnknown.id,
        event_name: "practice_play",
        anon_id: "anon-b",
        created_at: month + "-03T00:00:00.000Z"
      }
    ];

    resetRuntimeForTests({
      env,
      store,
      skipProductionAssert: true,
      apiLimiter: createRateLimiter({ windowMs: 60000, max: 400 }),
      deliverOtp: async (payload) => {
        lastCode = payload.code;
        return { ok: true };
      },
      randomDigits: () => "424242"
    });

    const auth = require("../../api/_lib/runtime.js").getRuntime().auth;
    async function signUp(email, device, name) {
      const start = await auth.requestCode({ email, intent: "register", ip: "1.1.1.1" });
      await auth.verifyCode({
        email,
        intent: "register",
        code: lastCode,
        challenge_id: start.body.challenge_id,
        display_name: name,
        ip: "1.1.1.1",
        userAgent: UA,
        clientDeviceId: device
      });
      const login = await auth.requestCode({ email, intent: "login", ip: "1.1.1.1" });
      return auth.verifyCode({
        email,
        intent: "login",
        code: lastCode,
        challenge_id: login.body.challenge_id,
        ip: "1.1.1.1",
        userAgent: UA,
        clientDeviceId: device
      });
    }

    memberToken = (await signUp("member.analytics@curesoullife.test", DEVICE, "Member")).sessionToken;

    await signUp("staff.analytics@curesoullife.test", STAFF_DEVICE, "Staff");
    const staffId = (await store.findVerifiedContactByEmail("staff.analytics@curesoullife.test")).user_id;
    await store.grantRole(staffId, "staff");
    const staffLogin = await auth.requestCode({
      email: "staff.analytics@curesoullife.test",
      intent: "login",
      ip: "1.1.1.1"
    });
    const staffVerified = await auth.verifyCode({
      email: "staff.analytics@curesoullife.test",
      intent: "login",
      code: lastCode,
      challenge_id: staffLogin.body.challenge_id,
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: STAFF_DEVICE
    });
    staffToken = staffVerified.sessionToken;
    const enroll = await auth.startMfaEnrollment(staffToken, {
      userAgent: UA,
      clientDeviceId: STAFF_DEVICE
    });
    await auth.confirmMfaEnrollment(
      staffToken,
      { secret: enroll.body.secret, code: totp(enroll.body.secret, Date.now()) },
      { userAgent: UA, clientDeviceId: STAFF_DEVICE }
    );

    await signUp("staff.nomfa.analytics@curesoullife.test", "d_analyticsnomfa01", "Staff");
    const noMfaId = (await store.findVerifiedContactByEmail("staff.nomfa.analytics@curesoullife.test")).user_id;
    await store.grantRole(noMfaId, "staff");
    const noMfaLogin = await auth.requestCode({
      email: "staff.nomfa.analytics@curesoullife.test",
      intent: "login",
      ip: "1.1.1.1"
    });
    const noMfaVerified = await auth.verifyCode({
      email: "staff.nomfa.analytics@curesoullife.test",
      intent: "login",
      code: lastCode,
      challenge_id: noMfaLogin.body.challenge_id,
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: "d_analyticsnomfa01"
    });
    staffNoMfaToken = noMfaVerified.sessionToken;
  });

  async function adminCall(req) {
    const res = mockRes();
    await adminRouter(req, res);
    return res;
  }

  function staffHeaders() {
    return {
      cookie: SESSION_COOKIE + "=" + staffToken,
      "user-agent": UA,
      "x-csl-device-id": STAFF_DEVICE
    };
  }

  test("invalid month is 422 and does not query", async () => {
    const before = rpcCalls;
    const res = await adminCall({
      method: "GET",
      url: "/api/admin/practices?view=analytics&month=2026-13",
      query: { path: ["practices"], view: "analytics", month: "2026-13" },
      headers: staffHeaders()
    });
    assert.equal(res.statusCode, 422, res.body);
    assert.equal(rpcCalls, before);
  });

  test("signed-out is 401 and member is 403 before any analytics query", async () => {
    const signedOut = await adminCall({
      method: "GET",
      url: "/api/admin/practices?view=analytics",
      query: { path: ["practices"], view: "analytics" },
      headers: { "user-agent": UA, "x-csl-device-id": DEVICE }
    });
    assert.equal(signedOut.statusCode, 401, signedOut.body);
    assert.equal(rpcCalls, 0);

    const member = await adminCall({
      method: "GET",
      url: "/api/admin/practices?view=analytics",
      query: { path: ["practices"], view: "analytics" },
      headers: {
        cookie: SESSION_COOKIE + "=" + memberToken,
        "user-agent": UA,
        "x-csl-device-id": DEVICE
      }
    });
    assert.equal(member.statusCode, 403, member.body);
    assert.equal(rpcCalls, 0);
  });

  test("staff without MFA is denied before query", async () => {
    const res = await adminCall({
      method: "GET",
      url: "/api/admin/practices?view=analytics",
      query: { path: ["practices"], view: "analytics" },
      headers: {
        cookie: SESSION_COOKIE + "=" + staffNoMfaToken,
        "user-agent": UA,
        "x-csl-device-id": "d_analyticsnomfa01"
      }
    });
    assert.equal(res.statusCode, 403, res.body);
    assert.equal(rpcCalls, 0);
  });

  test("monthly report uses aggregate functions, totals and size unknown", async () => {
    const month = analytics.currentUtcMonth();
    const res = await adminCall({
      method: "GET",
      url: "/api/admin/practices?view=analytics&month=" + month,
      query: { path: ["practices"], view: "analytics", month: month },
      headers: staffHeaders()
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.headers["cache-control"], "no-store");
    const body = JSON.parse(res.body);
    assert.equal(body.ok, true);
    assert.equal(body.month, month);
    assert.equal(body.totals.open_count, 1);
    assert.equal(body.totals.play_count, 2);
    assert.equal(body.totals.complete_count, 1);
    assert.equal(body.totals.unique_listener_count, 2);
    assert.equal(body.totals.estimated_transfer_bytes, 2048);
    assert.equal(body.totals.transfer_size_unknown_practices, 1);
    assert.equal(body.totals.estimated_listening_minutes, 2);
    const unknown = body.practices.find(function (row) {
      return row.practice_slug === "unsized-practice";
    });
    assert.equal(unknown.size_unknown, true);
    assert.equal(unknown.size_label, "size unknown");
    assert.equal(rpcCalls, 2);
    analytics.MONTHLY_COLUMNS.forEach(function (key) {
      assert.equal(Object.prototype.hasOwnProperty.call(body.practices[0], key), true, key);
    });
  });

  test("CSV protects injection, quotes commas, and ends with TOTAL", async () => {
    const month = analytics.currentUtcMonth();
    const res = await adminCall({
      method: "GET",
      url: "/api/admin/practices?view=analytics&format=csv&month=" + month,
      query: { path: ["practices"], view: "analytics", format: "csv", month: month },
      headers: staffHeaders()
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.match(res.headers["content-type"], /text\/csv/);
    assert.equal(
      res.headers["content-disposition"],
      'attachment; filename="practice-analytics-' + month + '.csv"'
    );
    assert.equal(res.headers["cache-control"], "no-store");
    assert.match(res.body, /^practice_slug,/);
    assert.match(res.body, /'=Hacked Title/);
    assert.match(res.body, /"Comma, Title"/);
    assert.match(res.body, /size unknown/);
    assert.match(res.body, /\r\nTOTAL,TOTAL,/);
  });

  test("analytics route checks practice:review before any query, and never reads raw events", () => {
    const route = fs.readFileSync(path.join(root, "api/_routes/admin/practices.js"), "utf8");
    const service = fs.readFileSync(path.join(root, "api/_lib/practice-analytics-service.js"), "utf8");
    const viewAt = route.indexOf('queryValue(req, "view") === "analytics"');
    const permAt = route.indexOf('requirePermission(actor, "practice:review")', viewAt);
    const queryAt = route.indexOf("analytics.monthlyReport", viewAt);
    const editGate = route.indexOf("// Members and visitors: every route here is staff CMS only.");
    assert.ok(viewAt !== -1 && permAt !== -1 && queryAt !== -1);
    assert.ok(viewAt < editGate);
    assert.ok(permAt < queryAt);
    assert.doesNotMatch(route, /listPracticeAnalyticsEvents|\.from\("practice_analytics_events"\)/);
    assert.doesNotMatch(service, /listPracticeAnalyticsEvents|\.from\(/);
    assert.match(service, /store\.practiceAnalyticsMonthly/);
    assert.match(service, /practiceAnalyticsMonthly/);
    assert.match(service, /practiceAnalyticsMonthlyTotals/);
  });

  test("csv helper prefixes formula cells and quotes special characters", () => {
    assert.equal(analytics.csvCell("=1+1"), "'=1+1");
    assert.equal(analytics.csvCell("+cmd"), "'+cmd");
    assert.equal(analytics.csvCell("-2"), "'-2");
    assert.equal(analytics.csvCell("@sum"), "'@sum");
    assert.equal(analytics.csvCell("\tTAB"), "'\tTAB");
    assert.equal(analytics.csvCell('He said "hi"'), '"He said ""hi"""');
  });
});
