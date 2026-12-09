/**
 * Persistent sessions, device binding, sliding renewal, immediate logout, email change.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";

const require = createRequire(import.meta.url);
const { createMemoryAuthStore } = require("../api/_lib/auth-store-memory.js");
const { createAuthService } = require("../api/_lib/auth-service.js");
const { createRateLimiter } = require("../api/_lib/rate-limit.js");
const { deviceKey } = require("../api/_lib/device.js");

function makeAuth(overrides = {}) {
  const store = overrides.store || createMemoryAuthStore();
  let lastCode = null;
  const env = {
    otpPepper: "test-pepper",
    sessionSecret: "test-session",
    csrfSecret: "test-csrf",
    sessionDays: 60,
    staffSessionHours: 8,
    reauthMinutes: 15,
    supportEmail: "curesoullife@gmail.com",
    supportUrl: "/contact",
    deliveryMode: "stub_ok"
  };
  let now = Date.UTC(2026, 11, 9, 12, 0, 0);
  const auth = createAuthService({
    store,
    env,
    deliverOtp: async (payload) => {
      lastCode = payload.code;
      return { ok: true };
    },
    ipLimiter: createRateLimiter({ windowMs: 60000, max: 100 }),
    accountLimiter: createRateLimiter({ windowMs: 60000, max: 100 }),
    now: () => now,
    randomDigits: () => "424242"
  });
  return {
    auth,
    store,
    env,
    getCode: () => lastCode,
    advance(ms) {
      now += ms;
    },
    setNow(ts) {
      now = ts;
    }
  };
}

async function register(ctx, email, ua) {
  const start = await ctx.auth.requestCode({ email, intent: "register", ip: "9.9.9.9" });
  return ctx.auth.verifyCode({
    email,
    intent: "register",
    code: ctx.getCode(),
    challenge_id: start.body.challenge_id,
    ip: "9.9.9.9",
    userAgent: ua || "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0",
    clientDeviceId: "device-a"
  });
}

describe("persistent member sessions", () => {
  test("stores device label and last use; slides expiry on resolve", async () => {
    const ctx = makeAuth();
    const verified = await register(ctx, "slide@example.com");
    assert.equal(verified.ok, true);
    const sessions = await ctx.store.listSessionsForUser(
      (await ctx.store.findVerifiedContactByEmail("slide@example.com")).user_id
    );
    assert.equal(sessions.length, 1);
    assert.match(sessions[0].device_label, /Chrome on Windows/);
    assert.ok(sessions[0].last_used_at);

    const firstExpiry = Date.parse(sessions[0].expires_at);
    ctx.advance(24 * 60 * 60 * 1000);
    const resolved = await ctx.auth.resolveSession(verified.sessionToken, {
      userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0",
      clientDeviceId: "device-a",
      renew: true,
      checkDevice: true
    });
    assert.equal(resolved.signed_in, true);
    assert.ok(resolved.renewedExpiresAt);
    assert.ok(Date.parse(resolved.renewedExpiresAt) > firstExpiry);
  });

  test("new device fingerprint requires OTP again (session rejected)", async () => {
    const ctx = makeAuth();
    const verified = await register(ctx, "dev@example.com");
    const bad = await ctx.auth.resolveSession(verified.sessionToken, {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1",
      clientDeviceId: "device-b",
      checkDevice: true,
      renew: false
    });
    assert.equal(bad.signed_in, false);
    assert.equal(bad.reason, "device_mismatch");
  });

  test("staff sessions use short TTL", async () => {
    const ctx = makeAuth();
    const verified = await register(ctx, "staff@example.com");
    const userId = (await ctx.store.findVerifiedContactByEmail("staff@example.com")).user_id;
    await ctx.store.grantRole(userId, "admin");
    // Sign in again after role grant
    const login = await ctx.auth.requestCode({
      email: "staff@example.com",
      intent: "login",
      ip: "9.9.9.9"
    });
    const again = await ctx.auth.verifyCode({
      email: "staff@example.com",
      intent: "login",
      code: ctx.getCode(),
      challenge_id: login.body.challenge_id,
      ip: "9.9.9.9",
      userAgent: "Mozilla/5.0 Staff",
      clientDeviceId: "staff-1"
    });
    assert.equal(again.body.session_kind, "staff");
    assert.equal(again.body.mfa_enrollment_required, true);
    const ttl = Date.parse(again.sessionExpiresAt) - Date.UTC(2026, 11, 9, 12, 0, 0);
    assert.ok(ttl <= 8 * 60 * 60 * 1000 + 1000);
    assert.ok(ttl > 7 * 60 * 60 * 1000);
    assert.ok(verified.ok);
  });
});

describe("logout blocks the next request immediately", () => {
  test("logout revokes even when not yet expired; next resolve fails", async () => {
    const ctx = makeAuth();
    const verified = await register(ctx, "out@example.com");
    await ctx.auth.logout(verified.sessionToken);
    const next = await ctx.auth.resolveSession(verified.sessionToken, {
      userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0",
      clientDeviceId: "device-a",
      renew: false
    });
    assert.equal(next.signed_in, false);
    assert.equal(next.reason, "revoked");
  });

  test("logout-all revokes using an already-expired token row", async () => {
    const ctx = makeAuth();
    const verified = await register(ctx, "all@example.com");
    const userId = (await ctx.store.findVerifiedContactByEmail("all@example.com")).user_id;
    const login = await ctx.auth.requestCode({
      email: "all@example.com",
      intent: "login",
      ip: "9.9.9.9"
    });
    const second = await ctx.auth.verifyCode({
      email: "all@example.com",
      intent: "login",
      code: ctx.getCode(),
      challenge_id: login.body.challenge_id,
      ip: "9.9.9.9",
      userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0",
      clientDeviceId: "device-a"
    });

    ctx.advance(61 * 24 * 60 * 60 * 1000);
    const expiredResolve = await ctx.auth.resolveSession(second.sessionToken, {
      userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0",
      clientDeviceId: "device-a",
      renew: false
    });
    assert.equal(expiredResolve.signed_in, false);
    assert.equal(expiredResolve.reason, "expired");

    const all = await ctx.auth.logoutAll(second.sessionToken);
    assert.equal(all.ok, true);
    const sessions = await ctx.store.listSessionsForUser(userId);
    assert.ok(sessions.every((s) => s.revoked_at));
    assert.ok(verified.ok);
  });
});

describe("email change needs reauth + old and new OTP", () => {
  test("blocks without recent reauth; completes with old and new verification", async () => {
    const ctx = makeAuth();
    const verified = await register(ctx, "old@example.com");
    const ua = {
      userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0",
      clientDeviceId: "device-a"
    };

    // Age past reauth window but keep session valid via renew false then clear reauth
    const session = await ctx.store.findSessionByTokenHash(
      require("../api/_lib/crypto-hash.js").hashSessionToken(ctx.env.sessionSecret, verified.sessionToken)
    );
    await ctx.store.touchSession(session.id, { reauth_at: new Date(Date.UTC(2026, 11, 1)).toISOString() });

    const blocked = await ctx.auth.startEmailChange(
      verified.sessionToken,
      { new_email: "new@example.com" },
      ua
    );
    assert.equal(blocked.ok, false);
    assert.equal(blocked.body.error, "reauth_required");

    const reauthReq = await ctx.auth.requestReauth(verified.sessionToken, ua);
    assert.equal(reauthReq.ok, true);
    const reauthOk = await ctx.auth.verifyReauth(
      verified.sessionToken,
      { challenge_id: reauthReq.body.challenge_id, code: ctx.getCode() },
      ua
    );
    assert.equal(reauthOk.ok, true);

    const started = await ctx.auth.startEmailChange(
      verified.sessionToken,
      { new_email: "new@example.com" },
      ua
    );
    assert.equal(started.ok, true);
    const oldOk = await ctx.auth.verifyEmailChangeOld(
      verified.sessionToken,
      {
        email_change_id: started.body.email_change_id,
        challenge_id: started.body.challenge_id,
        code: ctx.getCode()
      },
      ua
    );
    assert.equal(oldOk.ok, true);
    const newOk = await ctx.auth.verifyEmailChangeNew(
      verified.sessionToken,
      {
        email_change_id: started.body.email_change_id,
        challenge_id: oldOk.body.challenge_id,
        code: ctx.getCode()
      },
      ua
    );
    assert.equal(newOk.ok, true);
    assert.equal(await ctx.store.getPrimaryEmail(session.user_id), "new@example.com");
    assert.equal(deviceKey(ctx.env.otpPepper, ua.userAgent, ua.clientDeviceId).length, 64);
  });
});
