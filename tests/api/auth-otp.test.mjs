/**
 * Auth OTP + session behaviour (memory store, no plain-text OTP retention).
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test, beforeEach } from "node:test";

const require = createRequire(import.meta.url);
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const { createAuthService } = require("../../api/_lib/auth-service.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const { createOtpHash, verifyOtpHash } = require("../../api/_lib/crypto-hash.js");
const { verifyCsrf, issueCsrf } = require("../../api/_lib/csrf.js");

function makeService(overrides = {}) {
  const store = overrides.store || createMemoryAuthStore();
  let lastCode = null;
  const captured = [];
  const env = {
    otpPepper: "test-pepper",
    sessionSecret: "test-session",
    csrfSecret: "test-csrf",
    sessionDays: 30,
    supportEmail: "curesoullife@gmail.com",
    supportUrl: "/contact",
    deliveryMode: "stub_ok"
  };
  const fixedCodes = overrides.codes ? overrides.codes.slice() : null;
  const auth = createAuthService({
    store,
    env,
    deliverOtp: async (payload) => {
      captured.push({ purpose: payload.purpose, challengeId: payload.challengeId });
      lastCode = payload.code;
      if (overrides.failDelivery) return { ok: false, error: "delivery_failed" };
      return { ok: true };
    },
    ipLimiter: createRateLimiter({ windowMs: 15 * 60 * 1000, max: overrides.ipMax || 50 }),
    accountLimiter: createRateLimiter({ windowMs: 15 * 60 * 1000, max: overrides.accountMax || 50 }),
    now: overrides.now,
    randomDigits: fixedCodes
      ? () => fixedCodes.shift() || "000000"
      : overrides.randomDigits
  });
  return {
    auth,
    store,
    env,
    getLastCode: () => lastCode,
    captured,
    clearCode: () => {
      lastCode = null;
    }
  };
}

describe("OTP hashing", () => {
  test("stores verifiable hash without retaining plain text form in pack", () => {
    const packed = createOtpHash("pepper", "123456");
    assert.equal(packed.includes("123456"), false);
    assert.equal(verifyOtpHash("pepper", "123456", packed), true);
    assert.equal(verifyOtpHash("pepper", "000000", packed), false);
  });
});

describe("CSRF", () => {
  test("accepts matching signed cookie and header", () => {
    const token = issueCsrf("secret");
    assert.equal(verifyCsrf("secret", token, token), true);
    assert.equal(verifyCsrf("secret", token, "other"), false);
  });
});

describe("request-code / verify-code flows", () => {
  /** @type {ReturnType<typeof makeService>} */
  let ctx;

  beforeEach(() => {
    ctx = makeService({ codes: ["111111", "222222", "333333", "444444", "555555", "666666"] });
  });

  test("unknown email at login points to registration", async () => {
    const res = await ctx.auth.requestCode({
      email: "new@example.com",
      intent: "login",
      ip: "1.1.1.1"
    });
    assert.equal(res.status, 404);
    assert.equal(res.body.error, "unknown_email");
    assert.equal(res.body.next, "register");
    assert.equal(ctx.getLastCode(), null);
  });

  test("register then login: existing verified email goes to login", async () => {
    const start = await ctx.auth.requestCode({
      email: "member@example.com",
      intent: "register",
      ip: "1.1.1.1"
    });
    assert.equal(start.ok, true);
    const code = ctx.getLastCode();
    assert.match(code, /^\d{6}$/);

    const verified = await ctx.auth.verifyCode({
      email: "member@example.com",
      intent: "register",
      code,
      challenge_id: start.body.challenge_id,
      ip: "1.1.1.1"
    });
    assert.equal(verified.ok, true);
    assert.match(verified.body.member.display_id, /^CSL-M-\d{6}$/);
    assert.ok(verified.sessionToken);

    const again = await ctx.auth.requestCode({
      email: "member@example.com",
      intent: "register",
      ip: "1.1.1.1"
    });
    assert.equal(again.status, 409);
    assert.equal(again.body.error, "existing_email");
    assert.equal(again.body.next, "login");
  });

  test("member profile and display_id are created only after verification", async () => {
    const start = await ctx.auth.requestCode({
      email: "late@example.com",
      intent: "register",
      ip: "1.1.1.1"
    });
    assert.equal((await ctx.store.findVerifiedContactByEmail("late@example.com")), null);
    assert.equal(ctx.store._dump().users.size, 0);

    await ctx.auth.verifyCode({
      email: "late@example.com",
      intent: "register",
      code: ctx.getLastCode(),
      challenge_id: start.body.challenge_id,
      ip: "1.1.1.1"
    });
    assert.equal(ctx.store._dump().users.size, 1);
    assert.ok(await ctx.store.findVerifiedContactByEmail("late@example.com"));
  });

  test("delivery failure offers retry and cancels challenge", async () => {
    const failing = makeService({ failDelivery: true, codes: ["121212"] });
    const res = await failing.auth.requestCode({
      email: "retry@example.com",
      intent: "register",
      ip: "2.2.2.2"
    });
    assert.equal(res.status, 502);
    assert.equal(res.body.error, "delivery_failed");
    assert.equal(res.body.retry, true);
    const open = await failing.store.findLatestOpenChallenge(
      // destination hash opaque — ensure no open challenge remains via dump
      "x",
      "register"
    );
    assert.equal(open, null);
    const challenges = [...failing.store._dump().challenges.values()];
    assert.equal(challenges.length, 1);
    assert.ok(challenges[0].cancelled_at);
  });

  test("new code cancels the old one; old code cannot be reused", async () => {
    let t = Date.now();
    const svc = makeService({
      codes: ["101010", "202020"],
      now: () => t
    });
    const first = await svc.auth.requestCode({
      email: "reuse@example.com",
      intent: "register",
      ip: "3.3.3.3"
    });
    const oldCode = svc.getLastCode();
    const oldId = first.body.challenge_id;

    t += 61_000;
    const second = await svc.auth.requestCode({
      email: "reuse@example.com",
      intent: "register",
      ip: "3.3.3.3"
    });
    const newCode = svc.getLastCode();
    assert.notEqual(oldId, second.body.challenge_id);

    const oldVerify = await svc.auth.verifyCode({
      email: "reuse@example.com",
      intent: "register",
      code: oldCode,
      challenge_id: oldId,
      ip: "3.3.3.3"
    });
    assert.equal(oldVerify.body.error, "challenge_cancelled");

    const ok = await svc.auth.verifyCode({
      email: "reuse@example.com",
      intent: "register",
      code: newCode,
      challenge_id: second.body.challenge_id,
      ip: "3.3.3.3"
    });
    assert.equal(ok.ok, true);

    const reuse = await svc.auth.verifyCode({
      email: "reuse@example.com",
      intent: "register",
      code: newCode,
      challenge_id: second.body.challenge_id,
      ip: "3.3.3.3"
    });
    assert.equal(reuse.body.error, "code_already_used");
  });

  test("resend cooldown is 60 seconds", async () => {
    let t = Date.now();
    const svc = makeService({ codes: ["111111", "222222"], now: () => t });
    const first = await svc.auth.requestCode({
      email: "cool@example.com",
      intent: "register",
      ip: "4.4.4.4"
    });
    assert.equal(first.ok, true);

    t += 10_000;
    const early = await svc.auth.requestCode({
      email: "cool@example.com",
      intent: "register",
      ip: "4.4.4.4"
    });
    assert.equal(early.body.error, "resend_cooldown");
    assert.ok(early.body.retry_after_seconds >= 1);
  });

  test("maximum 5 wrong attempts per challenge", async () => {
    const svc = makeService({ codes: ["999999"] });
    const start = await svc.auth.requestCode({
      email: "attempts@example.com",
      intent: "register",
      ip: "5.5.5.5"
    });
    for (let i = 0; i < 5; i += 1) {
      const res = await svc.auth.verifyCode({
        email: "attempts@example.com",
        intent: "register",
        code: "000000",
        challenge_id: start.body.challenge_id,
        ip: "5.5.5.5"
      });
      if (i < 4) assert.equal(res.body.error, "invalid_code");
      else assert.ok(["invalid_code", "too_many_attempts"].includes(res.body.error));
    }
    const final = await svc.auth.verifyCode({
      email: "attempts@example.com",
      intent: "register",
      code: "999999",
      challenge_id: start.body.challenge_id,
      ip: "5.5.5.5"
    });
    assert.ok(["challenge_cancelled", "too_many_attempts", "invalid_code"].includes(final.body.error));
  });

  test("rate limit by IP", async () => {
    const svc = makeService({ ipMax: 2, codes: ["111111", "222222", "333333"] });
    await svc.auth.requestCode({ email: "a@example.com", intent: "register", ip: "9.9.9.9" });
    await svc.auth.requestCode({ email: "b@example.com", intent: "register", ip: "9.9.9.9" });
    const limited = await svc.auth.requestCode({
      email: "c@example.com",
      intent: "register",
      ip: "9.9.9.9"
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.body.scope, "ip");
  });

  test("suspended account returns support instructions", async () => {
    const svc = makeService({ codes: ["123123"] });
    const start = await svc.auth.requestCode({
      email: "sus@example.com",
      intent: "register",
      ip: "6.6.6.6"
    });
    await svc.auth.verifyCode({
      email: "sus@example.com",
      intent: "register",
      code: svc.getLastCode(),
      challenge_id: start.body.challenge_id,
      ip: "6.6.6.6"
    });
    const user = [...svc.store._dump().users.values()][0];
    user.status = "suspended";

    const login = await svc.auth.requestCode({
      email: "sus@example.com",
      intent: "login",
      ip: "6.6.6.6"
    });
    assert.equal(login.status, 403);
    assert.equal(login.body.error, "suspended");
    assert.ok(login.body.support.email);
    assert.ok(login.body.support.message);
  });

  test("never merges on name or unverified email — second register with same name still creates separate path until verify", async () => {
    const svc = makeService({ codes: ["111111", "222222"] });
    const a = await svc.auth.requestCode({
      email: "one@example.com",
      intent: "register",
      ip: "7.7.7.7"
    });
    await svc.auth.verifyCode({
      email: "one@example.com",
      intent: "register",
      code: svc.getLastCode(),
      challenge_id: a.body.challenge_id,
      display_name: "Alex",
      ip: "7.7.7.7"
    });
    const b = await svc.auth.requestCode({
      email: "two@example.com",
      intent: "register",
      ip: "7.7.7.7"
    });
    const verified = await svc.auth.verifyCode({
      email: "two@example.com",
      intent: "register",
      code: svc.getLastCode(),
      challenge_id: b.body.challenge_id,
      display_name: "Alex",
      ip: "7.7.7.7"
    });
    assert.equal(verified.ok, true);
    assert.equal(svc.store._dump().users.size, 2);
  });
});

describe("session cookie endpoints behaviour", () => {
  test("expired session asks to sign in again", async () => {
    let t = Date.now();
    const svc = makeService({
      codes: ["424242"],
      now: () => t
    });
    svc.env.sessionDays = 1;

    const start = await svc.auth.requestCode({
      email: "sess@example.com",
      intent: "register",
      ip: "8.8.8.8"
    });
    const verified = await svc.auth.verifyCode({
      email: "sess@example.com",
      intent: "register",
      code: svc.getLastCode(),
      challenge_id: start.body.challenge_id,
      ip: "8.8.8.8"
    });
    const token = verified.sessionToken;

    const meOk = await svc.auth.me(token);
    assert.equal(meOk.body.signed_in, true);
    assert.match(meOk.body.member.display_id, /^CSL-M-/);

    t += 2 * 24 * 60 * 60 * 1000;
    const meExpired = await svc.auth.me(token);
    assert.equal(meExpired.status, 401);
    assert.equal(meExpired.body.error, "session_expired");
    assert.match(meExpired.body.message, /sign in again/i);
  });

  test("logout clears current session; logout-all revokes all", async () => {
    const codes = ["111111", "222222", "333333"];
    const svc = makeService({ codes });
    const start = await svc.auth.requestCode({
      email: "multi@example.com",
      intent: "register",
      ip: "1.2.3.4"
    });
    const v1 = await svc.auth.verifyCode({
      email: "multi@example.com",
      intent: "register",
      code: svc.getLastCode(),
      challenge_id: start.body.challenge_id,
      ip: "1.2.3.4"
    });

    const login = await svc.auth.requestCode({
      email: "multi@example.com",
      intent: "login",
      ip: "1.2.3.4"
    });
    const v2 = await svc.auth.verifyCode({
      email: "multi@example.com",
      intent: "login",
      code: svc.getLastCode(),
      challenge_id: login.body.challenge_id,
      ip: "1.2.3.4"
    });

    assert.equal((await svc.auth.me(v1.sessionToken)).body.signed_in, true);
    assert.equal((await svc.auth.me(v2.sessionToken)).body.signed_in, true);

    await svc.auth.logout(v1.sessionToken);
    assert.equal((await svc.auth.me(v1.sessionToken)).body.signed_in, false);
    assert.equal((await svc.auth.me(v2.sessionToken)).body.signed_in, true);

    const all = await svc.auth.logoutAll(v2.sessionToken);
    assert.equal(all.ok, true);
    assert.equal((await svc.auth.me(v2.sessionToken)).body.signed_in, false);
  });
});
