/**
 * MFA enroll/confirm/verify report the real session failure reason.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test, beforeEach } from "node:test";

const require = createRequire(import.meta.url);
const {
  resetRuntimeForTests,
  CSRF_COOKIE,
  CSRF_HEADER,
  SESSION_COOKIE
} = require("../../api/_lib/runtime.js");
const { issueCsrf } = require("../../api/_lib/csrf.js");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const requestCode = require("../../api/_routes/auth/request-code.js");
const verifyCode = require("../../api/_routes/auth/verify-code.js");
const mfa = require("../../api/_routes/auth/mfa.js");

const REASONS = [
  "missing",
  "invalid",
  "revoked",
  "expired",
  "device_mismatch",
  "suspended",
  "closed"
];
const ACTIONS = [
  { action: "enroll_start" },
  { action: "enroll_confirm", secret: "placeholder", code: "000000" },
  { action: "verify", code: "000000" }
];
const UA = "Mozilla/5.0 MfaReason";
const DEVICE = "mfa-reason-dev";

function mockRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    getHeader(name) {
      return headers[name.toLowerCase()];
    },
    end(body) {
      this.body = body;
    }
  };
}

function parseJson(res) {
  return JSON.parse(res.body);
}

function cookieFrom(res, name) {
  const setCookie = res.headers["set-cookie"];
  const raw = Array.isArray(setCookie) ? setCookie.join(";") : String(setCookie || "");
  const match = raw.match(new RegExp(name + "=([^;]+)"));
  return match ? decodeURIComponent(match[1]) : "";
}

function assertSafeFailure(body, reason, leaked) {
  assert.equal(body.ok, false);
  assert.equal(body.error, reason);
  const text = JSON.stringify(body);
  assert.equal(text.includes("token"), false);
  assert.equal(text.includes("cookie"), false);
  assert.equal(text.includes("hash"), false);
  (leaked || []).forEach(function (value) {
    if (value) assert.equal(text.includes(value), false);
  });
}

describe("MFA session failure reasons", () => {
  const env = {
    otpPepper: "mfa-reason-pepper",
    sessionSecret: "mfa-reason-session",
    csrfSecret: "mfa-reason-csrf",
    sessionDays: 30,
    staffSessionHours: 8,
    cookieSecure: false,
    supportEmail: "curesoullife@gmail.com",
    supportUrl: "/contact",
    deliveryMode: "stub_ok",
    isProduction: false
  };

  let store;
  let csrf;
  let nowMs;

  beforeEach(() => {
    store = createMemoryAuthStore();
    csrf = issueCsrf(env.csrfSecret);
    nowMs = Date.now();
    resetRuntimeForTests({
      env,
      store,
      skipProductionAssert: true,
      now: () => nowMs,
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      apiLimiter: createRateLimiter({ windowMs: 60000, max: 400 }),
      deliverOtp: async (payload) => {
        store.__code = payload.code;
        return { ok: true };
      }
    });
  });

  async function post(handler, body, extraHeaders) {
    const req = {
      method: "POST",
      headers: Object.assign(
        {
          cookie: CSRF_COOKIE + "=" + encodeURIComponent(csrf),
          [CSRF_HEADER]: csrf,
          "user-agent": UA,
          "x-csl-device-id": DEVICE,
          "x-forwarded-for": "10.0.0.21"
        },
        extraHeaders || {}
      ),
      body
    };
    const res = mockRes();
    await handler(req, res);
    return { status: res.statusCode, body: parseJson(res), res };
  }

  async function staffSession() {
    const email = "mfa.reason.admin@example.com";
    const start = await post(requestCode, { email, intent: "register" });
    const verify = await post(verifyCode, {
      email,
      intent: "register",
      code: store.__code,
      challenge_id: start.body.challenge_id,
      display_name: "MFA Admin"
    });
    const userId = (await store.findVerifiedContactByEmail(email)).user_id;
    await store.grantRole(userId, "admin", "owner");
    const loginStart = await post(requestCode, { email, intent: "login" });
    const login = await post(verifyCode, {
      email,
      intent: "login",
      code: store.__code,
      challenge_id: loginStart.body.challenge_id
    });
    return {
      userId,
      token: cookieFrom(login.res, SESSION_COOKIE)
    };
  }

  async function mfaPost(actionBody, sessionToken, extraHeaders) {
    const cookieParts = [CSRF_COOKIE + "=" + encodeURIComponent(csrf)];
    if (sessionToken) {
      cookieParts.push(SESSION_COOKIE + "=" + encodeURIComponent(sessionToken));
    }
    return post(
      mfa,
      actionBody,
      Object.assign(
        {
          cookie: cookieParts.join("; ")
        },
        extraHeaders || {}
      )
    );
  }

  async function applyReason(reason, session) {
    if (reason === "missing") return { token: "", headers: {} };
    if (reason === "invalid") return { token: "not-a-real-session-token", headers: {} };
    if (reason === "revoked") {
      await store.revokeAllSessionsForUser(session.userId);
      return { token: session.token, headers: {} };
    }
    if (reason === "expired") {
      for (const row of store._dump().sessions.values()) {
        row.expires_at = "2000-01-01T00:00:00.000Z";
      }
      return { token: session.token, headers: {} };
    }
    if (reason === "device_mismatch") {
      return {
        token: session.token,
        headers: { "x-csl-device-id": "other-browser-tab" }
      };
    }
    if (reason === "suspended") {
      await store.updateUser(session.userId, { status: "suspended" });
      return { token: session.token, headers: {} };
    }
    if (reason === "closed") {
      await store.updateUser(session.userId, { status: "closed" });
      return { token: session.token, headers: {} };
    }
    throw new Error("unknown reason");
  }

  test("signed-in staff can still start enrollment", async () => {
    const session = await staffSession();
    const start = await mfaPost({ action: "enroll_start" }, session.token);
    assert.equal(start.status, 200);
    assert.equal(start.body.ok, true);
    assert.ok(start.body.secret);
  });

  for (const reason of REASONS) {
    test("enroll, confirm, and verify report " + reason, async () => {
      const session = await staffSession();
      const applied = await applyReason(reason, session);
      for (const actionBody of ACTIONS) {
        const result = await mfaPost(actionBody, applied.token, applied.headers);
        assert.equal(result.status, 401, actionBody.action + " " + reason);
        assertSafeFailure(result.body, reason, [
          session.token,
          applied.token,
          csrf,
          env.sessionSecret,
          env.otpPepper
        ]);
      }
    });
  }
});
