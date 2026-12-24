/**
 * Roles/permissions, TOTP MFA, per-product entitlements, legal entity gating.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";

const require = createRequire(import.meta.url);
const { createMemoryAuthStore } = require("../api/_lib/auth-store-memory.js");
const { createAuthService } = require("../api/_lib/auth-service.js");
const { createRateLimiter } = require("../api/_lib/rate-limit.js");
const {
  hasPermission,
  requiresMfa,
  normalizeGrants
} = require("../api/_lib/roles.js");
const {
  requirePermission,
  actorFromResolved
} = require("../api/_lib/authorize.js");
const {
  isProductActive,
  hasActiveProductEntitlement,
  isEntitlementActive
} = require("../api/_lib/entitlements.js");
const { totp, verifyTotp } = require("../api/_lib/totp.js");
const { buildMemberAccessContext } = require("../api/_lib/member-access-context.js");
const { access } = require("../api/_lib/access.js");

function makeAuth(overrides = {}) {
  const store = overrides.store || createMemoryAuthStore();
  let lastCode = null;
  const env = {
    otpPepper: "test-pepper",
    sessionSecret: "test-session-secret-for-mfa",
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
    now: () => now
  };
}

async function register(ctx, email) {
  const start = await ctx.auth.requestCode({ email, intent: "register", ip: "1.1.1.1" });
  return ctx.auth.verifyCode({
    email,
    intent: "register",
    code: ctx.getCode(),
    challenge_id: start.body.challenge_id,
    ip: "1.1.1.1",
    userAgent: "Mozilla/5.0 Test",
    clientDeviceId: "dev-1"
  });
}

async function login(ctx, email) {
  const start = await ctx.auth.requestCode({ email, intent: "login", ip: "1.1.1.1" });
  return ctx.auth.verifyCode({
    email,
    intent: "login",
    code: ctx.getCode(),
    challenge_id: start.body.challenge_id,
    ip: "1.1.1.1",
    userAgent: "Mozilla/5.0 Test",
    clientDeviceId: "dev-1"
  });
}

describe("roles access tables", () => {
  test("member cannot use admin console permission", () => {
    assert.equal(hasPermission([{ role: "member" }], "admin:console"), false);
    assert.equal(hasPermission([{ role: "admin" }], "admin:console"), true);
  });

  test("admin sub-roles are scoped; owner break-glass includes content", () => {
    assert.equal(
      hasPermission([{ role: "admin", admin_sub_role: "content" }], "admin:content"),
      true
    );
    assert.equal(
      hasPermission([{ role: "admin", admin_sub_role: "content" }], "admin:finance"),
      false
    );
    assert.equal(
      hasPermission([{ role: "admin", admin_sub_role: "owner" }], "admin:finance"),
      true
    );
  });

  test("expert and instructor permissions match guide tables", () => {
    assert.equal(hasPermission([{ role: "expert" }], "expert:calendar"), true);
    assert.equal(hasPermission([{ role: "expert" }], "instructor:courses_assigned"), false);
    assert.equal(hasPermission([{ role: "instructor" }], "instructor:enrolment_progress"), true);
    assert.equal(requiresMfa([{ role: "expert" }]), true);
    assert.equal(requiresMfa([{ role: "member" }]), false);
  });

  test("Part 8: the three expert:* permissions are expert-only (admin removed)", () => {
    for (const perm of ["expert:calendar", "expert:appointments_assigned", "expert:member_shared_fields"]) {
      assert.equal(hasPermission([{ role: "expert" }], perm), true, perm);
      assert.equal(hasPermission([{ role: "admin", admin_sub_role: "owner" }], perm), false, perm);
      assert.equal(hasPermission([{ role: "admin", admin_sub_role: "expert_ops" }], perm), false, perm);
      assert.equal(hasPermission([{ role: "staff" }], perm), false, perm);
      assert.equal(hasPermission([{ role: "member" }], perm), false, perm);
    }
  });

  test("requirePermission blocks staff without MFA", () => {
    const actor = {
      roles: ["admin"],
      admin_sub_roles: ["owner"],
      mfa_verified: false,
      user: { id: "u1" }
    };
    const denied = requirePermission(actor, "admin:owner");
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error, "mfa_required");
  });
});

describe("TOTP MFA for staff and experts", () => {
  test("elevated login uses short session and requires MFA enrollment", async () => {
    const ctx = makeAuth();
    await register(ctx, "expert@example.com");
    const userId = (await ctx.store.findVerifiedContactByEmail("expert@example.com")).user_id;
    await ctx.store.grantRole(userId, "expert");
    const again = await login(ctx, "expert@example.com");
    assert.equal(again.body.session_kind, "staff");
    assert.equal(again.body.mfa_enrollment_required, true);
    assert.equal(again.body.mfa_required, false);
    const ttl = Date.parse(again.sessionExpiresAt) - ctx.now();
    assert.ok(ttl <= 8 * 60 * 60 * 1000 + 1000);
  });

  test("enroll + verify sets mfa_verified_at", async () => {
    const ctx = makeAuth();
    await register(ctx, "admin@example.com");
    const userId = (await ctx.store.findVerifiedContactByEmail("admin@example.com")).user_id;
    await ctx.store.grantRole(userId, "admin", "owner");
    const again = await login(ctx, "admin@example.com");
    const start = await ctx.auth.startMfaEnrollment(again.sessionToken, {
      userAgent: "Mozilla/5.0 Test",
      clientDeviceId: "dev-1"
    });
    assert.equal(start.ok, true);
    const secret = start.body.secret;
    const code = totp(secret, ctx.now());
    const confirm = await ctx.auth.confirmMfaEnrollment(
      again.sessionToken,
      { secret, code },
      { userAgent: "Mozilla/5.0 Test", clientDeviceId: "dev-1" }
    );
    assert.equal(confirm.ok, true);
    assert.equal(confirm.body.mfa_verified, true);

    const resolved = await ctx.auth.resolveSession(again.sessionToken, {
      userAgent: "Mozilla/5.0 Test",
      clientDeviceId: "dev-1",
      renew: false
    });
    const roleRows = await ctx.store.listRoleGrants(userId);
    const actor = actorFromResolved(resolved, roleRows);
    assert.equal(actor.mfa_verified, true);
    assert.equal(requirePermission(actor, "admin:owner"), null);
  });

  test("members cannot enroll MFA", async () => {
    const ctx = makeAuth();
    const verified = await register(ctx, "member@example.com");
    const start = await ctx.auth.startMfaEnrollment(verified.sessionToken, {
      userAgent: "Mozilla/5.0 Test",
      clientDeviceId: "dev-1"
    });
    assert.equal(start.status, 403);
    assert.equal(start.body.error, "mfa_not_applicable");
  });
});

describe("per-product entitlements and legal entities", () => {
  test("product cannot publish without legal entity", async () => {
    const store = createMemoryAuthStore();
    await assert.rejects(
      () =>
        store.upsertProduct({
          sku: "course-a",
          title: "Course A",
          product_kind: "course",
          is_published: true
        }),
      /product_inactive_until_legal_entity/
    );
  });

  test("order/subscription entitlements require purchase_reference", async () => {
    const store = createMemoryAuthStore();
    const entity = await store.createLegalEntity({
      code: "entity-a",
      legal_name: "Entity A"
    });
    const product = await store.upsertProduct({
      sku: "course-b",
      title: "Course B",
      product_kind: "course",
      is_published: true,
      legal_entity_id: entity.id
    });
    await assert.rejects(
      () =>
        store.grantEntitlement({
          user_id: "u1",
          product_id: product.id,
          source: "order"
        }),
      /purchase_not_verified/
    );
  });

  test("expired entitlement removes only that benefit", async () => {
    const ctx = makeAuth();
    await register(ctx, "buyer@example.com");
    const userId = (await ctx.store.findVerifiedContactByEmail("buyer@example.com")).user_id;
    const entity = await ctx.store.createLegalEntity({
      code: "entity-b",
      legal_name: "Entity B"
    });
    const course = await ctx.store.upsertProduct({
      sku: "paid-course",
      title: "Paid Course",
      product_kind: "course",
      is_published: true,
      legal_entity_id: entity.id
    });
    const other = await ctx.store.upsertProduct({
      sku: "other-course",
      title: "Other Course",
      product_kind: "course",
      is_published: true,
      legal_entity_id: entity.id
    });
    await ctx.store.grantEntitlement({
      user_id: userId,
      product_id: course.id,
      source: "order",
      purchase_reference: "pay_test_1",
      status: "active",
      starts_at: new Date(ctx.now() - 60000).toISOString(),
      ends_at: new Date(ctx.now() - 1000).toISOString()
    });
    await ctx.store.grantEntitlement({
      user_id: userId,
      product_id: other.id,
      source: "order",
      purchase_reference: "pay_test_2",
      status: "active",
      starts_at: new Date(ctx.now() - 60000).toISOString(),
      ends_at: null
    });

    const user = await ctx.store.findUserById(userId);
    const member = await buildMemberAccessContext(ctx.store, user, ctx.now());
    assert.equal(member.entitlements.indexOf("paid-course"), -1);
    assert.ok(member.entitlements.indexOf("other-course") !== -1);

    const freeLib = access(member, "library:full");
    assert.equal(freeLib.allowed, true);

    const paid = access(member, {
      id: "content:paid-course",
      access_level: "paid_product",
      product_sku: "paid-course"
    });
    assert.equal(paid.allowed, false);
    const still = access(member, {
      id: "content:other-course",
      access_level: "paid_product",
      product_sku: "other-course"
    });
    assert.equal(still.allowed, true);
  });

  test("inactive product without entity denies even with entitlement row", () => {
    const product = { id: "p1", sku: "x", is_published: true, legal_entity_id: null };
    assert.equal(isProductActive(product), false);
    const decision = hasActiveProductEntitlement(
      [{ product_id: "p1", status: "active", starts_at: "2020-01-01", source: "manual" }],
      product
    );
    assert.equal(decision.allowed, false);
    assert.equal(decision.reason, "product_inactive_until_legal_entity");
  });

  test("usage limit exhausts access", () => {
    assert.equal(
      isEntitlementActive({
        status: "active",
        usage_limit: 2,
        usage_count: 2
      }),
      false
    );
  });
});

describe("normalizeGrants always includes free_member", () => {
  test("expert grant still lists free_member", () => {
    const grants = normalizeGrants([{ role: "expert" }]);
    assert.ok(grants.roles.indexOf("free_member") !== -1);
    assert.ok(grants.roles.indexOf("expert") !== -1);
  });

  test("legacy member and instructor map to free_member and staff", () => {
    const grants = normalizeGrants([{ role: "member" }, { role: "instructor" }]);
    assert.ok(grants.roles.indexOf("free_member") !== -1);
    assert.ok(grants.roles.indexOf("staff") !== -1);
  });
});

describe("totp helpers", () => {
  test("verify accepts current window", () => {
    const secret = "JBSWY3DPEHPK3PXP";
    const now = Date.UTC(2026, 11, 9, 12, 0, 0);
    const code = totp(secret, now);
    assert.equal(verifyTotp(secret, code, { now }), true);
    assert.equal(verifyTotp(secret, "000000", { now }), false);
  });
});
