/**
 * Protected admin members: totals, search, suspend/restore, export permissions.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";

const require = createRequire(import.meta.url);
const { createMemoryAuthStore } = require("../api/_lib/auth-store-memory.js");
const { createAuthService } = require("../api/_lib/auth-service.js");
const { createRateLimiter } = require("../api/_lib/rate-limit.js");
const { createAdminMembersService } = require("../api/_lib/admin-members-service.js");
const { hasPermission } = require("../api/_lib/roles.js");
const { actorFromResolved, requirePermission } = require("../api/_lib/authorize.js");
const { totp } = require("../api/_lib/totp.js");

function makeAuth() {
  const store = createMemoryAuthStore();
  let lastCode = null;
  let now = Date.UTC(2026, 11, 9, 12, 0, 0);
  const env = {
    otpPepper: "test-pepper",
    sessionSecret: "test-session-secret-admin",
    csrfSecret: "test-csrf",
    sessionDays: 60,
    staffSessionHours: 8,
    reauthMinutes: 15,
    supportEmail: "curesoullife@gmail.com",
    supportUrl: "/contact"
  };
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
    now: () => now,
    advance(ms) {
      now += ms;
    }
  };
}

async function register(ctx, email, name) {
  const start = await ctx.auth.requestCode({ email, intent: "register", ip: "2.2.2.2" });
  return ctx.auth.verifyCode({
    email,
    intent: "register",
    code: ctx.getCode(),
    challenge_id: start.body.challenge_id,
    display_name: name || "Member",
    ip: "2.2.2.2",
    userAgent: "Mozilla/5.0 AdminTest",
    clientDeviceId: "admin-dev"
  });
}

async function elevateWithMfa(ctx, email, role, sub) {
  const userId = (await ctx.store.findVerifiedContactByEmail(email)).user_id;
  await ctx.store.grantRole(userId, role, sub || null);
  const login = await ctx.auth.requestCode({ email, intent: "login", ip: "2.2.2.2" });
  const verified = await ctx.auth.verifyCode({
    email,
    intent: "login",
    code: ctx.getCode(),
    challenge_id: login.body.challenge_id,
    ip: "2.2.2.2",
    userAgent: "Mozilla/5.0 AdminTest",
    clientDeviceId: "admin-dev"
  });
  const start = await ctx.auth.startMfaEnrollment(verified.sessionToken, {
    userAgent: "Mozilla/5.0 AdminTest",
    clientDeviceId: "admin-dev"
  });
  const code = totp(start.body.secret, ctx.now());
  await ctx.auth.confirmMfaEnrollment(
    verified.sessionToken,
    { secret: start.body.secret, code },
    { userAgent: "Mozilla/5.0 AdminTest", clientDeviceId: "admin-dev" }
  );
  return { userId, sessionToken: verified.sessionToken };
}

describe("admin members permissions", () => {
  test("support can use members console; only privacy/owner can export", () => {
    assert.equal(
      hasPermission([{ role: "admin", admin_sub_role: "support" }], "admin:members"),
      true
    );
    assert.equal(
      hasPermission([{ role: "admin", admin_sub_role: "support" }], "admin:members_export"),
      false
    );
    assert.equal(
      hasPermission([{ role: "admin", admin_sub_role: "privacy" }], "admin:members_export"),
      true
    );
    assert.equal(
      hasPermission([{ role: "admin", admin_sub_role: "owner" }], "admin:members_export"),
      true
    );
  });
});

describe("admin members service", () => {
  test("totals and search use real store data", async () => {
    const ctx = makeAuth();
    await register(ctx, "a@example.com", "Ada");
    await register(ctx, "b@example.com", "Ben");
    const bId = (await ctx.store.findVerifiedContactByEmail("b@example.com")).user_id;
    await ctx.store.updateUser(bId, { status: "suspended" });
    await ctx.store.updateProfile(bId, { country_code: "IN" });

    const entity = await ctx.store.createLegalEntity({
      code: "ent",
      legal_name: "Entity"
    });
    const product = await ctx.store.upsertProduct({
      sku: "life-reset",
      title: "Life Reset",
      product_kind: "program",
      is_published: true,
      legal_entity_id: entity.id
    });
    const aId = (await ctx.store.findVerifiedContactByEmail("a@example.com")).user_id;
    await ctx.store.grantEntitlement({
      user_id: aId,
      product_id: product.id,
      source: "order",
      purchase_reference: "pay_1",
      status: "active"
    });

    const service = createAdminMembersService({ store: ctx.store });
    const totals = await service.totals();
    assert.equal(totals.members, 2);
    assert.equal(totals.verified, 2);
    assert.equal(totals.active, 1);
    assert.equal(totals.paid, 1);

    const byName = await service.search({ q: "Ada" });
    assert.equal(byName.total, 1);
    assert.equal(byName.rows[0].display_name, "Ada");

    const byCountry = await service.search({ country_code: "IN" });
    assert.equal(byCountry.total, 1);

    const byProduct = await service.search({ product: "life-reset" });
    assert.equal(byProduct.total, 1);
    assert.equal(byProduct.rows[0].paid, true);
  });

  test("suspend revokes sessions; restore reactivates", async () => {
    const ctx = makeAuth();
    const member = await register(ctx, "m@example.com", "Mo");
    const adminReg = await register(ctx, "support@example.com", "Support");
    await elevateWithMfa(ctx, "support@example.com", "admin", "support");

    const service = createAdminMembersService({ store: ctx.store });
    const memberUser = await ctx.store.findUserByDisplayId(
      (await ctx.store.findUserById(
        (await ctx.store.findVerifiedContactByEmail("m@example.com")).user_id
      )).display_id
    );
    const adminId = (await ctx.store.findVerifiedContactByEmail("support@example.com")).user_id;

    const suspended = await service.setStatus(adminId, memberUser.display_id, "suspended");
    assert.equal(suspended.ok, true);
    assert.equal(suspended.body.member.status, "suspended");

    const resolved = await ctx.auth.resolveSession(member.sessionToken, {
      userAgent: "Mozilla/5.0 AdminTest",
      clientDeviceId: "admin-dev",
      renew: false
    });
    assert.equal(resolved.signed_in, false);

    const restored = await service.setStatus(adminId, memberUser.display_id, "active");
    assert.equal(restored.body.member.status, "active");
    assert.ok(adminReg.ok);
  });

  test("export requires privacy permission and is audited; marketing excludes non-consent", async () => {
    const ctx = makeAuth();
    await register(ctx, "yes@example.com", "Yes");
    await register(ctx, "no@example.com", "No");
    const yesId = (await ctx.store.findVerifiedContactByEmail("yes@example.com")).user_id;
    await ctx.store.upsertNotificationPreferences(yesId, { wellness_emails: true });
    await ctx.store.appendConsentEvent({
      user_id: yesId,
      consent_type: "wellness_emails",
      action: "accepted",
      notice_version: "v1",
      source: "settings"
    });

    const service = createAdminMembersService({ store: ctx.store });
    const privacyId = (
      await (async () => {
        await register(ctx, "privacy@example.com", "Priv");
        return elevateWithMfa(ctx, "privacy@example.com", "admin", "privacy");
      })()
    ).userId;

    const actorDenied = {
      roles: ["admin"],
      admin_sub_roles: ["support"],
      mfa_verified: true,
      user: { id: "x" }
    };
    assert.equal(requirePermission(actorDenied, "admin:members_export").body.error, "forbidden");

    const exported = await service.exportMembers(privacyId, {});
    assert.equal(exported.ok, true);
    assert.ok(exported.body.row_count >= 2);
    assert.equal(Object.prototype.hasOwnProperty.call(exported.body.rows[0], "age_group"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(exported.body.rows[0], "gender"), false);

    const marketing = await service.exportMarketing(privacyId, "wellness_emails");
    assert.equal(marketing.ok, true);
    assert.equal(marketing.body.row_count, 1);
    assert.equal(marketing.body.rows[0].contact, "yes@example.com");
    assert.equal(Object.prototype.hasOwnProperty.call(marketing.body.rows[0], "gender"), false);

    const audits = ctx.store._auditLogs
      ? Array.from(ctx.store._auditLogs.values())
      : [];
    // memory store keeps audit via writeAuditLog
    const logs = [];
    if (ctx.store.writeAuditLog) {
      // re-read by searching known actions through a second export check
    }
    const after = await service.exportMembers(privacyId, { status: "active" });
    assert.equal(after.ok, true);
    // Ensure audit helper was invoked by checking store map if present
    const map = ctx.store._auditLogs;
    assert.ok(map);
    const actions = Array.from(map.values()).map((r) => r.action);
    assert.ok(actions.indexOf("members_export") !== -1);
    assert.ok(actions.indexOf("marketing_export") !== -1);
  });
});

describe("admin members page exists", () => {
  test("HTML route is present and noindex", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const html = fs.readFileSync(
      path.join(root, "app/admin/members/index.html"),
      "utf8"
    );
    assert.match(html, /noindex/);
    assert.match(html, /data-admin-members/);
    assert.match(html, /Marketing export/);
  });
});
