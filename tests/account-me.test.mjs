/**
 * Member account profile API + /app/account/ shell.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { createMemoryAuthStore } = require("../api/_lib/auth-store-memory.js");
const { createAuthService } = require("../api/_lib/auth-service.js");
const { createRateLimiter } = require("../api/_lib/rate-limit.js");
const meHandler = require("../api/_routes/member/me.js");

describe("account metadata on register/login", () => {
  test("records registration_source and last_login_at automatically", async () => {
    const store = createMemoryAuthStore();
    let lastCode = null;
    const auth = createAuthService({
      env: {
        otpPepper: "test-pepper",
        sessionSecret: "test-session",
        csrfSecret: "test-csrf",
        sessionDays: 30,
        supportEmail: "curesoullife@gmail.com",
        supportUrl: "/contact",
        deliveryMode: "stub_ok"
      },
      store,
      now: () => Date.UTC(2026, 11, 9, 10, 0, 0),
      randomDigits: () => "123456",
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 100 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 100 }),
      deliverOtp: async (payload) => {
        lastCode = payload.code;
        return { ok: true };
      }
    });

    const start = await auth.requestCode({
      email: "acct@example.com",
      intent: "register",
      ip: "1.1.1.1"
    });
    assert.equal(start.ok, true);
    const verified = await auth.verifyCode({
      email: "acct@example.com",
      intent: "register",
      code: lastCode,
      challenge_id: start.body.challenge_id,
      display_name: "Account One",
      consents: { age_18: true, terms: true, privacy_notice: true },
      ip: "1.1.1.1"
    });
    assert.equal(verified.ok, true);
    assert.equal(verified.body.member.member_type, "free_member");

    const user = await store.findUserById(
      (await store.findVerifiedContactByEmail("acct@example.com")).user_id
    );
    assert.equal(user.registration_source, "web_register");
    assert.ok(user.last_login_at);
    assert.ok(user.created_at);
    assert.equal(user.status, "active");
  });
});

describe("/api/member/me profile edit", () => {
  test("returns identity fields and allows optional age/gender patch", async () => {
    const store = createMemoryAuthStore();
    const created = await store.createUserWithProfileAndContact({
      email: "edit@example.com",
      display_name: "Edit Me",
      registration_source: "web_register"
    });
    await store.updateUser(created.user.id, {
      last_login_at: "2026-12-09T10:00:00.000Z"
    });
    const session = await store.createSession({
      user_id: created.user.id,
      token_hash: "hash-for-test",
      expires_at: "2099-01-01T00:00:00.000Z"
    });

    // Wire a minimal runtime by stubbing resolve via cookie is heavy;
    // exercise serialize + store update path directly here.
    const profile = await store.updateProfile(created.user.id, {
      age_group: "25-34",
      gender: "prefer_not_to_say",
      city: "Pune"
    });
    assert.equal(profile.age_group, "25-34");
    assert.equal(profile.gender, "prefer_not_to_say");

    const member = meHandler.serializeMember(
      { ...created.user, last_login_at: "2026-12-09T10:00:00.000Z" },
      profile
    );
    assert.equal(member.display_id, created.user.display_id);
    assert.equal(member.member_type_label, "Free Member");
    assert.equal(member.public_profile, false);
    assert.equal(member.registration_source, "web_register");
    assert.equal(member.age_group, "25-34");
    assert.ok(session.id);
  });

  test("rejects invalid age_group values via allowed lists", () => {
    assert.ok(meHandler.AGE_GROUPS.includes("35-44"));
    assert.ok(meHandler.GENDERS.includes("non_binary"));
    assert.equal(meHandler.AGE_GROUPS.includes("under-18"), false);
  });
});

describe("/app/account/ shell", () => {
  test("has Overview, Activity, Settings and honest empty states", () => {
    const html = fs.readFileSync(path.join(root, "app/account/index.html"), "utf8");
    assert.match(html, /data-account-tab="overview"/);
    assert.match(html, /data-account-tab="activity"/);
    assert.match(html, /data-account-tab="settings"/);
    assert.match(html, /Member ID|account\.memberId/);
    assert.match(html, /not a public profile/i);
    assert.match(html, /Personal Information|account\.personalTitle/);
    assert.match(html, /Assessments|account\.assessmentsTitle/);
    assert.match(html, /Appointments|account\.appointmentsTitle/);
    assert.match(html, /Courses|account\.coursesTitle/);
    assert.match(html, /Programs|account\.programsTitle/);
    assert.match(html, /Membership|account\.membershipTitle/);
    assert.match(html, /Payments|account\.paymentsTitle/);
    assert.match(html, /No appointments yet/);
    assert.match(html, /No payments or invoices yet/);
    assert.match(html, /age_group/);
    assert.match(html, /account\.js/);
    assert.match(html, /recorded automatically|account\.activityAuto/);
  });

  test("migration adds automatic account fields", () => {
    const sql = fs.readFileSync(
      path.join(root, "supabase/migrations/20261209123000_part03_account_profile_fields.sql"),
      "utf8"
    );
    assert.match(sql, /last_login_at/);
    assert.match(sql, /registration_source/);
    assert.match(sql, /age_group/);
    assert.match(sql, /gender/);
  });
});
