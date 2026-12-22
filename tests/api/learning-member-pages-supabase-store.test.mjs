/**
 * Part 7 Step 6 — the module index read and the Saved / history / Home card /
 * progress functions over the Supabase store, run against a PostgREST double
 * whose columns come from supabase/migrations.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { COLUMNS, createPostgrestDouble } from "../helpers/postgrest-double.mjs";

const require = createRequire(import.meta.url);
const { createSupabaseAuthStore } = require("../../api/_lib/auth-store-supabase.js");
const {
  createLearningLibraryService,
  SAVED_MODULE_KEYS,
  SAVED_UNAVAILABLE_KEYS,
  HISTORY_KEYS
} = require("../../api/_lib/learning-library-service.js");
const { createActivityService } = require("../../api/_lib/activity-service.js");
const { buildHomeDashboard } = require("../../api/_lib/dashboard-home.js");

const USER_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const USER_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const APPROVER = "cccccccc-0000-4000-8000-00000000000c";
// The module index is a list read: no lesson text, staff or approval columns.
const FORBIDDEN_COLUMNS =
  /approved_by|approved_at|rights_confirmed|content_version|media_id|metadata|reviewer|author|written_content|key_insights|reflection_questions|daily_action|references_list|summary|\*/;

function seed(double) {
  const domain = { id: crypto.randomUUID(), slug: "understanding-the-human-being", title_en: "zz Understanding", title_hi: "zz समझ", sort_order: 1 };
  double.rowsOf("knowledge_domains").push(domain);
  const items = {};
  const add = (slug, status, seq, extra) => {
    const row = Object.assign(
      {
        id: crypto.randomUUID(),
        slug,
        title: "zz " + slug,
        summary: "zz summary " + slug,
        item_kind: "module",
        publication_status: status,
        is_published: status === "published",
        access_level: "free_member",
        sort_order: seq,
        sequence_number: seq,
        module_code: "CSL-KM-" + seq,
        language: "en",
        estimated_minutes: 12,
        knowledge_domain_id: domain.id,
        written_content: "zz SECRET lesson text",
        reviewer_name: "zz Reviewer",
        rights_confirmed: true,
        approved_by: APPROVER,
        approved_at: "2026-12-01T00:00:00.000Z",
        metadata: { secret: "zz-staff-note" }
      },
      extra || {}
    );
    double.rowsOf("learning_items").push(row);
    items[slug] = row;
    return row;
  };
  add("zz-pub-a", "published", 902);
  add("zz-pub-b", "published", 904, { language: "hi", title: "zz हिंदी" });
  add("zz-pub-c", "published", 905);
  add("zz-draft", "draft", 903);
  add("zz-flag-off", "published", 906, { is_published: false });
  add("zz-open", "published", 907, { access_level: "open" });
  add("zz-article", "published", 908, { item_kind: "article" });
  return { domain, items };
}

// Older Part 3/4 member reads that still use select("*"); not changed in Step 6.
const OLDER_STAR_TABLES = new Set(["sessions", "saved_items", "recently_viewed", "content_progress", "module_status", "practices"]);

function assertOpsAgainstMigrations(d) {
  assert.ok(d.ops.length > 0);
  d.ops.forEach((o) => {
    assert.equal(o.error, null, o.table + " " + o.op + ": " + JSON.stringify(o.error));
    if (o.select === "*") {
      assert.ok(OLDER_STAR_TABLES.has(o.table), "select * on " + o.table);
      return;
    }
    if (o.select) {
      o.select.split(",").forEach((c) => assert.ok(COLUMNS[o.table] && COLUMNS[o.table].has(c.trim()), o.table + "." + c));
    }
    (o.keys || []).forEach((k) => assert.ok(COLUMNS[o.table].has(k), o.table + " write key " + k));
  });
  const learningReads = d.ops.filter((o) => o.table === "learning_items");
  learningReads.forEach((o) => assert.notEqual(o.select, "*", "learning_items is never read with *"));
}

describe("Step 6 Supabase store reads (PostgREST double)", () => {
  test("listPublishedModuleIndex selects only migration columns, nothing staff-only, published modules only, by sequence", async () => {
    const d = createPostgrestDouble();
    seed(d);
    const store = createSupabaseAuthStore(d.client);
    const rows = await store.listPublishedModuleIndex(500);
    assertOpsAgainstMigrations(d);
    assert.equal(d.ops.length, 1);
    assert.doesNotMatch(d.ops[0].select, FORBIDDEN_COLUMNS, d.ops[0].select);
    assert.deepEqual(rows.map((r) => r.slug), ["zz-pub-a", "zz-pub-b", "zz-pub-c", "zz-open"]);
    rows.forEach((r) => {
      assert.equal("written_content" in r || "approved_by" in r || "reviewer_name" in r || "metadata" in r, false);
    });
  });

  test("Saved, history, Home card, completion and recent run over the Supabase store with no column errors", async () => {
    const d = createPostgrestDouble();
    const { items } = seed(d);
    const a = items["zz-pub-a"];
    const b = items["zz-pub-b"];
    const draft = items["zz-draft"];
    d.rowsOf("saved_items").push(
      { id: crypto.randomUUID(), user_id: USER_A, item_kind: "learning_item", item_id: a.id, item_key: a.slug, saved_at: "2026-12-03T00:00:00Z" },
      { id: crypto.randomUUID(), user_id: USER_A, item_kind: "learning_item", item_id: draft.id, item_key: draft.slug, saved_at: "2026-12-02T00:00:00Z" },
      { id: crypto.randomUUID(), user_id: USER_B, item_kind: "learning_item", item_id: b.id, item_key: b.slug, saved_at: "2026-12-04T00:00:00Z" }
    );
    d.rowsOf("recently_viewed").push(
      { id: crypto.randomUUID(), user_id: USER_A, item_kind: "learning_item", item_id: b.id, item_key: b.slug, viewed_at: "2026-12-05T00:00:00Z" },
      { id: crypto.randomUUID(), user_id: USER_A, item_kind: "learning_item", item_id: draft.id, item_key: draft.slug, viewed_at: "2026-12-06T00:00:00Z" },
      { id: crypto.randomUUID(), user_id: USER_B, item_kind: "learning_item", item_id: a.id, item_key: a.slug, viewed_at: "2026-12-07T00:00:00Z" }
    );
    d.rowsOf("content_progress").push(
      { id: crypto.randomUUID(), user_id: USER_A, content_kind: "learning_item", content_key: a.slug, content_id: a.id, declared_completed_at: "2026-12-04T00:00:00Z", completed: false, progress_pct: 0 },
      { id: crypto.randomUUID(), user_id: USER_A, content_kind: "learning_item", content_key: draft.slug, content_id: draft.id, declared_completed_at: "2026-12-04T00:00:00Z", completed: false, progress_pct: 0 },
      { id: crypto.randomUUID(), user_id: USER_B, content_kind: "learning_item", content_key: b.slug, content_id: b.id, declared_completed_at: "2026-12-04T00:00:00Z", completed: false, progress_pct: 0 }
    );
    const store = createSupabaseAuthStore(d.client);
    const learning = createLearningLibraryService(store);
    const activity = createActivityService({ store });

    const saved = (await activity.getSaved(USER_A)).saved;
    assert.deepEqual(Object.keys(saved[0]).sort(), SAVED_MODULE_KEYS.slice().sort());
    assert.equal(saved[0].slug, "zz-pub-a");
    assert.equal(saved[0].progress, "completed");
    assert.equal(saved[0].knowledge_domain.slug, "understanding-the-human-being");
    assert.deepEqual(Object.keys(saved[1]).sort(), SAVED_UNAVAILABLE_KEYS.slice().sort());
    assert.equal(saved.length, 2, "member B's saved row is not returned");

    const history = (await activity.getHistory(USER_A, 40)).learning;
    assert.deepEqual(history.map((h) => [h.slug, h.activity]), [["zz-pub-b", "opened"], ["zz-pub-a", "completed"]]);
    history.forEach((h) => assert.deepEqual(Object.keys(h).sort(), HISTORY_KEYS.slice().sort()));

    const card = await learning.continueLearningForMember(USER_A);
    assert.deepEqual([card.mode, card.module.slug], ["continue", "zz-pub-b"]);

    const progress = await activity.getProgressSummary(USER_A);
    assert.deepEqual(progress.modules, { completed: 1, published: 3 });
    assert.equal(progress.ranges.all.learning_modules, 1);

    const recent = (await activity.getRecent(USER_A)).recent;
    assert.deepEqual(recent.map((r) => r.item_key), ["zz-pub-b"]);

    const text = JSON.stringify({ saved, history, card, progress, recent });
    assert.doesNotMatch(text, /SECRET|zz-staff-note|zz Reviewer|approved|zz-draft|zz-open|zz-article/);
    assert.doesNotMatch(text, new RegExp(APPROVER));
    assertOpsAgainstMigrations(d);
  });

  test("Home over the Supabase store returns the card and no per-row learning lookups", async () => {
    const d = createPostgrestDouble();
    seed(d);
    const store = createSupabaseAuthStore(d.client);
    const payload = await buildHomeDashboard(store, {
      signed_in: true,
      user: { id: USER_A, display_id: "CSL-TEST-A", last_login_at: new Date().toISOString(), created_at: new Date().toISOString() },
      profile: { display_name: "zz Member" }
    });
    assert.equal(payload.sections.continue_learning.mode, "start");
    assert.equal(payload.sections.continue_learning.module.slug, "zz-pub-a");
    // One Step 6 module index read. The other learning_items read is the older
    // Part 4 "newest learning" slice (listNewestPublishedLearningItems), unchanged.
    const learningReads = d.ops.filter((o) => o.table === "learning_items" && o.select !== "*");
    assert.equal(learningReads.length, 1, learningReads.map((o) => o.select).join(" | "));
    learningReads.forEach((o) => assert.doesNotMatch(o.select, FORBIDDEN_COLUMNS));
    assert.ok(d.ops.filter((o) => o.table === "learning_items").length <= 2, "no per-row learning lookups");
    d.ops
      .filter((o) => ["learning_items", "content_progress", "recently_viewed", "saved_items"].includes(o.table))
      .forEach((o) => {
        assert.equal(o.error, null, o.table + ": " + JSON.stringify(o.error));
        if (o.select && o.select !== "*") o.select.split(",").forEach((c) => assert.ok(COLUMNS[o.table].has(c.trim()), o.table + "." + c));
      });
  });
});
