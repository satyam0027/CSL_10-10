/**
 * Sign-in, me, and MFA share one device-header reader.
 * Diagnostic logs must not contain secrets or raw device values.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { format } from "node:util";
import { describe, test, beforeEach, afterEach } from "node:test";

const require = createRequire(import.meta.url);
const {
  resetRuntimeForTests,
  SESSION_COOKIE,
  CSRF_COOKIE,
  CSRF_HEADER
} = require("../../api/_lib/runtime.js");
const { issueCsrf } = require("../../api/_lib/csrf.js");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const authCatchAll = require("../../api/auth/[...path].js");

const USER_ID = "11111111-1111-1111-1111-111111111111";
const EMAIL = "staff.device.flow@example.test";
const PASSWORD = "password1";
const UA = "Mozilla/5.0 DeviceFlowTest";
const DEVICE = "d_flowdeviceid99";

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

function lowerHeaders(headers) {
  const out = {};
  Object.keys(headers || {}).forEach(function (key) {
    out[String(key).toLowerCase()] = headers[key];
  });
  return out;
}

function diagnosticLines(lines) {
  return lines.filter(function (line) {
    return line.indexOf("[csl-auth] sign_in_ok") === 0 || line.indexOf("[csl-auth] device_mismatch") === 0;
  });
}

describe("sign-in me MFA device binding", () => {
  const env = {
    otpPepper: "device-flow-pepper",
    sessionSecret: "device-flow-session",
    csrfSecret: "device-flow-csrf",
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

  let store;
  let csrf;
  let logs;
  let originalInfo;

  beforeEach(async () => {
    store = createMemoryAuthStore();
    csrf = issueCsrf(env.csrfSecret);
    await store.createUserWithProfileAndContact({
      id: USER_ID,
      email: EMAIL,
      display_name: "Device Flow"
    });
    await store.grantRole(USER_ID, "admin", "owner");
    resetRuntimeForTests({
      env,
      store,
      skipProductionAssert: true,
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      apiLimiter: createRateLimiter({ windowMs: 60000, max: 400 }),
      supabaseClients: {
        anon: {
          auth: {
            signInWithPassword: async () => ({
              data: {
                user: {
                  id: USER_ID,
                  email: EMAIL,
                  email_confirmed_at: "2026-01-01T00:00:00Z"
                }
              },
              error: null
            }),
            signOut: async () => ({})
          }
        }
      }
    });
    logs = [];
    originalInfo = console.info;
    console.info = function () {
      logs.push(format.apply(null, arguments));
    };
  });

  afterEach(() => {
    console.info = originalInfo;
  });

  async function call(path, method, headers, body) {
    const res = mockRes();
    await authCatchAll(
      {
        method,
        query: { path: [path] },
        url: "/api/auth/" + path,
        headers: lowerHeaders(headers),
        body: body || {}
      },
      res
    );
    return { status: res.statusCode, body: parseJson(res), res };
  }

  function csrfHeaders(extra) {
    return Object.assign(
      {
        cookie: CSRF_COOKIE + "=" + encodeURIComponent(csrf),
        [CSRF_HEADER]: csrf,
        "user-agent": UA,
        "x-csl-device-id": DEVICE,
        "x-forwarded-for": "10.0.0.41"
      },
      extra || {}
    );
  }

  async function signIn() {
    return call("sign-in", "POST", csrfHeaders(), {
      email: EMAIL,
      password: PASSWORD
    });
  }

  function assertLogsSafe(sessionToken) {
    const lines = diagnosticLines(logs);
    assert.ok(lines.length >= 1);
    const blob = lines.join("\n");
    const forbidden = [DEVICE, UA, csrf, EMAIL, env.otpPepper, env.sessionSecret, env.csrfSecret, PASSWORD];
    if (sessionToken) forbidden.push(sessionToken);
    forbidden.forEach(function (value) {
      assert.equal(blob.includes(value), false, "diagnostic log leaked a forbidden value");
    });
    lines.forEach(function (line) {
      assert.equal(/cookie|token|csrf|email|pepper|user-agent text/i.test(line), false);
    });
  }

  test("matching sign-in, me, and MFA enroll succeed through the catch-all", async () => {
    const login = await signIn();
    assert.equal(login.status, 200);
    assert.equal(login.body.ok, true);
    const session = cookieFrom(login.res, SESSION_COOKIE);
    assert.ok(session);

    const me = await call("me", "GET", {
      cookie: SESSION_COOKIE + "=" + encodeURIComponent(session),
      "user-agent": UA,
      "x-csl-device-id": DEVICE
    });
    assert.equal(me.status, 200);
    assert.equal(me.body.signed_in, true);

    const mfa = await call(
      "mfa",
      "POST",
      {
        cookie:
          CSRF_COOKIE +
          "=" +
          encodeURIComponent(csrf) +
          "; " +
          SESSION_COOKIE +
          "=" +
          encodeURIComponent(session),
        [CSRF_HEADER]: csrf,
        "user-agent": UA,
        "x-csl-device-id": DEVICE
      },
      { action: "enroll_start" }
    );
    assert.equal(mfa.status, 200);
    assert.equal(mfa.body.ok, true);
    assert.ok(mfa.body.secret);

    const signInLog = diagnosticLines(logs).find(function (line) {
      return line.indexOf("[csl-auth] sign_in_ok") === 0;
    });
    assert.ok(signInLog);
    assert.match(signInLog, /route: 'sign-in'/);
    assert.match(signInLog, /device_header_present: true/);
    assert.match(signInLog, new RegExp("ua_length: " + UA.length));
    assert.match(signInLog, /presented_key_prefix: '[0-9a-f]{8}'/);
    assert.equal(signInLog.includes("stored_key_prefix"), false);
    assertLogsSafe(session);
  });

  test("MFA without the device header is device_mismatch while me still succeeds", async () => {
    const login = await signIn();
    const session = cookieFrom(login.res, SESSION_COOKIE);

    const me = await call("me", "GET", {
      cookie: SESSION_COOKIE + "=" + encodeURIComponent(session),
      "user-agent": UA,
      "x-csl-device-id": DEVICE
    });
    assert.equal(me.status, 200);
    assert.equal(me.body.signed_in, true);

    const mfa = await call(
      "mfa",
      "POST",
      {
        cookie:
          CSRF_COOKIE +
          "=" +
          encodeURIComponent(csrf) +
          "; " +
          SESSION_COOKIE +
          "=" +
          encodeURIComponent(session),
        [CSRF_HEADER]: csrf,
        "user-agent": UA
      },
      { action: "enroll_start" }
    );
    assert.equal(mfa.status, 401);
    assert.equal(mfa.body.error, "device_mismatch");

    const mismatchLog = diagnosticLines(logs).find(function (line) {
      return line.indexOf("[csl-auth] device_mismatch") === 0;
    });
    assert.ok(mismatchLog);
    assert.match(mismatchLog, /route: 'mfa'/);
    assert.match(mismatchLog, /device_header_present: false/);
    assert.match(mismatchLog, new RegExp("ua_length: " + UA.length));
    assert.match(mismatchLog, /presented_key_prefix: '[0-9a-f]{8}'/);
    assert.match(mismatchLog, /stored_key_prefix: '[0-9a-f]{8}'/);
    assertLogsSafe(session);
  });
});
