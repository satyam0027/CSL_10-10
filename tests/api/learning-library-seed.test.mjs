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
  seedLibraryTestModules
} from "../../scripts/seed-test-users.mjs";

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
    assert.match(src, /process\.argv\.includes\("--learning-modules"\) \? mainLibraryModules : main/);
    assert.doesNotMatch(fn, /SERVICE_ROLE_KEY[^)]*console|console[^;]*SERVICE_ROLE_KEY/);
  });
});
