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

test("continue list links a module to its page and skips modules the member marked completed", async () => {
  const store = createMemoryAuthStore();
  const items = {
    "zz-lib-open-module": { id: "m1", slug: "zz-lib-open-module", title: "zz Module in progress", item_kind: "module", is_published: true },
    "zz-lib-done-module": { id: "m2", slug: "zz-lib-done-module", title: "zz Module declared done", item_kind: "module", is_published: true },
    "zz-lib-draft-module": { id: "m3", slug: "zz-lib-draft-module", title: "zz Draft", item_kind: "module", is_published: false },
    "test-learn-article": { id: "a1", slug: "test-learn-article", title: "TEST article", item_kind: "article", is_published: true }
  };
  store.listContentProgressForUser = async () => [
    { content_kind: "learning_item", content_key: "zz-lib-open-module", progress_pct: 0, declared_completed_at: null },
    { content_kind: "learning_item", content_key: "zz-lib-done-module", progress_pct: 0, declared_completed_at: "2026-12-10T00:00:00.000Z" },
    { content_kind: "learning_item", content_key: "zz-lib-draft-module", progress_pct: 0, declared_completed_at: null },
    { content_kind: "learning_item", content_key: "test-learn-article", progress_pct: 30, declared_completed_at: null }
  ];
  store.getLearningItemBySlug = async (slug) => items[slug] || null;

  const payload = await buildHomeDashboard(store, {
    signed_in: true,
    user: { id: "u1", display_id: "CSL-TEST-1", last_login_at: new Date().toISOString(), created_at: new Date().toISOString() },
    profile: { display_name: "zz Member" }
  });

  const list = payload.sections.continue_journey.items.map((i) => [i.content_key, i.href]);
  assert.deepEqual(list, [
    ["zz-lib-open-module", "/app/learn/module/?m=zz-lib-open-module"],
    ["test-learn-article", "/app/learn/"]
  ]);
});
