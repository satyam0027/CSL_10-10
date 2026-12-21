/**
 * Part 7 Step 5 — Supabase store methods used by the member module page and
 * its actions, run against a PostgREST double whose columns come from
 * supabase/migrations.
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
  MODULE_KEYS,
  MODULE_OPTIONAL_KEYS,
  RELATED_CARD_KEYS
} = require("../../api/_lib/learning-library-service.js");
const { createActivityService } = require("../../api/_lib/activity-service.js");

const USER_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const USER_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const APPROVER = "cccccccc-0000-4000-8000-00000000000c";
const FORBIDDEN_COLUMNS =
  /approved_by|approved_at|rights_confirmed|content_version|media_id|metadata|expert_review_required|published_at|translation_group_id|created_at|\*/;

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
        knowledge_domain_id: domains[0].id,
        main_media_kind: "youtube",
        youtube_video_id: "abcDEF12_-x",
        written_content: "## zz heading\n\nzz **bold** text",
        key_insights: ["zz one", "zz two", "zz three"],
        reflection_questions: ["zz q1?", "zz q2?"],
        daily_action: "zz action",
        references_list: ["zz ref https://example.com/zz"],
        knowledge_types: ["ancient_wisdom"],
        author_name: "zz Author",
        reviewer_name: "zz Reviewer",
        expert_review_required: true,
        expert_type: "yoga",
        expert_reviewer_name: "zz Expert",
        last_reviewed_at: "2026-12-01T00:00:00.000Z",
        rights_confirmed: true,
        approved_by: APPROVER,
        approved_at: "2026-12-01T00:00:00.000Z",
        content_version: 3,
        media_id: null,
        metadata: { secret: "zz-staff-note" }
      },
      extra || {}
    );
    double.rowsOf("learning_items").push(row);
    double.rowsOf("learning_item_dimensions").push({ learning_item_id: row.id, dimension_id: dims[1].id });
    items[slug] = row;
    return row;
  };
  add("zz-pub-a", "published", 902);
  add("zz-pub-b", "published", 903);
  add("zz-pub-other-domain", "published", 904, { knowledge_domain_id: domains[1].id });
  add("zz-draft", "draft", 907);
  add("zz-flag-off", "published", 911, { is_published: false });
  add("zz-open", "published", 912, { access_level: "open" });
  const practice = { id: crypto.randomUUID(), slug: "test-morning-breath", title: "Morning Breath (TEST)", duration_seconds: 600, publication_status: "published", is_published: true, sort_order: 1 };
  const draftPractice = { id: crypto.randomUUID(), slug: "test-draft", title: "Draft (TEST)", duration_seconds: 60, publication_status: "draft", is_published: false, sort_order: 2 };
  double.rowsOf("practices").push(practice, draftPractice);
  const a = items["zz-pub-a"];
  double.rowsOf("learning_item_practices").push(
    { learning_item_id: a.id, practice_id: practice.id },
    { learning_item_id: a.id, practice_id: draftPractice.id }
  );
  double.rowsOf("learning_item_related").push(
    { learning_item_id: a.id, related_item_id: items["zz-pub-other-domain"].id },
    { learning_item_id: a.id, related_item_id: items["zz-draft"].id }
  );
  return { domains, dims, items, practice, draftPractice };
}

describe("module page Supabase store methods (PostgREST double)", () => {
  test("every new select column exists in the migrations and no select uses *", async () => {
    const d = createPostgrestDouble();
    const { items, practice, domains } = seed(d);
    const store = createSupabaseAuthStore(d.client);
    await store.getPublishedModuleForMember("zz-pub-a");
    await store.listPublishedPracticesByIds([practice.id]);
    await store.listPublishedModulesByIds([items["zz-pub-b"].id]);
    await store.listPublishedModulesInDomain(domains[0].id);
    await store.setLearningDeclaredCompletion(USER_A, { content_key: "zz-pub-a", content_id: items["zz-pub-a"].id, declared_completed_at: "2026-12-05T00:00:00.000Z" });
    assert.equal(d.ops.length, 5);
    d.ops.forEach((o) => {
      assert.equal(o.error, null, o.table + " " + o.op + ": " + JSON.stringify(o.error));
      assert.ok(o.select, o.table + " " + o.op + " must select explicit columns");
      assert.notEqual(o.select, "*");
      o.select.split(",").forEach((c) => assert.ok(COLUMNS[o.table].has(c.trim()), o.table + "." + c));
      (o.keys || []).forEach((k) => assert.ok(COLUMNS[o.table].has(k), o.table + " write key " + k));
    });
  });

  test("member module select never asks for approval, rights, versions, media ids or metadata", async () => {
    const d = createPostgrestDouble();
    seed(d);
    const store = createSupabaseAuthStore(d.client);
    await store.getPublishedModuleForMember("zz-pub-a");
    await store.listPublishedModulesByIds([crypto.randomUUID()]);
    await store.listPublishedModulesInDomain(crypto.randomUUID());
    d.ops.forEach((o) => assert.doesNotMatch(o.select, FORBIDDEN_COLUMNS, o.select));
    const row = await store.getPublishedModuleForMember("zz-pub-a");
    assert.equal("approved_by" in row || "rights_confirmed" in row || "content_version" in row || "metadata" in row, false);
  });

  test("only a published, flag-on, free_member module is returned by slug", async () => {
    const d = createPostgrestDouble();
    seed(d);
    const store = createSupabaseAuthStore(d.client);
    assert.equal((await store.getPublishedModuleForMember("zz-pub-a")).slug, "zz-pub-a");
    for (const slug of ["zz-draft", "zz-flag-off", "zz-open", "zz-missing"]) {
      assert.equal(await store.getPublishedModuleForMember(slug), null, slug);
    }
  });

  test("linked practices and modules are published only, and empty id lists make no request", async () => {
    const d = createPostgrestDouble();
    const { items, practice, draftPractice, domains } = seed(d);
    const store = createSupabaseAuthStore(d.client);
    assert.deepEqual(await store.listPublishedPracticesByIds([]), []);
    assert.deepEqual(await store.listPublishedModulesByIds([]), []);
    assert.equal(d.ops.length, 0);
    assert.deepEqual((await store.listPublishedPracticesByIds([practice.id, draftPractice.id])).map((p) => p.slug), ["test-morning-breath"]);
    assert.deepEqual(
      (await store.listPublishedModulesByIds([items["zz-pub-b"].id, items["zz-draft"].id, items["zz-flag-off"].id])).map((m) => m.slug),
      ["zz-pub-b"]
    );
    assert.deepEqual(
      (await store.listPublishedModulesInDomain(domains[0].id)).map((m) => m.slug),
      ["zz-pub-a", "zz-pub-b", "zz-open"]
    );
  });

  test("declared completion writes only its own columns and merges into an existing row", async () => {
    const d = createPostgrestDouble();
    const { items } = seed(d);
    d.rowsOf("content_progress").push({
      id: crypto.randomUUID(),
      user_id: USER_A,
      content_kind: "learning_item",
      content_key: "zz-pub-a",
      content_id: items["zz-pub-a"].id,
      playback_seconds: 120,
      progress_pct: 40,
      completed: false,
      declared_completed_at: null
    });
    const store = createSupabaseAuthStore(d.client);
    await store.setLearningDeclaredCompletion(USER_A, { content_key: "zz-pub-a", content_id: items["zz-pub-a"].id, declared_completed_at: "2026-12-05T00:00:00.000Z" });
    const op = d.ops.find((o) => o.op === "upsert");
    assert.deepEqual(op.keys.slice().sort(), ["content_id", "content_key", "content_kind", "declared_completed_at", "updated_at", "user_id"]);
    const rows = d.rowsOf("content_progress");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].declared_completed_at, "2026-12-05T00:00:00.000Z");
    assert.equal(rows[0].playback_seconds, 120);
    assert.equal(rows[0].progress_pct, 40);
    assert.equal(rows[0].completed, false);
    await store.setLearningDeclaredCompletion(USER_A, { content_key: "zz-pub-a", content_id: items["zz-pub-a"].id, declared_completed_at: null });
    assert.equal(rows[0].declared_completed_at, null);
  });

  test("the module service over the Supabase store returns the exact keys and nothing staff-only", async () => {
    const d = createPostgrestDouble();
    const { items } = seed(d);
    d.rowsOf("saved_items").push({ id: crypto.randomUUID(), user_id: USER_B, item_kind: "learning_item", item_id: items["zz-pub-a"].id, item_key: "zz-pub-a", saved_at: "2026-12-01T00:00:00Z" });
    const result = await createLearningLibraryService(createSupabaseAuthStore(d.client)).moduleForMember({ id: USER_A }, "zz-pub-a");
    assert.equal(result.status, 200);
    const body = result.body;
    d.ops.forEach((o) => assert.equal(o.error, null, o.table + ": " + JSON.stringify(o.error)));
    assert.deepEqual(Object.keys(body.module).sort(), MODULE_KEYS.concat(MODULE_OPTIONAL_KEYS).sort());
    assert.equal(body.module.youtube_video_id, "abcDEF12_-x");
    assert.deepEqual(body.module.hos_dimensions, ["mind"]);
    assert.deepEqual(body.related_practices.map((p) => p.href), ["/app/practices/player/?slug=test-morning-breath"]);
    assert.deepEqual(body.related_modules.map((m) => m.slug), ["zz-pub-other-domain"]);
    body.related_modules.forEach((m) => assert.deepEqual(Object.keys(m).sort(), RELATED_CARD_KEYS.slice().sort()));
    assert.equal(body.previous, null);
    assert.equal(body.next.slug, "zz-pub-b");
    assert.deepEqual(body.member, { saved: false, progress: "not_started", last_viewed_at: null });
    assert.doesNotMatch(JSON.stringify(body), /zz-staff-note|content_version|approved|rights_confirmed|zz-draft|zz-open/);
    assert.doesNotMatch(JSON.stringify(body), new RegExp(APPROVER));

    const missing = await createLearningLibraryService(createSupabaseAuthStore(d.client)).moduleForMember({ id: USER_A }, "zz-open");
    assert.deepEqual([missing.status, missing.body], [404, { ok: false, error: "not_found" }]);
  });

  test("open and complete over the Supabase store: one lesson_start, one lesson_complete, own rows only", async () => {
    const d = createPostgrestDouble();
    const { items } = seed(d);
    const activity = createActivityService({ store: createSupabaseAuthStore(d.client) });
    const first = await activity.openModule(USER_A, { item_key: "zz-pub-a" });
    const second = await activity.openModule(USER_A, { item_key: "zz-pub-a" });
    assert.deepEqual([first.body.first_open, second.body.first_open], [true, false]);
    assert.equal(d.rowsOf("recently_viewed").length, 1);

    await activity.setModuleCompletion(USER_A, { item_key: "zz-pub-a" }, true);
    await activity.setModuleCompletion(USER_A, { item_key: "zz-pub-a" }, true);
    await activity.setModuleCompletion(USER_A, { item_key: "zz-pub-a" }, false);
    await activity.setModuleCompletion(USER_A, { item_key: "zz-pub-a" }, true);
    const events = d.rowsOf("member_activity_events").map((e) => e.event_type).sort();
    assert.deepEqual(events, ["lesson_complete", "lesson_start"]);
    const progress = d.rowsOf("content_progress");
    assert.equal(progress.length, 1);
    assert.equal(progress[0].user_id, USER_A);
    assert.equal(progress[0].content_id, items["zz-pub-a"].id);
    assert.ok(progress[0].declared_completed_at);

    const refused = await activity.setModuleCompletion(USER_B, { item_key: "zz-draft" }, true);
    assert.equal(refused.status, 404);
    d.ops
      .filter((o) => o.error)
      .forEach((o) => assert.equal(o.error.code, "23505", o.table + ": " + JSON.stringify(o.error)));
  });
});
