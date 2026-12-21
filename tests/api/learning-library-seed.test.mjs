/**
 * Part 7 Step 4 — TEST seed for the member library modules.
 * Runs against the PostgREST double only; never touches a real database.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createPostgrestDouble } from "../helpers/postgrest-double.mjs";
import {
  LIBRARY_MODULE_SEEDS,
  LIBRARY_MODULE_SEQUENCES,
  refuseUnlessCslTest,
  buildLibraryModuleDraft,
  seedLibraryTestModules,
  REAL_PRACTICE_SLUGS,
  buildLearningContent,
  seedLearningContent
} from "../../scripts/seed-test-users.mjs";
import { createRequire } from "node:module";

const requireCjs = createRequire(import.meta.url);
const { validateLearningMarkdown } = requireCjs("../../api/_lib/learning-markdown.js");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const APPROVER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REF = "abcdefghijklmnopqrst";

const DOMAINS = [
  "understanding-the-human-being",
  "living-well",
  "meaning-and-inner-development",
  "relationships-and-society",
  "future-and-contribution"
];
const DIMENSIONS = ["body", "mind", "emotion", "energy", "relationships", "purpose", "work", "consciousness", "legacy"];

function seededDouble() {
  const d = createPostgrestDouble();
  DOMAINS.forEach((slug, i) =>
    d.rowsOf("knowledge_domains").push({ id: crypto.randomUUID(), slug, title_en: slug, title_hi: null, sort_order: i + 1 })
  );
  DIMENSIONS.forEach((key, i) =>
    d.rowsOf("hos_dimensions").push({ id: crypto.randomUUID(), key, title_en: key, title_hi: null, sort_order: i + 1 })
  );
  return d;
}

describe("library module TEST seed", () => {
  test("five zz- modules, sequences 902–906 only, five different domains, one in Hindi", () => {
    assert.deepEqual(LIBRARY_MODULE_SEQUENCES, [902, 903, 904, 905, 906]);
    assert.equal(LIBRARY_MODULE_SEEDS.length, 5);
    LIBRARY_MODULE_SEEDS.forEach((s) => {
      assert.match(s.slug, /^zz-/);
      assert.ok(s.sequence >= 902 && s.sequence <= 906, s.slug);
      assert.ok(!(s.sequence >= 1 && s.sequence <= 60) && s.sequence !== 901 && !(s.sequence >= 911 && s.sequence <= 915));
      assert.ok(s.dimensions.length >= 1);
    });
    assert.equal(new Set(LIBRARY_MODULE_SEEDS.map((s) => s.domain)).size, 5);
    assert.equal(LIBRARY_MODULE_SEEDS.filter((s) => s.language === "hi").length, 1);
  });

  test("draft rows are obviously synthetic and ready for the publish gate", () => {
    LIBRARY_MODULE_SEEDS.forEach((seed) => {
      const row = buildLibraryModuleDraft(seed, "domain-id", APPROVER, "2026-12-21T00:00:00.000Z");
      assert.equal(row.publication_status, "draft");
      assert.equal("is_published" in row, false);
      assert.equal(row.item_kind, "module");
      assert.equal(row.module_code, "CSL-KM-" + seed.sequence);
      assert.match(row.title, /^zz .*\(TEST\)$/);
      assert.ok(row.written_content && row.author_name && row.reviewer_name && row.last_reviewed_at);
      assert.equal(row.rights_confirmed, true);
      assert.equal(row.approved_by, APPROVER);
      assert.doesNotMatch(JSON.stringify(row), /REVIEW NEEDED/);
      assert.deepEqual(row.knowledge_types, ["practical_exercise"]);
    });
    assert.throws(() => buildLibraryModuleDraft({ slug: "zz-x", sequence: 12, language: "en", minutes: 5 }, "d", APPROVER, "t"));
    assert.throws(() => buildLibraryModuleDraft({ slug: "real-topic", sequence: 902, language: "en", minutes: 5 }, "d", APPROVER, "t"));
  });

  test("inserts drafts, links dimensions, then publishes — in that order for each module", async () => {
    const d = seededDouble();
    const result = await seedLibraryTestModules(d.client, APPROVER);
    assert.deepEqual(result.map((r) => r.status), ["published", "published", "published", "published", "published"]);
    d.ops.forEach((o) => assert.equal(o.error, null, o.table + " " + o.op + ": " + JSON.stringify(o.error)));

    const items = d.rowsOf("learning_items");
    assert.equal(items.length, 5);
    items.forEach((row) => {
      assert.equal(row.publication_status, "published");
      assert.equal(row.is_published, true);
      assert.ok(d.rowsOf("learning_item_dimensions").some((l) => l.learning_item_id === row.id), row.slug);
    });
    const writes = d.ops.filter((o) => o.op !== "select").map((o) => o.table + ":" + o.op + (o.keys.includes("publication_status") ? ":" + "status" : ""));
    for (let i = 0; i < 5; i += 1) {
      assert.deepEqual(writes.slice(i * 3, i * 3 + 3), [
        "learning_items:insert:status",
        "learning_item_dimensions:upsert",
        "learning_items:update:status"
      ]);
    }
    const insertOp = d.ops.find((o) => o.table === "learning_items" && o.op === "insert");
    assert.equal(insertOp.keys.includes("is_published"), false);
  });

  test("a re-run leaves published modules alone", async () => {
    const d = seededDouble();
    await seedLibraryTestModules(d.client, APPROVER);
    const before = d.ops.filter((o) => o.op !== "select").length;
    const again = await seedLibraryTestModules(d.client, APPROVER);
    assert.deepEqual(again.map((r) => r.status), Array(5).fill("already_published"));
    assert.equal(d.ops.filter((o) => o.op !== "select").length, before);
  });

  test("refuses when a seed sequence belongs to another item, and writes nothing", async () => {
    const d = seededDouble();
    d.rowsOf("learning_items").push({ id: crypto.randomUUID(), slug: "someone-else", item_kind: "module", sequence_number: 904, publication_status: "draft" });
    await assert.rejects(() => seedLibraryTestModules(d.client, APPROVER), /sequence 904 is already used/);
    assert.equal(d.ops.filter((o) => o.op !== "select").length, 0);
  });

  test("refuses without the Part 7 tables", async () => {
    const empty = { from: () => ({ select: async () => ({ data: null, error: { code: "42P01" } }) }) };
    await assert.rejects(() => seedLibraryTestModules(empty, APPROVER), /Apply the Part 7 migrations/);
  });

  test("csl-test guard: needs the expected project ref and a matching SUPABASE_URL host", () => {
    assert.equal(refuseUnlessCslTest(REF + ".supabase.co", ["--expect-ref=" + REF], {}), REF);
    assert.equal(refuseUnlessCslTest(REF + ".supabase.co", [], { CSL_TEST_SUPABASE_REF: REF }), REF);
    assert.throws(() => refuseUnlessCslTest(REF + ".supabase.co", [], {}), /expect-ref/);
    assert.throws(() => refuseUnlessCslTest("zzzzzzzzzzzzzzzzzzzz.supabase.co", ["--expect-ref=" + REF], {}), /not the csl-test project/);
    assert.throws(() => refuseUnlessCslTest(REF + ".supabase.co.evil.test", ["--expect-ref=" + REF], {}), /not the csl-test project/);
  });

  test("the modules-only run checks APP_ENV=test and the ref before connecting", () => {
    const src = fs.readFileSync(path.join(root, "scripts/seed-test-users.mjs"), "utf8");
    const fn = src.slice(src.indexOf("async function mainLibraryModules"), src.indexOf("async function main()"));
    const testAt = fn.indexOf("refuseUnlessTest()");
    const refAt = fn.indexOf("refuseUnlessCslTest(");
    const connectAt = fn.indexOf("createClient(");
    assert.ok(testAt !== -1 && refAt > testAt && connectAt > refAt);
    assert.match(src, /process\.argv\.includes\("--learning-modules"\)\s*\?\s*mainLibraryModules\s*:\s*main/);
    assert.doesNotMatch(fn, /SERVICE_ROLE_KEY[^)]*console|console[^;]*SERVICE_ROLE_KEY/);
  });
});

describe("module page content TEST seed (--learning-content)", () => {
  const LOCKED = ["slug", "module_code", "sequence_number", "publication_status", "is_published", "approved_by", "approved_at", "rights_confirmed", "item_kind", "youtube_video_id", "main_media_kind", "media_id"];

  async function withModules() {
    const d = seededDouble();
    await seedLibraryTestModules(d.client, APPROVER);
    // One module back in draft: the content seed must leave its status alone.
    const meaning = d.rowsOf("learning_items").find((r) => r.slug === "zz-lib-meaning");
    meaning.publication_status = "draft";
    meaning.is_published = false;
    d.rowsOf("practices").push(
      { id: crypto.randomUUID(), slug: "grounding", title: "Grounding", publication_status: "published", is_published: true },
      { id: crypto.randomUUID(), slug: "test-draft-practice", title: "Draft (TEST)", publication_status: "draft", is_published: false },
      { id: crypto.randomUUID(), slug: "test-morning-breath", title: "Morning Breath (TEST)", publication_status: "published", is_published: true }
    );
    d.ops.length = 0;
    return d;
  }

  test("content is obviously synthetic and fits the limited Markdown and list rules", () => {
    const types = new Set();
    LIBRARY_MODULE_SEEDS.forEach((seed) => {
      const c = buildLearningContent(seed);
      assert.match(c.written_content, /^## /m);
      assert.match(c.written_content, /\*\*[^*]+\*\*/);
      assert.match(c.written_content, /^- /m);
      assert.equal((c.written_content.match(/\]\(https:\/\//g) || []).length, 1);
      assert.deepEqual(validateLearningMarkdown(c.written_content), []);
      assert.equal(c.key_insights.length, 3);
      assert.equal(c.reflection_questions.length, 2);
      assert.ok(c.daily_action);
      assert.equal(c.references_list.length, 2);
      assert.match(c.references_list[0], /https:\/\/example\.com\//);
      assert.match(JSON.stringify(c), /zz|TEST/);
      assert.doesNotMatch(JSON.stringify(c), /REVIEW NEEDED|youtube|http:\/\//i);
      LOCKED.forEach((k) => assert.equal(k in c, false, k));
      c.knowledge_types.forEach((t) => types.add(t));
    });
    assert.ok(types.has("ancient_wisdom") && types.has("established_science"));
    const experts = LIBRARY_MODULE_SEEDS.map(buildLearningContent).filter((c) => c.expert_reviewer_name);
    assert.equal(experts.length, 1);
    assert.equal(experts[0].expert_review_required, true);
    assert.ok(experts[0].expert_type);
    assert.throws(() => buildLearningContent({ slug: "real-topic", sequence: 902, language: "en" }));
    assert.throws(() => buildLearningContent({ slug: "zz-lib-x", sequence: 12, language: "en" }));
  });

  test("fills only the five zz-lib modules, never changes status, links 902 to a test practice and 903 to 904", async () => {
    const d = await withModules();
    const before = d.rowsOf("learning_items").map((r) => [r.slug, r.publication_status, r.is_published, r.sequence_number]);
    const result = await seedLearningContent(d.client);
    d.ops.forEach((o) => assert.equal(o.error, null, o.table + " " + o.op + ": " + JSON.stringify(o.error)));
    assert.deepEqual(d.rowsOf("learning_items").map((r) => [r.slug, r.publication_status, r.is_published, r.sequence_number]), before);
    const updates = d.ops.filter((o) => o.table === "learning_items" && o.op === "update");
    assert.equal(updates.length, 5);
    updates.forEach((o) => LOCKED.forEach((k) => assert.equal(o.keys.includes(k), false, k)));
    assert.deepEqual(new Set(d.ops.filter((o) => o.op !== "select").map((o) => o.table)), new Set(["learning_items", "learning_item_practices", "learning_item_related"]));

    const bySlug = new Map(d.rowsOf("learning_items").map((r) => [r.slug, r]));
    assert.deepEqual(result.practice_link, { module: "zz-lib-understanding", practice: "test-morning-breath" });
    const practiceLinks = d.rowsOf("learning_item_practices");
    assert.equal(practiceLinks.length, 1);
    assert.equal(practiceLinks[0].learning_item_id, bySlug.get("zz-lib-understanding").id);
    const related = d.rowsOf("learning_item_related");
    assert.deepEqual(related.map((r) => [r.learning_item_id, r.related_item_id]), [[bySlug.get("zz-lib-living").id, bySlug.get("zz-lib-meaning").id]]);
    assert.equal(bySlug.get("zz-lib-living").language, "hi");
    assert.match(bySlug.get("zz-lib-living").written_content, /परीक्षण/);
    assert.equal(bySlug.get("zz-lib-understanding").youtube_video_id ?? null, null);
  });

  test("never links one of the ten real practices; with no test practice it links nothing and says so", async () => {
    assert.equal(REAL_PRACTICE_SLUGS.length, 10);
    assert.ok(REAL_PRACTICE_SLUGS.includes("yoga-nidra"));
    const d = seededDouble();
    await seedLibraryTestModules(d.client, APPROVER);
    REAL_PRACTICE_SLUGS.forEach((slug) =>
      d.rowsOf("practices").push({ id: crypto.randomUUID(), slug, title: slug, publication_status: "published", is_published: true })
    );
    const result = await seedLearningContent(d.client);
    assert.equal(result.practice_link, null);
    assert.match(result.practice_link_note, /No published test- practice/);
    assert.equal(d.rowsOf("learning_item_practices").length, 0);
  });

  test("a re-run is safe: same content, no duplicate links", async () => {
    const d = await withModules();
    await seedLearningContent(d.client);
    const snapshot = JSON.stringify(d.rowsOf("learning_items").map(({ updated_at, ...rest }) => rest));
    await seedLearningContent(d.client);
    assert.equal(JSON.stringify(d.rowsOf("learning_items").map(({ updated_at, ...rest }) => rest)), snapshot);
    assert.equal(d.rowsOf("learning_item_practices").length, 1);
    assert.equal(d.rowsOf("learning_item_related").length, 1);
    d.ops.forEach((o) => assert.equal(o.error, null, o.table + " " + o.op));
  });

  test("refuses, writing nothing, when a zz-lib module is missing or has another sequence", async () => {
    const d = seededDouble();
    await assert.rejects(() => seedLearningContent(d.client), /Run --learning-modules first/);
    assert.equal(d.ops.filter((o) => o.op !== "select").length, 0);

    const e = await withModules();
    e.rowsOf("learning_items").find((r) => r.slug === "zz-lib-future").sequence_number = 12;
    await assert.rejects(() => seedLearningContent(e.client), /different kind or sequence/);
    assert.equal(e.ops.filter((o) => o.op !== "select").length, 0);
  });

  test("the content run checks APP_ENV=test and the csl-test ref before connecting", () => {
    const src = fs.readFileSync(path.join(root, "scripts/seed-test-users.mjs"), "utf8");
    const fn = src.slice(src.indexOf("async function mainLearningContent"), src.indexOf("async function mainLibraryModules"));
    const testAt = fn.indexOf("refuseUnlessTest()");
    const refAt = fn.indexOf("refuseUnlessCslTest(");
    const connectAt = fn.indexOf("createClient(");
    assert.ok(testAt !== -1 && refAt > testAt && connectAt > refAt);
    assert.match(src, /process\.argv\.includes\("--learning-content"\)\s*\?\s*mainLearningContent/);
    assert.doesNotMatch(fn, /SERVICE_ROLE_KEY[^)]*console|console[^;]*SERVICE_ROLE_KEY/);
  });
});
