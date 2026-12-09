/**
 * Part 03 security automated checks:
 * OTP limits, other-member access, role access, expired entitlement, logout-all.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { createMemoryAuthStore } = require("../api/_lib/auth-store-memory.js");
const { createAuthService } = require("../api/_lib/auth-service.js");
const { createRateLimiter } = require("../api/_lib/rate-limit.js");
const { requirePermission } = require("../api/_lib/authorize.js");
const { hasPermission: hasPerm } = require("../api/_lib/roles.js");
const {
  isEntitlementActive,
  hasActiveProductEntitlement
} = require("../api/_lib/entitlements.js");
const { encryptSecret, decryptSecret } = require("../api/_lib/totp.js");
const { applySecurityHeaders, applyLogoutClearSiteData } = require("../api/_lib/security-headers.js");

function makeAuth(overrides = {}) {
  const store = overrides.store || createMemoryAuthStore();
  let lastCode = null;
  let now = Date.UTC(2026, 11, 9, 16, 0, 0);
  const auth = createAuthService({
    store,
    env: {
      otpPepper: "sec-pepper",
      sessionSecret: "sec-session-secret",
      csrfSecret: "sec-csrf",
      sessionDays: 60,
      staffSessionHours: 8,
      reauthMinutes: 15,
      supportEmail: "curesoullife@gmail.com",
      supportUrl: "/contact"
    },
    deliverOtp: async (payload) => {
      lastCode = payload.code;
      return { ok: true };
    },
    ipLimiter: createRateLimiter({
      windowMs: 15 * 60 * 1000,
      max: overrides.ipMax == null ? 50 : overrides.ipMax
    }),
    accountLimiter: createRateLimiter({
      windowMs: 15 * 60 * 1000,
      max: overrides.accountMax == null ? 50 : overrides.accountMax
    }),
    now: () => now,
    randomDigits: overrides.randomDigits || (() => "424242")
  });
  return {
    auth,
    store,
    getCode: () => lastCode,
    advance(ms) {
      now += ms;
    },
    now: () => now
  };
}

async function register(ctx, email, device) {
  const start = await ctx.auth.requestCode({ email, intent: "register", ip: "8.8.8.8" });
  return ctx.auth.verifyCode({
    email,
    intent: "register",
    code: ctx.getCode(),
    challenge_id: start.body.challenge_id,
    display_name: email.split("@")[0],
    consents: { age_18: true, terms: true, privacy_notice: true },
    ip: "8.8.8.8",
    userAgent: "Mozilla/5.0 SecurityTest",
    clientDeviceId: device || "phone-shared"
  });
}

describe("OTP limits", () => {
  test("IP rate limit blocks further request-code", async () => {
    const ctx = makeAuth({ ipMax: 2 });
    await ctx.auth.requestCode({ email: "a@ex.com", intent: "register", ip: "1.2.3.4" });
    await ctx.auth.requestCode({ email: "b@ex.com", intent: "register", ip: "1.2.3.4" });
    const limited = await ctx.auth.requestCode({
      email: "c@ex.com",
      intent: "register",
      ip: "1.2.3.4"
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.body.scope, "ip");
  });

  test("account rate limit on verify-code", async () => {
    const ctx = makeAuth({ accountMax: 2, randomDigits: () => "111111" });
    const start = await ctx.auth.requestCode({
      email: "lim@ex.com",
      intent: "register",
      ip: "2.2.2.2"
    });
    // First two verifies consume account limiter (even invalid codes).
    await ctx.auth.verifyCode({
      email: "lim@ex.com",
      intent: "register",
      code: "000000",
      challenge_id: start.body.challenge_id,
      ip: "2.2.2.2"
    });
    await ctx.auth.verifyCode({
      email: "lim@ex.com",
      intent: "register",
      code: "000000",
      challenge_id: start.body.challenge_id,
      ip: "2.2.2.2"
    });
    const limited = await ctx.auth.verifyCode({
      email: "lim@ex.com",
      intent: "register",
      code: "111111",
      challenge_id: start.body.challenge_id,
      ip: "2.2.2.2"
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.body.scope, "account");
  });

  test("max 5 wrong OTP attempts per challenge", async () => {
    const ctx = makeAuth({ randomDigits: () => "999999" });
    const start = await ctx.auth.requestCode({
      email: "otp@ex.com",
      intent: "register",
      ip: "3.3.3.3"
    });
    for (let i = 0; i < 5; i += 1) {
      await ctx.auth.verifyCode({
        email: "otp@ex.com",
        intent: "register",
        code: "000000",
        challenge_id: start.body.challenge_id,
        ip: "3.3.3.3"
      });
    }
    const after = await ctx.auth.verifyCode({
      email: "otp@ex.com",
      intent: "register",
      code: "999999",
      challenge_id: start.body.challenge_id,
      ip: "3.3.3.3"
    });
    assert.ok(
      ["too_many_attempts", "challenge_cancelled", "invalid_code"].includes(after.body.error)
    );
  });
});

describe("other-member access", () => {
  test("member A session cannot resolve as member B", async () => {
    const ctx = makeAuth();
    const a = await register(ctx, "a@ex.com", "phone-1");
    const b = await register(ctx, "b@ex.com", "phone-1");
    const resolvedA = await ctx.auth.resolveSession(a.sessionToken, {
      userAgent: "Mozilla/5.0 SecurityTest",
      clientDeviceId: "phone-1",
      renew: false
    });
    const resolvedB = await ctx.auth.resolveSession(b.sessionToken, {
      userAgent: "Mozilla/5.0 SecurityTest",
      clientDeviceId: "phone-1",
      renew: false
    });
    assert.equal(resolvedA.signed_in, true);
    assert.equal(resolvedB.signed_in, true);
    assert.notEqual(resolvedA.user.id, resolvedB.user.id);
    assert.notEqual(resolvedA.user.display_id, resolvedB.user.display_id);

    // Preferences isolation in memory store
    await ctx.store.upsertNotificationPreferences(resolvedA.user.id, {
      wellness_emails: true
    });
    const prefsB = await ctx.store.getNotificationPreferences(resolvedB.user.id);
    assert.ok(!prefsB || prefsB.wellness_emails !== true);
  });
});

describe("role access", () => {
  test("support cannot export; privacy can; member cannot console", () => {
    assert.equal(
      hasPerm([{ role: "admin", admin_sub_role: "support" }], "admin:members_export"),
      false
    );
    assert.equal(
      hasPerm([{ role: "admin", admin_sub_role: "privacy" }], "admin:members_export"),
      true
    );
    assert.equal(hasPerm([{ role: "member" }], "admin:console"), false);
    const denied = requirePermission(
      { roles: ["member"], admin_sub_roles: [], mfa_verified: true, user: { id: "x" } },
      "admin:members"
    );
    assert.equal(denied.body.error, "forbidden");
  });
});

describe("expired entitlement", () => {
  test("expired or revoked entitlement denies paid access; other products stay", async () => {
    const store = createMemoryAuthStore();
    const entity = await store.createLegalEntity({ code: "e1", legal_name: "E1" });
    const paid = await store.upsertProduct({
      sku: "course-paid",
      title: "Paid",
      product_kind: "course",
      is_published: true,
      legal_entity_id: entity.id
    });
    const other = await store.upsertProduct({
      sku: "course-other",
      title: "Other",
      product_kind: "course",
      is_published: true,
      legal_entity_id: entity.id
    });
    const expired = await store.grantEntitlement({
      user_id: "u1",
      product_id: paid.id,
      source: "order",
      purchase_reference: "pay_x",
      status: "active",
      ends_at: new Date(Date.now() - 1000).toISOString()
    });
    await store.grantEntitlement({
      user_id: "u1",
      product_id: other.id,
      source: "order",
      purchase_reference: "pay_y",
      status: "active"
    });
    assert.equal(isEntitlementActive(expired), false);
    const deny = hasActiveProductEntitlement([expired], paid);
    assert.equal(deny.allowed, false);
    const rows = await store.listEntitlementsForUser("u1");
    const allow = hasActiveProductEntitlement(rows, other);
    assert.equal(allow.allowed, true);
  });
});

describe("logout-all", () => {
  test("logout-all revokes every session for the member immediately", async () => {
    const ctx = makeAuth();
    const first = await register(ctx, "multi@ex.com", "dev-a");
    const login = await ctx.auth.requestCode({
      email: "multi@ex.com",
      intent: "login",
      ip: "8.8.8.8"
    });
    const second = await ctx.auth.verifyCode({
      email: "multi@ex.com",
      intent: "login",
      code: ctx.getCode(),
      challenge_id: login.body.challenge_id,
      ip: "8.8.8.8",
      userAgent: "Mozilla/5.0 Other",
      clientDeviceId: "dev-b"
    });
    assert.equal(second.ok, true);
    const out = await ctx.auth.logoutAll(first.sessionToken);
    assert.equal(out.ok, true);
    const a = await ctx.auth.resolveSession(first.sessionToken, {
      userAgent: "Mozilla/5.0 SecurityTest",
      clientDeviceId: "dev-a",
      renew: false
    });
    const b = await ctx.auth.resolveSession(second.sessionToken, {
      userAgent: "Mozilla/5.0 Other",
      clientDeviceId: "dev-b",
      renew: false
    });
    assert.equal(a.signed_in, false);
    assert.equal(b.signed_in, false);
  });
});

describe("security headers, secrets, encryption, SW", () => {
  test("API security headers helper sets nosniff and frame deny", () => {
    const headers = {};
    const res = {
      setHeader(k, v) {
        headers[k] = v;
      }
    };
    applySecurityHeaders(res);
    applyLogoutClearSiteData(res);
    assert.equal(headers["X-Content-Type-Options"], "nosniff");
    assert.equal(headers["X-Frame-Options"], "DENY");
    assert.match(headers["Clear-Site-Data"], /cache/);
  });

  test("TOTP secrets encrypt and decrypt with session secret", () => {
    const packed = encryptSecret("sec-session-secret", "JBSWY3DPEHPK3PXP");
    assert.equal(packed.includes("JBSWY3DPEHPK3PXP"), false);
    assert.equal(decryptSecret("sec-session-secret", packed), "JBSWY3DPEHPK3PXP");
  });

  test("vercel.json declares HSTS and API no-store; no client supabase keys", () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    const flat = JSON.stringify(vercel);
    assert.match(flat, /Strict-Transport-Security/);
    assert.match(flat, /nosniff/);
    assert.match(flat, /\/api\/\(\.\*\)/);
    const envExample = fs.readFileSync(path.join(root, ".env.example"), "utf8");
    assert.match(envExample, /SUPABASE_SERVICE_ROLE_KEY/);
    const clientJs = fs.readFileSync(path.join(root, "js/auth-api.js"), "utf8");
    assert.doesNotMatch(clientJs, /SUPABASE_SERVICE_ROLE_KEY/);
    assert.match(clientJs, /x-csl-device-id/);
  });

  test("service worker denies /api and private app paths", () => {
    const sw = fs.readFileSync(path.join(root, "app/sw.js"), "utf8");
    assert.match(sw, /\/api\//);
    assert.match(sw, /app\/account/);
    assert.match(sw, /app\/admin/);
    assert.match(sw, /Never cache API/);
  });
});
