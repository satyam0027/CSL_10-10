/**
 * HTTP harness for the admin and member catch-alls: real auth (OTP sign-in,
 * staff MFA), real CSRF, the memory store, and a spy on the named store
 * methods so a test can prove no data was read before a permission check.
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const { resetRuntimeForTests } = require("../../api/_lib/runtime.js");
const { issueCsrf, CSRF_COOKIE, CSRF_HEADER } = require("../../api/_lib/csrf.js");
const { SESSION_COOKIE } = require("../../api/_lib/session-cookie.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const { totp } = require("../../api/_lib/totp.js");
const adminRouter = require("../../api/admin/[...path].js");
const memberRouter = require("../../api/member/[...path].js");

export async function httpHarness(opts) {
  const o = opts || {};
  const store = o.store || createMemoryAuthStore();
  let lastCode = null;
  const now = Date.UTC(2026, 11, 22, 10, 0, 0);
  const env = {
    otpPepper: "test-pepper",
    sessionSecret: "test-session-secret-step9",
    csrfSecret: "test-csrf-step9",
    sessionDays: 60,
    staffSessionHours: 8,
    reauthMinutes: 15,
    cookieSecure: false,
    supportEmail: "curesoullife@gmail.com",
    supportUrl: "/contact"
  };
  if (o.appEnv) env.appEnv = o.appEnv;
  if (o.isProduction != null) env.isProduction = o.isProduction;
  if (o.vercelEnv != null) env.vercelEnv = o.vercelEnv;
  const runtime = resetRuntimeForTests({
    store,
    env,
    skipProductionAssert: true,
    now: () => now,
    randomDigits: () => "424242",
    ipLimiter: createRateLimiter({ windowMs: 60000, max: 1000 }),
    accountLimiter: createRateLimiter({ windowMs: 60000, max: 1000 }),
    apiLimiter: createRateLimiter({ windowMs: 60000, max: 5000 }),
    deliverOtp: async (payload) => {
      lastCode = payload.code;
      return { ok: true };
    }
  });
  const auth = runtime.auth;
  const device = { userAgent: "Mozilla/5.0", clientDeviceId: "dev-step9" };

  async function login(email, intent) {
    const start = await auth.requestCode({ email, intent, ip: "1.1.1.1" });
    return auth.verifyCode(
      Object.assign(
        { email, intent, code: lastCode, challenge_id: start.body.challenge_id, ip: "1.1.1.1" },
        intent === "register" ? { display_name: "Pat" } : {},
        device
      )
    );
  }

  /**
   * role null = free member. role may be "staff", "admin:owner" (role:sub-role)
   * or a list of those for an account holding several grants. Returns { token, id }.
   */
  async function user(email, role, mfa) {
    const reg = await login(email, "register");
    const userId = (await store.findVerifiedContactByEmail(email)).user_id;
    if (!role) return { token: reg.sessionToken, id: userId };
    for (const grant of Array.isArray(role) ? role : [role]) {
      const [name, sub] = String(grant).split(":");
      await store.grantRole(userId, name, sub || null);
    }
    const session = await login(email, "login");
    if (mfa) {
      const enroll = await auth.startMfaEnrollment(session.sessionToken, device);
      await auth.confirmMfaEnrollment(
        session.sessionToken,
        { secret: enroll.body.secret, code: totp(enroll.body.secret, now) },
        device
      );
    }
    return { token: session.sessionToken, id: userId };
  }

  const calls = [];
  for (const name of o.spy || []) {
    const real = store[name].bind(store);
    store[name] = (...args) => {
      calls.push(name);
      return real(...args);
    };
  }

  function res() {
    return {
      statusCode: 200,
      headers: {},
      setHeader(k, v) {
        this.headers[k.toLowerCase()] = v;
      },
      getHeader(k) {
        return this.headers[k.toLowerCase()];
      },
      end(body) {
        this.body = body;
      }
    };
  }

  /** opts: method, token, url, query, body, bodyText, csrf (false = omit), router ("admin" | "member"). */
  async function call(c) {
    const headers = { "user-agent": "Mozilla/5.0", "x-csl-device-id": "dev-step9" };
    const cookies = [];
    if (c.token) cookies.push(SESSION_COOKIE + "=" + c.token);
    if (c.method === "POST" && c.csrf !== false) {
      const csrf = issueCsrf(env.csrfSecret);
      cookies.push(CSRF_COOKIE + "=" + csrf);
      headers[CSRF_HEADER] = csrf;
      headers["content-type"] = "application/json";
    }
    if (cookies.length) headers.cookie = cookies.join("; ");
    if (c.bodyText != null) headers["content-length"] = String(Buffer.byteLength(c.bodyText));
    const response = res();
    const router = c.router === "member" ? memberRouter : adminRouter;
    await router(
      { method: c.method || "GET", url: c.url, query: c.query, headers, body: c.body },
      response
    );
    let parsed = null;
    try {
      parsed = JSON.parse(response.body || "null");
    } catch (_e) {
      parsed = null;
    }
    return { status: response.statusCode, body: parsed, raw: response.body, headers: response.headers };
  }

  return { store, user, call, calls, env };
}
