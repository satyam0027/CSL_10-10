import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  resolveTodayPractice,
  buildRecommendations,
  safeInsightTags,
  DISCLAIMER
} = require("../../api/_lib/recommendations.js");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");

function seedCatalog(store) {
  const now = new Date().toISOString();
  store._practices = new Map([
    [
      "p1",
      {
        id: "p1",
        slug: "test-morning-breath",
        title: "Morning Breath (TEST)",
        duration_seconds: 600,
        publication_status: "published",
        is_published: true,
        sort_order: 1,
        created_at: now,
        metadata: { tags: ["breath", "rest"] }
      }
    ],
    [
      "p2",
      {
        id: "p2",
        slug: "test-yoga-nidra-short",
        title: "Yoga Nidra Short (TEST)",
        duration_seconds: 1200,
        publication_status: "published",
        is_published: true,
        sort_order: 2,
        created_at: now,
        metadata: { tags: ["sleep", "rest"] }
      }
    ],
    [
      "p3",
      {
        id: "p3",
        slug: "test-focus-reset",
        title: "Focus Reset (TEST)",
        duration_seconds: 480,
        publication_status: "published",
        is_published: true,
        sort_order: 3,
        created_at: now,
        metadata: { tags: ["clarity"] }
      }
    ]
  ]);
  // Learning items are suggested only as published free_member modules (Part 7 Step 7).
  const module = {
    item_kind: "module",
    publication_status: "published",
    is_published: true,
    access_level: "free_member",
    language: "en",
    estimated_minutes: 8
  };
  store._learningItems = new Map([
    [
      "l1",
      Object.assign({}, module, {
        id: "l1",
        slug: "test-learn-rest",
        title: "Rest Literacy (TEST)",
        sequence_number: 901,
        created_at: now,
        metadata: { tags: ["rest", "learning"] }
      })
    ],
    [
      "l2",
      Object.assign({}, module, {
        id: "l2",
        slug: "test-learn-nidra-intro",
        title: "Yoga Nidra Intro (TEST)",
        sequence_number: 902,
        created_at: now,
        metadata: { tags: ["sleep", "learning"] }
      })
    ]
  ]);
  store._recommendationMap = new Map([
    [
      "m0",
      {
        map_key: "today_default",
        source_kind: "segment",
        source_value: "today_default",
        target_kind: "practice",
        target_ref: "test-morning-breath",
        weight: 100,
        is_active: true
      }
    ],
    [
      "m1",
      {
        map_key: "org_general_1",
        source_kind: "segment",
        source_value: "general",
        target_kind: "practice",
        target_ref: "test-morning-breath",
        weight: 20,
        is_active: true
      }
    ],
    [
      "m2",
      {
        map_key: "org_general_2",
        source_kind: "segment",
        source_value: "org_pick",
        target_kind: "practice",
        target_ref: "test-yoga-nidra-short",
        weight: 18,
        is_active: true
      }
    ],
    [
      "m3",
      {
        map_key: "interest_rest",
        source_kind: "interest",
        source_value: "rest",
        target_kind: "practice",
        target_ref: "test-yoga-nidra-short",
        weight: 40,
        is_active: true
      }
    ],
    [
      "m4",
      {
        map_key: "tag_sleep",
        source_kind: "tag",
        source_value: "sleep",
        target_kind: "learning_item",
        target_ref: "test-learn-nidra-intro",
        weight: 36,
        is_active: true
      }
    ],
    [
      "m5",
      {
        map_key: "tag_clarity",
        source_kind: "tag",
        source_value: "clarity",
        target_kind: "practice",
        target_ref: "test-focus-reset",
        weight: 34,
        is_active: true
      }
    ],
    [
      "m6",
      {
        map_key: "org_learn",
        source_kind: "segment",
        source_value: "general",
        target_kind: "learning_item",
        target_ref: "test-learn-rest",
        weight: 16,
        is_active: true
      }
    ]
  ]);
}

test("safeInsightTags strips clinical words", () => {
  const tags = safeInsightTags({
    suggestion_tags: ["sleep", "diagnose_anxiety", "rest", "cure_insomnia"]
  });
  assert.deepEqual(tags, ["sleep", "rest"]);
});

test("disclaimer never promises treatment", () => {
  assert.match(DISCLAIMER, /not a diagnosis/i);
  assert.doesNotMatch(DISCLAIMER, /will cure|guaranteed|treat your/i);
});

test("Today's Practice uses featured_schedule then default map", async () => {
  const store = createMemoryAuthStore();
  seedCatalog(store);
  const today = new Date().toISOString().slice(0, 10);

  store._featured = new Map([
    [
      "f1",
      {
        id: "f1",
        schedule_date: today,
        practice_id: "p2",
        is_published: true,
        headline: "Featured today"
      }
    ]
  ]);
  const featured = await resolveTodayPractice(store, today);
  assert.equal(featured.source, "featured_schedule");
  assert.equal(featured.practice.slug, "test-yoga-nidra-short");

  store._featured = new Map();
  const fallback = await resolveTodayPractice(store, today);
  assert.ok(["default_map", "default_published"].includes(fallback.source));
  assert.ok(fallback.practice);
});

test("Recommended returns 3–6 rule items; no interests uses org picks", async () => {
  const store = createMemoryAuthStore();
  seedCatalog(store);
  const out = await buildRecommendations(store, { userId: null });
  assert.ok(out);
  assert.ok(out.items.length >= 3);
  assert.ok(out.items.length <= 6);
  assert.equal(out.used_interests, false);
  assert.equal(out.engine, "rule_map_v1");
  assert.ok(out.items.some(function (i) {
    return i.reason === "org_pick" || i.reason === "newest";
  }));
});

test("Recommended uses interests and activity tags via recommendation_map", async () => {
  const store = createMemoryAuthStore();
  seedCatalog(store);
  const userId = "u-rec";
  store._prefs = new Map([
    [
      userId + "::dashboard",
      {
        user_id: userId,
        preference_key: "dashboard",
        interests: ["rest"],
        preference_value: {}
      }
    ]
  ]);
  store._activityEvents = new Map([
    [
      "a1",
      {
        user_id: userId,
        event_type: "practice_progress",
        subject_kind: "practice",
        subject_key: "test-focus-reset",
        occurred_at: new Date().toISOString()
      }
    ]
  ]);

  const out = await buildRecommendations(store, { userId: userId });
  assert.ok(out.items.length >= 3);
  assert.equal(out.used_interests, true);
  const slugs = out.items.map(function (i) {
    return i.item.slug;
  });
  assert.ok(slugs.includes("test-yoga-nidra-short"));
});

test("Assessment tags only apply with assessment_processing consent", async () => {
  const store = createMemoryAuthStore();
  seedCatalog(store);
  const userId = "u-assess";
  store._assessments = new Map([
    [
      "as1",
      {
        id: "as1",
        user_id: userId,
        assessment_key: "life_reset",
        status: "completed",
        insights: { suggestion_tags: ["sleep"] },
        answers: { should_never_surface: true },
        completed_at: new Date().toISOString()
      }
    ]
  ]);

  const without = await buildRecommendations(store, { userId: userId });
  assert.equal(without.used_assessment_tags, false);

  store._consentEvents = new Map([
    [
      "c1",
      {
        user_id: userId,
        consent_type: "assessment_processing",
        action: "accepted",
        occurred_at: new Date().toISOString()
      }
    ]
  ]);
  const withConsent = await buildRecommendations(store, { userId: userId });
  assert.equal(withConsent.used_assessment_tags, true);
  assert.ok(
    withConsent.items.some(function (i) {
      return i.item.slug === "test-learn-nidra-intro" || i.reason === "assessment_tag";
    })
  );
});
