/**
 * HTTP handler wiring: CSRF gate, session cookie Set-Cookie, /me shape.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test, beforeEach } from "node:test";

const require = createRequire(import.meta.url);
const { resetRuntimeForTests, CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE } = require("../../api/_lib/runtime.js");
const { issueCsrf } = require("../../api/_lib/csrf.js");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const requestCode = require("../../api/_routes/auth/request-code.js");
const verifyCode = require("../../api/_routes/auth/verify-code.js");
const logout = require("../../api/_routes/auth/logout.js");
const me = require("../../api/_routes/auth/me.js");
const csrf = require("../../api/csrf.js");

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

describe("auth HTTP handlers", () => {
  const env = {
    otpPepper: "handler-pepper",
    sessionSecret: "handler-session",
    csrfSecret: "handler-csrf",
    sessionDays: 30,
    cookieSecure: false,
    supportEmail: "curesoullife@gmail.com",
    supportUrl: "/contact",
    deliveryMode: "stub_ok",
    isProduction: false
  };

  let codes;
  let store;

  beforeEach(() => {
    codes = ["654321", "654322", "654323"];
    store = createMemoryAuthStore();
    let lastCode = null;
    resetRuntimeForTests({
      env,
      store,
      skipProductionAssert: true,
      ipLimiter: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 50 }),
      accountLimiter: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 50 }),
      randomDigits: () => codes.shift() || "000000",
      deliverOtp: async (payload) => {
        lastCode = payload.code;
        return { ok: true };
      },
      captureOtp: null
    });
    // expose last code via closure on store for tests
    store._lastCode = () => lastCode;
    store._setLastCodeReader = (fn) => {
      lastCode = null;
      store._lastCode = fn;
    };
    // rebind deliver to update lastCode on the outer variable used by _lastCode
    resetRuntimeForTests({
      env,
      store,
      skipProductionAssert: true,
      ipLimiter: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 50 }),
      accountLimiter: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 50 }),
      randomDigits: () => codes.shift() || "000000",
      deliverOtp: async (payload) => {
        store.__code = payload.code;
        return { ok: true };
      }
    });
  });

  test("GET /api/csrf issues token cookie", async () => {
    const req = { method: "GET", headers: {} };
    const res = mockRes();
    await csrf(req, res);
    const body = parseJson(res);
    assert.equal(body.ok, true);
    assert.ok(body.csrf_token);
    assert.match(String(res.headers["set-cookie"]), new RegExp(CSRF_COOKIE));
  });

  test("POST request-code without CSRF is rejected", async () => {
    const req = {
      method: "POST",
      headers: { "content-length": "20" },
      body: { email: "a@example.com", intent: "register" }
    };
    const res = mockRes();
    await requestCode(req, res);
    assert.equal(res.statusCode, 403);
    assert.equal(parseJson(res).error, "csrf");
  });

  test("register verify sets session cookie; me reads it; logout clears", async () => {
    const token = issueCsrf(env.csrfSecret);
    const startReq = {
      method: "POST",
      headers: {
        cookie: CSRF_COOKIE + "=" + encodeURIComponent(token),
        [CSRF_HEADER]: token,
        "x-forwarded-for": "10.0.0.1"
      },
      body: { email: "handler@example.com", intent: "register" }
    };
    const startRes = mockRes();
    await requestCode(startReq, startRes);
    const startBody = parseJson(startRes);
    assert.equal(startBody.ok, true, JSON.stringify(startBody));

    const verifyReq = {
      method: "POST",
      headers: {
        cookie: CSRF_COOKIE + "=" + encodeURIComponent(token),
        [CSRF_HEADER]: token,
        "x-forwarded-for": "10.0.0.1"
      },
      body: {
        email: "handler@example.com",
        intent: "register",
        code: store.__code,
        challenge_id: startBody.challenge_id
      }
    };
    const verifyRes = mockRes();
    await verifyCode(verifyReq, verifyRes);
    const verifyBody = parseJson(verifyRes);
    assert.equal(verifyBody.ok, true, JSON.stringify(verifyBody));
    const setCookie = verifyRes.headers["set-cookie"];
    assert.match(String(setCookie), new RegExp(SESSION_COOKIE));

    const sessionMatch = String(Array.isArray(setCookie) ? setCookie.join(";") : setCookie).match(
      new RegExp(SESSION_COOKIE + "=([^;]+)")
    );
    assert.ok(sessionMatch);
    const sessionValue = decodeURIComponent(sessionMatch[1]);

    const meReq = {
      method: "GET",
      headers: { cookie: SESSION_COOKIE + "=" + encodeURIComponent(sessionValue) }
    };
    const meRes = mockRes();
    await me(meReq, meRes);
    const meBody = parseJson(meRes);
    assert.equal(meBody.signed_in, true);
    assert.match(meBody.member.display_id, /^CSL-M-\d{6}$/);
    assert.equal(meRes.headers["cache-control"], "no-store");

    const logoutReq = {
      method: "POST",
      headers: {
        cookie:
          CSRF_COOKIE +
          "=" +
          encodeURIComponent(token) +
          "; " +
          SESSION_COOKIE +
          "=" +
          encodeURIComponent(sessionValue),
        [CSRF_HEADER]: token
      },
      body: {}
    };
    const logoutRes = mockRes();
    await logout(logoutReq, logoutRes);
    assert.equal(parseJson(logoutRes).ok, true);
    assert.match(String(logoutRes.headers["set-cookie"]), /Max-Age=0/);
  });
});
