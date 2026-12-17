"use strict";

/**
 * Part 6 Step 4 — admin practices CMS.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const { createAdminPracticesService } = require("../../api/_lib/admin-practices-service.js");
const { hasPermission } = require("../../api/_lib/roles.js");
const {
  actorFromResolved,
  requirePermission
} = require("../../api/_lib/authorize.js");
const storage = require("../../api/_lib/practice-media-storage.js");
const adminRouter = require("../../api/admin/[...path].js");
const { resetRuntimeForTests } = require("../../api/_lib/runtime.js");
const { issueCsrf, CSRF_COOKIE, CSRF_HEADER } = require("../../api/_lib/csrf.js");
const { SESSION_COOKIE } = require("../../api/_lib/session-cookie.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const { totp } = require("../../api/_lib/totp.js");

function actor(userId, roleRows, mfa) {
  return actorFromResolved(
    {
      signed_in: true,
      user: { id: userId },
      session: { mfa_verified_at: mfa ? "2026-12-15T00:00:00.000Z" : null }
    },
    roleRows
  );
}

function makeService(extras) {
  const store = createMemoryAuthStore();
  const audits = [];
  const objects = new Map();
  const service = createAdminPracticesService(
    Object.assign(
      {
        store: store,
        writeAudit: async (_s, row) => {
          audits.push(row);
          return store.writeAuditLog(row);
        },
        createUploadUrl: async (key) => ({
          key: key,
          upload_url: "https://example.test/upload/" + encodeURIComponent(key),
          token: "t",
          expires_in: 120
        }),
        getObjectInfo: async (key) => objects.get(key) || null
      },
      extras || {}
    )
  );
  return { store, service, audits, objects };
}

describe("admin practices permissions", () => {
  test("member cannot use practice CMS permissions", () => {
    assert.equal(hasPermission([{ role: "free_member" }], "practice:edit"), false);
    assert.equal(hasPermission([{ role: "free_member" }], "practice:publish"), false);
    const denied = requirePermission(actor("u1", [{ role: "free_member" }], true), "practice:edit");
    assert.equal(denied.status, 403);
  });

  test("staff without publish permission cannot publish", () => {
    // Expert is staff-adjacent MFA role but lacks practice:publish.
    assert.equal(hasPermission([{ role: "expert" }], "practice:publish"), false);
    assert.equal(hasPermission([{ role: "staff" }], "practice:publish"), true);
    const denied = requirePermission(actor("u1", [{ role: "expert" }], true), "practice:publish");
    assert.equal(denied.status, 403);
  });
});

describe("admin practices publish gate", () => {
  test("publish blocked without media, rights, approval, and review markers", async () => {
    const { store, service } = makeService();
    const staff = actor("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", [{ role: "staff" }], true);

    const created = await service.createPractice(staff, {
      title: "Draft Gate",
      slug: "draft-gate",
      summary: "ok",
      preparation: "[REVIEW NEEDED] fix me",
      precautions: "care note",
      language: "hi",
      difficulty: "beginner",
      access_level: "free_member"
    });
    assert.equal(created.ok, true);
    const id = created.body.practice.id;

    let blocked = await service.publish(staff, id);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.body.error, "publish_blocked");
    assert.match(blocked.body.message, /streaming audio/i);

    await store.upsertPracticeMedia({
      practice_id: id,
      streaming_file_key: "practices/" + id + "/v1/a.mp3",
      content_version: 1
    });
    blocked = await service.publish(staff, id);
    assert.equal(blocked.ok, false);
    assert.match(blocked.body.message, /rights/i);

    await store.upsertPracticeMedia({
      practice_id: id,
      streaming_file_key: "practices/" + id + "/v1/a.mp3",
      rights_confirmed: true,
      content_version: 1
    });
    // Still has [REVIEW NEEDED]
    blocked = await service.publish(staff, id);
    assert.equal(blocked.ok, false);
    assert.match(blocked.body.message, /REVIEW NEEDED/i);

    await store.updatePractice(id, { preparation: "Sit quietly." });
    const published = await service.publish(staff, id);
    assert.equal(published.ok, true, JSON.stringify(published.body));
    assert.equal(published.body.practice.publication_status, "published");
    assert.equal(published.body.practice.media.media_ready, true);
  });

  test("upload confirm rejects wrong type and oversize files", async () => {
    const { service, objects } = makeService();
    const staff = actor("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", [{ role: "staff" }], true);
    const created = await service.createPractice(staff, {
      title: "Upload Gate",
      slug: "upload-gate",
      language: "hi"
    });
    const id = created.body.practice.id;

    assert.throws(
      () => storage.assertAllowedStreamUpload("audio", "application/pdf", 100),
      /file_type_not_allowed|not allowed/i
    );
    assert.throws(
      () => storage.assertAllowedStreamUpload("audio", "audio/mpeg", storage.STREAM_MAX_BYTES + 1),
      /file_too_large|50 MB/i
    );

    const bad = await service.confirmUpload(staff, {
      practice_id: id,
      kind: "audio",
      storage_key: "practices/" + id + "/v1/bad.pdf",
      content_type: "application/pdf",
      size_bytes: 100
    });
    assert.equal(bad.ok, false);

    const key = "practices/" + id + "/v1/ok.mp3";
    objects.set(key, { key: key, size: 2048, contentType: "audio/mpeg" });
    const okUpload = await service.confirmUpload(staff, {
      practice_id: id,
      kind: "audio",
      storage_key: key,
      content_type: "audio/mpeg",
      size_bytes: 2048,
      duration_seconds: 120
    });
    assert.equal(okUpload.ok, true, JSON.stringify(okUpload.body));
    assert.equal(okUpload.body.practice.duration_seconds, 120);
  });

  test("audit entries written for create edit review publish", async () => {
    const { service, audits, objects, store } = makeService();
    const staff = actor("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", [{ role: "staff" }], true);
    const created = await service.createPractice(staff, {
      title: "Audit Practice",
      slug: "audit-practice",
      language: "hi",
      preparation: "Ready",
      precautions: "Care"
    });
    const id = created.body.practice.id;
    await service.updatePractice(staff, id, { title: "Audit Practice 2" });
    const key = "practices/" + id + "/v1/a.mp3";
    objects.set(key, { key: key, size: 100, contentType: "audio/mpeg" });
    await service.confirmUpload(staff, {
      practice_id: id,
      kind: "audio",
      storage_key: key,
      content_type: "audio/mpeg",
      size_bytes: 100,
      duration_seconds: 60
    });
    await service.recordReview(staff, id, { rights_confirmed: true, rights_note: "ok" });
    await service.publish(staff, id);

    const actions = audits.map((a) => a.action);
    assert.ok(actions.includes("practice_create"));
    assert.ok(actions.includes("practice_edit"));
    assert.ok(actions.includes("practice_upload_confirm"));
    assert.ok(actions.includes("practice_review"));
    assert.ok(actions.includes("practice_publish"));
    for (const row of audits) {
      assert.equal(row.resource_type, "practice");
      assert.ok(row.resource_id);
      assert.ok(!JSON.stringify(row.details || {}).includes("signed"));
    }
    void store;
  });
});

describe("admin practices HTTP routing", () => {
  test("admin catch-all serves practices as a single segment", async () => {
    const store = createMemoryAuthStore();
    let lastCode = null;
    let now = Date.UTC(2026, 11, 15, 12, 0, 0);
    const env = {
      otpPepper: "test-pepper",
      sessionSecret: "test-session-secret-practices",
      csrfSecret: "test-csrf-practices",
      sessionDays: 60,
      staffSessionHours: 8,
      reauthMinutes: 15,
      cookieSecure: false,
      supportEmail: "curesoullife@gmail.com",
      supportUrl: "/contact"
    };
    const runtime = resetRuntimeForTests({
      store,
      env,
      skipProductionAssert: true,
      now: () => now,
      randomDigits: () => "424242",
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 100 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 100 }),
      deliverOtp: async (payload) => {
        lastCode = payload.code;
        return { ok: true };
      }
    });
    const auth = runtime.auth;

    async function register(email) {
      const start = await auth.requestCode({ email, intent: "register", ip: "1.1.1.1" });
      return auth.verifyCode({
        email,
        intent: "register",
        code: lastCode,
        challenge_id: start.body.challenge_id,
        display_name: "Pat",
        ip: "1.1.1.1",
        userAgent: "Mozilla/5.0",
        clientDeviceId: "dev-p"
      });
    }

    const member = await register("member.practices@curesoullife.test");

    function res() {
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

    const memberRes = res();
    await adminRouter(
      {
        method: "GET",
        url: "/api/admin/practices",
        query: { path: ["practices"] },
        headers: {
          cookie: SESSION_COOKIE + "=" + member.sessionToken,
          "user-agent": "Mozilla/5.0",
          "x-csl-device-id": "dev-p"
        }
      },
      memberRes
    );
    assert.equal(memberRes.statusCode, 403);
    assert.equal(JSON.parse(memberRes.body).error, "forbidden");

    // Staff with MFA can list.
    const staffReg = await register("staff.practices@curesoullife.test");
    const staffId = (await store.findVerifiedContactByEmail("staff.practices@curesoullife.test"))
      .user_id;
    await store.grantRole(staffId, "staff", null);
    const login = await auth.requestCode({
      email: "staff.practices@curesoullife.test",
      intent: "login",
      ip: "1.1.1.1"
    });
    const verified = await auth.verifyCode({
      email: "staff.practices@curesoullife.test",
      intent: "login",
      code: lastCode,
      challenge_id: login.body.challenge_id,
      ip: "1.1.1.1",
      userAgent: "Mozilla/5.0",
      clientDeviceId: "dev-p"
    });
    const enroll = await auth.startMfaEnrollment(verified.sessionToken, {
      userAgent: "Mozilla/5.0",
      clientDeviceId: "dev-p"
    });
    await auth.confirmMfaEnrollment(
      verified.sessionToken,
      { secret: enroll.body.secret, code: totp(enroll.body.secret, now) },
      { userAgent: "Mozilla/5.0", clientDeviceId: "dev-p" }
    );

    const staffRes = res();
    await adminRouter(
      {
        method: "GET",
        url: "/api/admin/practices",
        query: { path: ["practices"] },
        headers: {
          cookie: SESSION_COOKIE + "=" + verified.sessionToken,
          "user-agent": "Mozilla/5.0",
          "x-csl-device-id": "dev-p"
        }
      },
      staffRes
    );
    assert.equal(staffRes.statusCode, 200, staffRes.body);
    assert.equal(JSON.parse(staffRes.body).ok, true);

    // CSRF required on writes.
    const csrf = issueCsrf(env.csrfSecret);
    const writeRes = res();
    await adminRouter(
      {
        method: "POST",
        url: "/api/admin/practices",
        query: { path: ["practices"] },
        headers: {
          cookie:
            SESSION_COOKIE +
            "=" +
            verified.sessionToken +
            "; " +
            CSRF_COOKIE +
            "=" +
            csrf,
          [CSRF_HEADER]: csrf,
          "user-agent": "Mozilla/5.0",
          "x-csl-device-id": "dev-p",
          "content-type": "application/json"
        },
        body: {
          action: "create",
          title: "HTTP Practice",
          slug: "http-practice",
          language: "hi"
        }
      },
      writeRes
    );
    const writeBody = JSON.parse(writeRes.body || "{}");
    assert.ok(
      writeRes.statusCode === 201 || writeRes.statusCode === 200,
      writeRes.body
    );
    assert.equal(writeBody.ok, true, writeRes.body);
    assert.ok(writeBody.practice && writeBody.practice.slug === "http-practice");
  });

  test("staff admin list succeeds with matching device; omitted header is device_mismatch; no MFA is mfa_required", async () => {
    const store = createMemoryAuthStore();
    let lastCode = null;
    let now = Date.UTC(2026, 11, 15, 12, 0, 0);
    const env = {
      otpPepper: "test-pepper",
      sessionSecret: "test-session-secret-practices",
      csrfSecret: "test-csrf-practices",
      sessionDays: 60,
      staffSessionHours: 8,
      reauthMinutes: 15,
      cookieSecure: false,
      supportEmail: "curesoullife@gmail.com",
      supportUrl: "/contact"
    };
    const runtime = resetRuntimeForTests({
      store,
      env,
      skipProductionAssert: true,
      now: () => now,
      randomDigits: () => "424242",
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 100 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 100 }),
      deliverOtp: async (payload) => {
        lastCode = payload.code;
        return { ok: true };
      }
    });
    const auth = runtime.auth;

    const email = "admin.practices.device@curesoullife.test";
    const start = await auth.requestCode({ email, intent: "register", ip: "1.1.1.1" });
    await auth.verifyCode({
      email,
      intent: "register",
      code: lastCode,
      challenge_id: start.body.challenge_id,
      display_name: "Admin",
      ip: "1.1.1.1",
      userAgent: "Mozilla/5.0",
      clientDeviceId: "dev-admin"
    });
    const staffId = (await store.findVerifiedContactByEmail(email)).user_id;
    await store.grantRole(staffId, "admin", "owner");
    const login = await auth.requestCode({ email, intent: "login", ip: "1.1.1.1" });
    const verified = await auth.verifyCode({
      email,
      intent: "login",
      code: lastCode,
      challenge_id: login.body.challenge_id,
      ip: "1.1.1.1",
      userAgent: "Mozilla/5.0",
      clientDeviceId: "dev-admin"
    });

    function res() {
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

    function listReq(headers) {
      return {
        method: "GET",
        url: "/api/admin/practices?include=featured",
        query: { path: ["practices"], include: "featured" },
        headers: Object.assign(
          {
            cookie: SESSION_COOKIE + "=" + verified.sessionToken,
            "user-agent": "Mozilla/5.0"
          },
          headers || {}
        )
      };
    }

    const noMfa = res();
    await adminRouter(listReq({ "x-csl-device-id": "dev-admin" }), noMfa);
    assert.equal(noMfa.statusCode, 403, noMfa.body);
    assert.equal(JSON.parse(noMfa.body).error, "mfa_required");

    const enroll = await auth.startMfaEnrollment(verified.sessionToken, {
      userAgent: "Mozilla/5.0",
      clientDeviceId: "dev-admin"
    });
    await auth.confirmMfaEnrollment(
      verified.sessionToken,
      { secret: enroll.body.secret, code: totp(enroll.body.secret, now) },
      { userAgent: "Mozilla/5.0", clientDeviceId: "dev-admin" }
    );

    const ok = res();
    await adminRouter(listReq({ "x-csl-device-id": "dev-admin" }), ok);
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(JSON.parse(ok.body).ok, true);

    const missingDevice = res();
    await adminRouter(listReq(), missingDevice);
    assert.equal(missingDevice.statusCode, 401, missingDevice.body);
    assert.equal(JSON.parse(missingDevice.body).error, "device_mismatch");
  });

  test("practices page and route file exist; no multi-segment rewrite required", () => {
    assert.ok(fs.existsSync(path.join(root, "app/admin/practices/index.html")));
    assert.ok(fs.existsSync(path.join(root, "api/_routes/admin/practices.js")));
    assert.ok(fs.existsSync(path.join(root, "js/admin-practices.js")));
    const vercel = fs.readFileSync(path.join(root, "vercel.json"), "utf8");
    // Single-segment /api/admin/practices needs no rewrite.
    assert.doesNotMatch(vercel, /\/api\/admin\/practices\/:/);
    const router = fs.readFileSync(path.join(root, "api/admin/[...path].js"), "utf8");
    assert.match(router, /practices:\s*require/);
  });

  test("upload controls are labelled file inputs, stay usable after save, and keep signed upload flow", () => {
    const html = fs.readFileSync(path.join(root, "app/admin/practices/index.html"), "utf8");
    const js = fs.readFileSync(path.join(root, "js/admin-practices.js"), "utf8");
    const css = fs.readFileSync(path.join(root, "css/admin-practices.css"), "utf8");

    [
      ["admin-upload-audio", "audio", "audio/mpeg"],
      ["admin-upload-cover", "cover", "image/jpeg"],
      ["admin-upload-transcript", "transcript", "text/vtt"]
    ].forEach(([id, kind, acceptPart]) => {
      assert.match(html, new RegExp('for="' + id + '"'));
      assert.match(
        html,
        new RegExp(
          'id="' + id + '"[^>]*type="file"|type="file"[^>]*id="' + id + '"'
        )
      );
      assert.match(html, new RegExp('id="' + id + '"[^>]*data-upload-kind="' + kind + '"'));
      assert.match(html, new RegExp('id="' + id + '"[^>]*accept="[^"]*' + acceptPart));
      assert.match(html, new RegExp('id="' + id + '"[^>]*disabled'));
    });

    assert.match(html, /Save the practice first, then upload media\./);
    assert.match(html, /id="admin-upload-video"/);
    assert.match(html, /data-upload-kind="video"/);
    assert.match(html, /accept="video\/mp4,\.mp4"/);
    assert.match(html, /name="media_kind"/);
    assert.match(js, /content_type_locked/);
    assert.doesNotMatch(html, /data-upload-kind="[^"]+"[^>]*hidden/);
    assert.doesNotMatch(css, /input\[type="file"\][^{]*\{[^}]*display:\s*none/);
    assert.match(js, /function syncUploadControls/);
    assert.match(js, /input\.disabled = !saved/);
    assert.match(js, /adminPracticesAction\("upload_url"/);
    assert.match(js, /adminPracticesAction\("upload_confirm"/);
    assert.match(js, /urlData\.upload_url/);
  });
});
