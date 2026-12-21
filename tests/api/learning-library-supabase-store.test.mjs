/**
 * Part 7 Step 4 — the Supabase store methods used by the member learning library,
 * run against a PostgREST double whose columns come from supabase/migrations.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { COLUMNS, createPostgrestDouble } from "../helpers/postgrest-double.mjs";

const require = createRequire(import.meta.url);
const { createSupabaseAuthStore } = require("../../api/_lib/auth-store-supabase.js");
const { createLearningLibraryService, CARD_KEYS } = require("../../api/_lib/learning-library-service.js");

const USER_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const USER_B = "bbbbbbbb-0000-4000-8000-00000000000b";

const DOMAINS = [
  "understanding-the-human-being",
  "living-well",
  "meaning-and-inner-development",
  "relationships-and-society",
  "future-and-contribution"
];
const DIMENSIONS = ["body", "mind", "emotion", "energy", "relationships", "purpose", "work", "consciousness", "legacy"];

function seed(double) {
  const domains = DOMAINS.map((slug, i) => {
    const row = { id: crypto.randomUUID(), slug, title_en: "zz " + slug, title_hi: "zz हिंदी " + (i + 1), sort_order: i + 1 };
    double.rowsOf("knowledge_domains").push(row);
    return row;
  });
  const dims = DIMENSIONS.map((key, i) => {
    const row = { id: crypto.randomUUID(), key, title_en: key, title_hi: null, sort_order: i + 1 };
    double.rowsOf("hos_dimensions").push(row);
    return row;
  });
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
        knowledge_domain_id: domains[seq % 5].id,
        main_media_kind: "none",
        knowledge_types: ["practical_exercise"],
        written_content: "zz-secret-body",
        reviewer_name: "zz Reviewer",
        rights_confirmed: true,
        content_version: 3
      },
      extra || {}
    );
    double.rowsOf("learning_items").push(row);
    double.rowsOf("learning_item_dimensions").push({ learning_item_id: row.id, dimension_id: dims[1].id });
    items[slug] = row;
    return row;
  };
  add("zz-pub-a", "published", 902);
  add("zz-pub-b", "published", 903, { language: "hi" });
  add("zz-draft", "draft", 907);
  add("zz-review", "in_review", 908);
  add("zz-unpublished", "unpublished", 909);
  add("zz-archived", "archived", 910);
  // Inconsistent row: status says published but the flag is off. Must not be listed.
  add("zz-flag-off", "published", 911, { is_published: false });
  double.rowsOf("learning_items").push({
    id: crypto.randomUUID(),
    slug: "test-learn-article",
    title: "Test article",
    item_kind: "article",
    publication_status: "published",
    is_published: true,
    sort_order: 1
  });
  return { domains, dims, items };
}

describe("learning library Supabase store methods (PostgREST double)", () => {
  test("every select column exists in the migrations and no select uses *", async () => {
    const d = createPostgrestDouble();
    const { items } = seed(d);
    const store = createSupabaseAuthStore(d.client);
    await store.listPublishedLibraryModules(500);
    await store.listLearningItemDimensionLinks([items["zz-pub-a"].id]);
    await store.listLearningProgressForUser(USER_A, 1000);
    await store.listSavedLearningItemsForUser(USER_A, 1000);
    await store.listRecentlyViewedLearningForUser(USER_A, 1000);
    const tables = ["learning_items", "learning_item_dimensions", "content_progress", "saved_items", "recently_viewed"];
    tables.forEach((t) => assert.ok(COLUMNS[t], t + " is defined in a migration"));
    const ops = d.ops.filter((o) => tables.includes(o.table));
    assert.equal(ops.length, 5);
    ops.forEach((o) => {
      assert.equal(o.op, "select");
      assert.equal(o.error, null, o.table + ": " + JSON.stringify(o.error));
      assert.notEqual(o.select, "*", o.table + " must use explicit columns");
      o.select.split(",").forEach((c) => assert.ok(COLUMNS[o.table].has(c.trim()), o.table + "." + c));
    });
    assert.ok(COLUMNS.content_progress.has("declared_completed_at"));
  });

  test("library select never asks for module bodies, reviewers, rights or versions", async () => {
    const d = createPostgrestDouble();
    seed(d);
    await createSupabaseAuthStore(d.client).listPublishedLibraryModules(500);
    const op = d.ops.find((o) => o.table === "learning_items");
    assert.doesNotMatch(
      op.select,
      /written_content|key_insights|reflection_questions|daily_action|references_list|author_name|reviewer_name|expert_|rights_confirmed|approved_|content_version|youtube_video_id|media_id|metadata/
    );
  });

  test("draft, in_review, unpublished, archived, flag-off and non-module rows are never returned", async () => {
    const d = createPostgrestDouble();
    seed(d);
    const rows = await createSupabaseAuthStore(d.client).listPublishedLibraryModules(500);
    assert.deepEqual(
      rows.map((r) => r.slug).sort(),
      ["zz-pub-a", "zz-pub-b"]
    );
    rows.forEach((r) => {
      assert.equal(r.item_kind, "module");
      assert.equal(r.publication_status, "published");
      assert.equal(r.is_published, true);
      assert.equal("written_content" in r, false);
    });
  });

  test("dimension links are read in chunks of 100 and an empty list makes no request", async () => {
    const d = createPostgrestDouble();
    seed(d);
    const store = createSupabaseAuthStore(d.client);
    assert.deepEqual(await store.listLearningItemDimensionLinks([]), []);
    assert.equal(d.ops.length, 0);
    const ids = Array.from({ length: 230 }, () => crypto.randomUUID());
    await store.listLearningItemDimensionLinks(ids);
    const linkOps = d.ops.filter((o) => o.table === "learning_item_dimensions");
    assert.equal(linkOps.length, 3);
    linkOps.forEach((o) => assert.equal(o.error, null));
  });

  test("per-member reads are filtered by user and by learning kinds", async () => {
    const d = createPostgrestDouble();
    const { items } = seed(d);
    const a = items["zz-pub-a"];
    d.rowsOf("saved_items").push(
      { id: crypto.randomUUID(), user_id: USER_A, item_kind: "learning_item", item_id: a.id, item_key: a.slug, saved_at: "2026-12-01T00:00:00Z" },
      { id: crypto.randomUUID(), user_id: USER_B, item_kind: "learning_item", item_id: a.id, item_key: a.slug, saved_at: "2026-12-01T00:00:00Z" },
      { id: crypto.randomUUID(), user_id: USER_A, item_kind: "practice", item_id: crypto.randomUUID(), item_key: "p", saved_at: "2026-12-01T00:00:00Z" }
    );
    d.rowsOf("content_progress").push(
      { id: crypto.randomUUID(), user_id: USER_A, content_kind: "learning_item", content_key: a.slug, content_id: a.id, declared_completed_at: "2026-12-02T00:00:00Z" },
      { id: crypto.randomUUID(), user_id: USER_A, content_kind: "practice", content_key: "p", content_id: null, declared_completed_at: null },
      { id: crypto.randomUUID(), user_id: USER_B, content_kind: "learning_item", content_key: "zz-pub-b", content_id: null, declared_completed_at: null }
    );
    d.rowsOf("recently_viewed").push(
      { id: crypto.randomUUID(), user_id: USER_B, item_kind: "learning_item", item_id: a.id, item_key: a.slug, viewed_at: "2026-12-03T00:00:00Z" }
    );
    const store = createSupabaseAuthStore(d.client);
    const saved = await store.listSavedLearningItemsForUser(USER_A);
    assert.equal(saved.length, 1);
    assert.deepEqual(Object.keys(saved[0]).sort(), ["item_id", "item_key", "saved_at"]);
    const progress = await store.listLearningProgressForUser(USER_A);
    assert.equal(progress.length, 1);
    assert.equal(progress[0].content_kind, "learning_item");
    assert.deepEqual(await store.listRecentlyViewedLearningForUser(USER_A), []);
  });

  test("the service over the Supabase store returns cards, domains and counts for member A only", async () => {
    const d = createPostgrestDouble();
    const { items } = seed(d);
    const b = items["zz-pub-b"];
    d.rowsOf("content_progress").push({
      id: crypto.randomUUID(),
      user_id: USER_A,
      content_kind: "learning_item",
      content_key: b.slug,
      content_id: b.id,
      declared_completed_at: "2026-12-02T00:00:00Z"
    });
    d.rowsOf("saved_items").push({
      id: crypto.randomUUID(),
      user_id: USER_B,
      item_kind: "learning_item",
      item_id: b.id,
      item_key: b.slug,
      saved_at: "2026-12-01T00:00:00Z"
    });
    const service = createLearningLibraryService(createSupabaseAuthStore(d.client));
    const result = await service.libraryForMember({ id: USER_A });
    assert.equal(result.status, 200);
    const body = result.body;
    assert.deepEqual(body.modules.map((m) => m.slug), ["zz-pub-a", "zz-pub-b"]);
    body.modules.forEach((m) => assert.deepEqual(Object.keys(m).sort(), CARD_KEYS.slice().sort()));
    assert.deepEqual(body.counts, { available: 2, completed: 1 });
    assert.equal(body.modules[1].progress, "completed");
    assert.equal(body.modules[1].saved, false);
    assert.equal(body.modules[1].language, "hi");
    assert.deepEqual(body.modules[0].hos_dimensions, ["mind"]);
    assert.equal(body.domains.length, 5);
    assert.equal(body.domains[0].title_hi, "zz हिंदी 1");
    d.ops.forEach((o) => assert.equal(o.error, null, o.table + ": " + JSON.stringify(o.error)));
    assert.doesNotMatch(JSON.stringify(body), /zz-secret-body|zz Reviewer|content_version|zz-draft|zz-review|zz-archived|zz-flag-off/);
  });
});
