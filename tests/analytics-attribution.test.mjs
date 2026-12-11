/**
 * Attribution channels, GA allow-list, DB-only events, PII scrubbing.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Analytics = require("../js/csl-analytics.js");
const {
  sanitizeProperties,
  sanitizeAttribution,
  createAnalyticsService
} = require("../api/_lib/analytics-service.js");
const { createMemoryAuthStore } = require("../api/_lib/auth-store-memory.js");
const { createAuthService } = require("../api/_lib/auth-service.js");
const { createRateLimiter } = require("../api/_lib/rate-limit.js");

describe("channel attribution", () => {
  test("maps known UTM sources to channel keys", () => {
    assert.equal(
      Analytics.resolveChannel({ utm_source: "the_inner_wealth", utm_medium: "youtube" }, null),
      "inner_wealth"
    );
    assert.equal(
      Analytics.resolveChannel({ utm_source: "urban-sanyasi" }, null),
      "urban_sanyasi"
    );
    assert.equal(
      Analytics.resolveChannel({ utm_campaign: "sarvesh_mishra_show_ep12" }, null),
      "sarvesh_mishra_show"
    );
    assert.equal(
      Analytics.resolveChannel({ utm_source: "curesoullife_channel" }, null),
      "curesoullife_channel"
    );
    assert.equal(Analytics.resolveChannel({ utm_source: "google", gclid: "x" }, null), "google");
    assert.equal(Analytics.resolveChannel({ utm_source: "whatsapp" }, null), "whatsapp");
    assert.equal(
      Analytics.resolveChannel({ utm_source: null }, "partner.example.com"),
      "referral"
    );
  });

  test("sanitizeProps strips email phone otp answers health notes", () => {
    const clean = Analytics.sanitizeProps({
      page_path: "/register/",
      email: "a@b.c",
      phone: "999",
      otp: "123456",
      answers: { a: 1 },
      health: "x",
      notes: "secret",
      name: "Ada"
    });
    assert.equal(clean.page_path, "/register/");
    assert.equal(clean.email, undefined);
    assert.equal(clean.otp, undefined);
    assert.equal(clean.answers, undefined);
    assert.equal(clean.name, undefined);
  });
});

describe("analytics service + signup attach", () => {
  test("attaches attribution at register and stores activation in DB", async () => {
    const store = createMemoryAuthStore();
    let lastCode = null;
    const auth = createAuthService({
      store,
      env: {
        otpPepper: "p",
        sessionSecret: "s",
        csrfSecret: "c",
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
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 100 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 100 }),
      now: () => Date.UTC(2026, 11, 9, 15, 0, 0),
      randomDigits: () => "111111"
    });

    const start = await auth.requestCode({
      email: "attr@example.com",
      intent: "register",
      ip: "1.1.1.1"
    });
    const verified = await auth.verifyCode({
      email: "attr@example.com",
      intent: "register",
      code: lastCode,
      challenge_id: start.body.challenge_id,
      display_name: "Attr",
      consents: { age_18: true, terms: true, privacy_notice: true },
      attribution: {
        channel_key: "inner_wealth",
        landing_path: "/human-transformation/",
        utm_source: "the_inner_wealth",
        utm_medium: "youtube",
        captured_at: "2026-12-09T10:00:00.000Z"
      },
      ip: "1.1.1.1",
      userAgent: "Test",
      clientDeviceId: "d1"
    });
    assert.equal(verified.ok, true);
    const userId = (await store.findVerifiedContactByEmail("attr@example.com")).user_id;
    const attr = await store.getSignupAttribution(userId);
    assert.equal(attr.channel_key, "inner_wealth");
    assert.equal(attr.landing_path, "/human-transformation/");
    assert.equal(attr.utm_source, "the_inner_wealth");

    const events = Array.from(store._analyticsEvents.values());
    assert.ok(events.some((e) => e.event_name === "member_activation"));
  });

  test("server scrubber rejects forbidden property keys", () => {
    const cleaned = sanitizeProperties({
      path: "/app/",
      email: "x",
      member_id: "CSL-M-000001",
      display_id: "CSL-M-000001",
      user_id: "uuid",
      session_token: "secret",
      completion_rate: 0.5
    });
    assert.equal(cleaned.email, undefined);
    assert.equal(cleaned.member_id, undefined);
    assert.equal(cleaned.display_id, undefined);
    assert.equal(cleaned.user_id, undefined);
    assert.equal(cleaned.session_token, undefined);
    assert.equal(cleaned.completion_rate, 0.5);
    assert.equal(sanitizeAttribution({ channel_key: "not_a_channel" }).channel_key, null);
  });
});


describe("page protections", () => {
  test("consultation and assessment pages omit GTM", () => {
    const files = [
      "personal-guidance/index.html",
      "guidance/free-expert/index.html",
      "app/assessment/index.html",
      "programs/life-reset-check-in/index.html"
    ];
    files.forEach((rel) => {
      const html = fs.readFileSync(path.join(root, rel), "utf8");
      assert.doesNotMatch(html, /GTM-WL45HBQ3/);
      assert.match(html, /data-csl-no-third-party-analytics/);
    });
  });

  test("public home has consent-default denied ads and analytics until opt-in", () => {
    const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
    assert.match(html, /analytics_storage: 'denied'/);
    assert.match(html, /ad_storage: 'denied'/);
    assert.match(html, /ad_personalization: 'denied'/);
    assert.match(html, /\/js\/csl-analytics\.js/);
  });
});

describe("GA general allow-list", () => {
  test("includes funnel events; purchase reserved", () => {
    assert.equal(Analytics.GA_GENERAL_EVENTS.page_view, true);
    assert.equal(Analytics.GA_GENERAL_EVENTS.registration_start, true);
    assert.equal(Analytics.GA_GENERAL_EVENTS.verification_request, true);
    assert.equal(Analytics.GA_GENERAL_EVENTS.sign_up, true);
    assert.equal(Analytics.GA_GENERAL_EVENTS.login, true);
    assert.equal(Analytics.GA_GENERAL_EVENTS.purchase, true);
    assert.equal(Analytics.GA_GENERAL_EVENTS.member_activation, undefined);
  });
});
