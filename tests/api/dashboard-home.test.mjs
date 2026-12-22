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

test("continue list holds practices only; modules move to the one Continue learning card", async () => {
  const store = createMemoryAuthStore();
  const published = { item_kind: "module", publication_status: "published", is_published: true, access_level: "free_member", language: "en" };
  store.listPublishedModuleIndex = async () => [
    { ...published, id: "m1", slug: "zz-lib-open-module", title: "zz Module in progress", sequence_number: 902, estimated_minutes: 8 },
    { ...published, id: "m2", slug: "zz-lib-done-module", title: "zz Module declared done", sequence_number: 903 }
  ];
  store.listContentProgressForUser = async () => [
    { content_kind: "practice", content_key: "test-morning-breath", progress_pct: 40, completed: false },
    { content_kind: "learning_item", content_key: "zz-lib-open-module", progress_pct: 0, declared_completed_at: null },
    { content_kind: "learning_item", content_key: "test-learn-article", progress_pct: 30, declared_completed_at: null }
  ];
  store.listLearningProgressForUser = async () => [
    { user_id: "u1", content_kind: "learning_item", content_key: "zz-lib-done-module", content_id: "m2", declared_completed_at: "2026-12-10T00:00:00.000Z" }
  ];
  store.listRecentlyViewedLearningForUser = async () => [
    { user_id: "u1", item_kind: "learning_item", item_id: "m1", item_key: "zz-lib-open-module", viewed_at: "2026-12-11T00:00:00.000Z" }
  ];
  store.getPracticeBySlug = async (slug) =>
    slug === "test-morning-breath"
      ? { id: "p1", slug, title: "Morning Breath (TEST)", duration_seconds: 600, publication_status: "published", is_published: true }
      : null;
  let learningLookups = 0;
  store.getLearningItemBySlug = async () => {
    learningLookups += 1;
    return null;
  };

  const payload = await buildHomeDashboard(store, {
    signed_in: true,
    user: { id: "u1", display_id: "CSL-TEST-1", last_login_at: new Date().toISOString(), created_at: new Date().toISOString() },
    profile: { display_name: "zz Member" }
  });

  const list = (payload.sections.continue_journey ? payload.sections.continue_journey.items : []).map((i) => i.content_kind);
  assert.ok(list.every((kind) => kind === "practice"), JSON.stringify(list));
  assert.equal(learningLookups, 0, "no per-row learning lookups any more");
  assert.deepEqual(payload.sections.continue_learning, {
    mode: "continue",
    module: {
      slug: "zz-lib-open-module",
      title: "zz Module in progress",
      language: "en",
      estimated_minutes: 8,
      href: "/app/learn/module/?m=zz-lib-open-module"
    },
    href: "/app/learn/module/?m=zz-lib-open-module"
  });
  assert.ok(orderForPersona("returning", false).includes("continue_learning"));
});
