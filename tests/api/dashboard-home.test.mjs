import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  detectPersona,
  orderForPersona,
  welcomeCopy,
  buildHomeDashboard
} = require("../../api/_lib/dashboard-home.js");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");

test("detectPersona prefers inactive then consultation then course then daily", () => {
  assert.equal(detectPersona({ signed_in: false }), "visitor");
  assert.equal(
    detectPersona({
      signed_in: true,
      inactive: true,
      has_upcoming_appointment: true,
      has_course: true,
      is_daily_member: true,
      has_journey: true
    }),
    "inactive"
  );
  assert.equal(
    detectPersona({
      signed_in: true,
      has_upcoming_appointment: true,
      has_course: true
    }),
    "consultation_customer"
  );
  assert.equal(
    detectPersona({ signed_in: true, has_course: true, is_daily_member: true }),
    "course_customer"
  );
  assert.equal(detectPersona({ signed_in: true, is_daily_member: true }), "daily_member");
  assert.equal(detectPersona({ signed_in: true, has_journey: true }), "returning");
  assert.equal(detectPersona({ signed_in: true }), "first_time");
});

test("appointment today pins upcoming_session after welcome", () => {
  const order = orderForPersona("returning", true);
  assert.equal(order[0], "welcome");
  assert.equal(order[1], "upcoming_session");
});

test("inactive welcome has no guilt wording", () => {
  const copy = welcomeCopy("inactive", "Omar");
  assert.match(copy.headline, /Welcome back/);
  assert.equal(copy.blurb, "Continue at your own pace.");
  assert.doesNotMatch(copy.blurb, /missed|failed|guilt|behind/i);
});

test("buildHomeDashboard works without preferences", async () => {
  const store = createMemoryAuthStore();
  const practiceId = "p1";
  store._practices = new Map([
    [
      practiceId,
      {
        id: practiceId,
        slug: "test-morning-breath",
        title: "Morning Breath (TEST)",
        duration_seconds: 600,
        publication_status: "published",
        is_published: true,
        sort_order: 1
      }
    ]
  ]);
  const today = new Date().toISOString().slice(0, 10);
  store._featured = new Map([
    [
      "f1",
      {
        id: "f1",
        schedule_date: today,
        practice_id: practiceId,
        is_published: true,
        sort_order: 0,
        headline: "TEST featured"
      }
    ]
  ]);

  const payload = await buildHomeDashboard(store, {
    signed_in: true,
    user: {
      id: "u1",
      display_id: "CSL-TEST-1",
      last_login_at: new Date().toISOString(),
      created_at: new Date().toISOString()
    },
    profile: { display_name: "Nisha First" }
  });

  assert.equal(payload.ok, true);
  assert.equal(payload.persona, "first_time");
  assert.ok(payload.sections.welcome);
  assert.match(payload.sections.welcome.headline, /Nisha/);
  assert.ok(payload.sections.today_practice);
  assert.ok(payload.sections.entry_cards);
  assert.ok(payload.sections.entry_cards.cards.length >= 6);
  assert.equal(payload.sections.my_learning, null);
  assert.equal(payload.sections.continue_journey, null);
  assert.ok(payload.meta.preferences_optional);
});
