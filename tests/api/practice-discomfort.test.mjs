"use strict";

/**
 * Part 6 Step 10 Piece 3 — safety note, discomfort reports, staff review.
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
const { issueCsrf, CSRF_COOKIE, CSRF_HEADER } = require("../../api/_lib/csrf.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const { createRefreshLimiters } = require("../../api/_lib/practice-play-service.js");
const memberRouter = require("../../api/member/[...path].js");
const adminRouter = require("../../api/admin/[...path].js");
const safetyNote = require("../../js/practice-safety-note.js");
const { totp } = require("../../api/_lib/totp.js");

const UA = "Mozilla/5.0 PracticeDiscomfortTest";
const DEVICE = "d_discomfortmember01";
const STAFF_DEVICE = "d_discomfortstaff01";
const NOTE = "SECRET_NOTE_SHOULD_NOT_LOG";

const env = {
  otpPepper: "practice-discomfort-pepper",
  sessionSecret: "practice-discomfort-session",
  csrfSecret: "practice-discomfort-csrf",
  sessionDays: 30,
  staffSessionHours: 8,
  cookieSecure: false,
  supportEmail: "curesoullife@gmail.com",
  supportUrl: "/contact",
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

function parseBody(res) {
  return JSON.parse(res.body || "{}");
}

describe("practice discomfort reports", () => {
  let store;
  let lastCode;
  let memberToken;
  let staffToken;
  let csrf;
  let memberId;
  let staffId;
  let practice;

  beforeEach(async () => {
    store = createMemoryAuthStore();
    lastCode = "";
    practice = await store.createPractice({
      slug: "published-rest",
      title: "Published Rest",
      duration_seconds: 90,
      access_level: "open",
      language: "en",
      publication_status: "published",
      is_published: true,
      precautions: "Stop if you feel dizzy."
    });
    await store.upsertPracticeMedia({
      practice_id: practice.id,
      streaming_file_key: "practices/" + practice.id + "/v1/a.mp3",
      content_version: 3,
      rights_confirmed: true
    });

    resetRuntimeForTests({
      env,
      store,
      skipProductionAssert: true,
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      apiLimiter: createRateLimiter({ windowMs: 60000, max: 400 }),
      playRefreshLimiters: createRefreshLimiters(),
      discomfortIpLimiter: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 }),
      discomfortUserLimiter: createRateLimiter({ windowMs: 60 * 60 * 1000, max: 3 }),
      createPracticeSignedUrl: async (_key, seconds) => ({
        url: "https://example.test/listen/1",
        expires_in: seconds
      }),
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

    const memberLogin = await signUp("member.discomfort@curesoullife.test", DEVICE, "Member");
    memberToken = memberLogin.sessionToken;
    memberId = (await store.findVerifiedContactByEmail("member.discomfort@curesoullife.test")).user_id;

    const staffLogin = await signUp("staff.discomfort@curesoullife.test", STAFF_DEVICE, "Staff");
    staffToken = staffLogin.sessionToken;
    staffId = (await store.findVerifiedContactByEmail("staff.discomfort@curesoullife.test")).user_id;
    await store.grantRole(staffId, "staff");
    const enroll = await auth.startMfaEnrollment(staffToken, {
      userAgent: UA,
      clientDeviceId: STAFF_DEVICE
    });
    await auth.confirmMfaEnrollment(
      staffToken,
      { secret: enroll.body.secret, code: totp(enroll.body.secret, Date.now()) },
      { userAgent: UA, clientDeviceId: STAFF_DEVICE }
    );
    csrf = issueCsrf(env.csrfSecret);
  });

  function memberHeaders(extra) {
    return Object.assign(
      {
        cookie:
          SESSION_COOKIE +
          "=" +
          memberToken +
          "; " +
          CSRF_COOKIE +
          "=" +
          encodeURIComponent(csrf),
        "user-agent": UA,
        "x-csl-device-id": DEVICE,
        [CSRF_HEADER]: csrf
      },
      extra || {}
    );
  }

  function staffHeaders(extra) {
    return Object.assign(
      {
        cookie:
          SESSION_COOKIE +
          "=" +
          staffToken +
          "; " +
          CSRF_COOKIE +
          "=" +
          encodeURIComponent(csrf),
        "user-agent": UA,
        "x-csl-device-id": STAFF_DEVICE,
        [CSRF_HEADER]: csrf
      },
      extra || {}
    );
  }

  async function memberCall(req) {
    const res = mockRes();
    await memberRouter(req, res);
    return res;
  }

  async function adminCall(req) {
    const res = mockRes();
    await adminRouter(req, res);
    return res;
  }

  test("shared safety note is draft copy and appears on player and landing markup", () => {
    const src = fs.readFileSync(path.join(root, "js/practice-safety-note.js"), "utf8");
    assert.match(src, /DRAFT COPY/);
    assert.match(src, /Sarvesh must approve before launch/);
    assert.equal(
      safetyNote.SAFETY_NOTE.en.indexOf(
        "If you need urgent help, contact your local emergency services or someone you trust."
      ) !== -1,
      true
    );
    const playerHtml = fs.readFileSync(path.join(root, "app/practices/player/index.html"), "utf8");
    assert.match(playerHtml, /data-player-safety-note/);
    assert.match(playerHtml, /Report discomfort/);
    assert.match(playerHtml, /Optional\. Do not include medical details you do not want staff to read\./);
    assert.match(playerHtml, /You may contact me about this report\./);
    const adminHtml = fs.readFileSync(path.join(root, "app/admin/practices/index.html"), "utf8");
    const adminJs = fs.readFileSync(path.join(root, "js/admin-practices.js"), "utf8");
    assert.match(adminHtml, /Discomfort reports/);
    assert.match(adminJs, /textContent = report\.note/);
    assert.match(adminJs, /Mark reviewed/);
  });

  test("memory store enforces contact and reviewed constraints", async () => {
    await assert.rejects(
      () =>
        store.insertPracticeDiscomfortReport({
          practice_id: practice.id,
          reason_code: "other",
          contact_ok: false,
          user_id: memberId
        }),
      /practice_discomfort_contact_requires_user/
    );
    await assert.rejects(
      () =>
        store.insertPracticeDiscomfortReport({
          practice_id: practice.id,
          reason_code: "other",
          contact_ok: true,
          user_id: null
        }),
      /practice_discomfort_contact_requires_user/
    );
    await assert.rejects(
      () =>
        store.insertPracticeDiscomfortReport({
          practice_id: practice.id,
          reason_code: "other",
          contact_ok: false,
          status: "reviewed"
        }),
      /practice_discomfort_reviewed_when_set/
    );
    const saved = await store.insertPracticeDiscomfortReport({
      practice_id: practice.id,
      reason_code: "other",
      contact_ok: false
    });
    assert.equal(saved.user_id, null);
    assert.equal(saved.status, "new");
    assert.equal(saved.reviewed_at, null);
  });

  test("signed-in member can report; body user_id is ignored; urgent reasons add help text", async () => {
    const logs = [];
    const originalError = console.error;
    const originalLog = console.log;
    const originalInfo = console.info;
    function capture() {
      logs.push(Array.from(arguments).join(" "));
    }
    console.error = capture;
    console.log = capture;
    console.info = capture;
    try {
      const bad = await memberCall({
        method: "POST",
        url: "/api/member/practice-play",
        query: { path: ["practice-play"] },
        headers: memberHeaders(),
        body: { action: "discomfort", slug: "published-rest", reason_code: "not_a_reason" }
      });
      assert.equal(bad.statusCode, 422, bad.body);

      const res = await memberCall({
        method: "POST",
        url: "/api/member/practice-play",
        query: { path: ["practice-play"] },
        headers: memberHeaders(),
        body: {
          action: "discomfort",
          slug: "published-rest",
          reason_code: "pain_physical",
          note: NOTE,
          contact_ok: false,
          user_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
        }
      });
      assert.equal(res.statusCode, 200, res.body);
      const body = parseBody(res);
      assert.equal(body.ok, true);
      assert.match(body.message, /Thank you/);
      assert.match(body.message, /urgent help/);
      const rows = await store.listPracticeDiscomfortReports({ limit: 10 });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].user_id, null);
      assert.equal(rows[0].contact_ok, false);
      assert.equal(rows[0].content_version, 3);
      assert.equal(rows[0].note, NOTE);
      const analytics = await store.listPracticeAnalyticsEvents();
      assert.equal(JSON.stringify(analytics).indexOf(NOTE), -1);
      assert.equal(logs.join("\n").indexOf(NOTE), -1);
    } finally {
      console.error = originalError;
      console.log = originalLog;
      console.info = originalInfo;
    }
  });

  test("note longer than 280 characters is trimmed", async () => {
    const longNote = "a".repeat(300);
    const res = await memberCall({
      method: "POST",
      url: "/api/member/practice-play",
      query: { path: ["practice-play"] },
      headers: memberHeaders(),
      body: {
        action: "discomfort",
        slug: "published-rest",
        reason_code: "other",
        note: "  " + longNote + "  "
      }
    });
    assert.equal(res.statusCode, 200, res.body);
    const rows = await store.listPracticeDiscomfortReports({ limit: 10 });
    assert.equal(rows[0].note.length, 280);
  });

  test("discomfort reports are rate limited per IP", async () => {
    resetRuntimeForTests({
      env,
      store,
      skipProductionAssert: true,
      apiLimiter: createRateLimiter({ windowMs: 60000, max: 400 }),
      discomfortIpLimiter: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 1 }),
      discomfortUserLimiter: createRateLimiter({ windowMs: 60 * 60 * 1000, max: 20 }),
      createPracticeSignedUrl: async (_key, seconds) => ({
        url: "https://example.test/listen/1",
        expires_in: seconds
      })
    });
    const first = await memberCall({
      method: "POST",
      url: "/api/member/practice-play",
      query: { path: ["practice-play"] },
      headers: memberHeaders(),
      body: { action: "discomfort", slug: "published-rest", reason_code: "other" }
    });
    assert.equal(first.statusCode, 200, first.body);
    const second = await memberCall({
      method: "POST",
      url: "/api/member/practice-play",
      query: { path: ["practice-play"] },
      headers: memberHeaders(),
      body: { action: "discomfort", slug: "published-rest", reason_code: "other" }
    });
    assert.equal(second.statusCode, 429, second.body);
  });

  test("browser helpers use same-origin credentials, device headers and CSRF", () => {
    const src = fs.readFileSync(path.join(root, "js/auth-api.js"), "utf8");
    assert.match(src, /function memberPracticeDiscomfortPost/);
    assert.match(src, /async function adminDiscomfortReportsGet/);
    assert.match(src, /function adminDiscomfortReviewedPost/);
    assert.match(src, /view=discomfort/);
    const getStart = src.indexOf("async function adminDiscomfortReportsGet");
    const getChunk = src.slice(getStart, getStart + 400);
    assert.match(getChunk, /credentials: "same-origin"/);
    assert.match(getChunk, /withDeviceHeaders/);
    const postStart = src.indexOf("async function memberPracticePlayPost");
    const postChunk = src.slice(postStart, postStart + 500);
    assert.match(postChunk, /credentials: "same-origin"/);
    assert.match(postChunk, /withDeviceHeaders/);
    assert.match(postChunk, /x-csrf-token/);
  });

  test("contact_ok stores session user only", async () => {
    const res = await memberCall({
      method: "POST",
      url: "/api/member/practice-play",
      query: { path: ["practice-play"] },
      headers: memberHeaders(),
      body: {
        action: "discomfort",
        slug: "published-rest",
        reason_code: "felt_unsuitable",
        contact_ok: true,
        user_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
      }
    });
    assert.equal(res.statusCode, 200, res.body);
    const rows = await store.listPracticeDiscomfortReports({ limit: 10 });
    assert.equal(rows[0].contact_ok, true);
    assert.equal(rows[0].user_id, memberId);
  });

  test("discomfort reports are rate limited per user", async () => {
    resetRuntimeForTests({
      env,
      store,
      skipProductionAssert: true,
      apiLimiter: createRateLimiter({ windowMs: 60000, max: 400 }),
      discomfortIpLimiter: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 }),
      discomfortUserLimiter: createRateLimiter({ windowMs: 60 * 60 * 1000, max: 1 }),
      createPracticeSignedUrl: async (_key, seconds) => ({
        url: "https://example.test/listen/1",
        expires_in: seconds
      })
    });
    const first = await memberCall({
      method: "POST",
      url: "/api/member/practice-play",
      query: { path: ["practice-play"] },
      headers: memberHeaders(),
      body: { action: "discomfort", slug: "published-rest", reason_code: "other" }
    });
    assert.equal(first.statusCode, 200, first.body);
    const second = await memberCall({
      method: "POST",
      url: "/api/member/practice-play",
      query: { path: ["practice-play"] },
      headers: memberHeaders(),
      body: { action: "discomfort", slug: "published-rest", reason_code: "other" }
    });
    assert.equal(second.statusCode, 429, second.body);
  });

  test("member cannot read staff reports; staff can list and mark reviewed with audit", async () => {
    await memberCall({
      method: "POST",
      url: "/api/member/practice-play",
      query: { path: ["practice-play"] },
      headers: memberHeaders(),
      body: {
        action: "discomfort",
        slug: "published-rest",
        reason_code: "other",
        note: NOTE,
        contact_ok: true
      }
    });

    const signedOut = await adminCall({
      method: "GET",
      url: "/api/admin/practices?view=discomfort",
      query: { path: ["practices"], view: "discomfort" },
      headers: { "user-agent": UA, "x-csl-device-id": DEVICE }
    });
    assert.equal(signedOut.statusCode, 401, signedOut.body);

    const memberView = await adminCall({
      method: "GET",
      url: "/api/admin/practices?view=discomfort",
      query: { path: ["practices"], view: "discomfort" },
      headers: memberHeaders()
    });
    assert.equal(memberView.statusCode, 403, memberView.body);

    const memberMark = await adminCall({
      method: "POST",
      url: "/api/admin/practices",
      query: { path: ["practices"] },
      headers: memberHeaders(),
      body: { action: "discomfort_reviewed", report_id: "rep-missing" }
    });
    assert.equal(memberMark.statusCode, 403, memberMark.body);

    const list = await adminCall({
      method: "GET",
      url: "/api/admin/practices?view=discomfort",
      query: { path: ["practices"] },
      headers: staffHeaders()
    });
    assert.equal(list.statusCode, 200, list.body);
    assert.equal(list.headers["cache-control"], "no-store");
    const listed = parseBody(list);
    assert.equal(listed.ok, true);
    assert.equal(listed.new_count, 1);
    assert.equal(listed.reports.length, 1);
    assert.equal(listed.reports[0].practice_slug, "published-rest");
    assert.equal(listed.reports[0].note, NOTE);
    assert.equal(listed.reports[0].contact_ok, true);
    assert.ok(listed.reports[0].member && listed.reports[0].member.display_id);
    assert.equal(JSON.stringify(listed).indexOf("member.discomfort@"), -1);

    const marked = await adminCall({
      method: "POST",
      url: "/api/admin/practices",
      query: { path: ["practices"] },
      headers: staffHeaders(),
      body: { action: "discomfort_reviewed", report_id: listed.reports[0].id }
    });
    assert.equal(marked.statusCode, 200, marked.body);
    const after = await store.getPracticeDiscomfortReport(listed.reports[0].id);
    assert.equal(after.status, "reviewed");
    assert.ok(after.reviewed_at);
    assert.equal(after.reviewed_by, staffId);
    const audits = Array.from((store._auditLogs || new Map()).values());
    const hit = audits.find(function (row) {
      return row.action === "discomfort_reviewed";
    });
    assert.ok(hit);
    assert.equal(JSON.stringify(hit).indexOf(NOTE), -1);
  });

  test("discomfort review permission is checked before the CMS edit gate", () => {
    const src = fs.readFileSync(path.join(root, "api/_routes/admin/practices.js"), "utf8");
    const reviewGet = src.indexOf('queryValue(req, "view") === "discomfort"');
    const reviewPerm = src.indexOf('requirePermission(actor, "practice:review")');
    const reviewPost = src.indexOf('=== "discomfort_reviewed"');
    const editGate = src.indexOf("// Members and visitors: every route here is staff CMS only.");
    const listCall = src.indexOf("service.listDiscomfortReports()");
    const markCall = src.indexOf("service.markDiscomfortReviewed(");
    assert.ok(reviewGet !== -1 && reviewPost !== -1 && editGate !== -1);
    assert.ok(reviewGet < editGate);
    assert.ok(reviewPost < editGate);
    assert.ok(reviewPerm < listCall);
    assert.ok(reviewPerm < markCall);
    assert.match(src, /requirePermission\(actor, "practice:review"\)/);
  });
});
