/**
 * Part 7 Step 9 — pathways and the IP register over the Supabase store, run
 * against a PostgREST double whose columns come from supabase/migrations
 * (including 20261222100000_part07_step9_pathway_ip_columns.sql). A select()
 * column or write key missing from the migrations fails here (42703).
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { COLUMNS, createPostgrestDouble } from "../helpers/postgrest-double.mjs";

const require = createRequire(import.meta.url);
const { createSupabaseAuthStore } = require("../../api/_lib/auth-store-supabase.js");
const { createAdminPathwaysService } = require("../../api/_lib/admin-pathways-service.js");
const { createAdminIpService } = require("../../api/_lib/admin-ip-service.js");
const { createLearningLibraryService } = require("../../api/_lib/learning-library-service.js");
const { actorFromResolved } = require("../../api/_lib/authorize.js");

const STAFF_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STAFF = actorFromResolved(
  { signed_in: true, user: { id: STAFF_ID }, session: { mfa_verified_at: "2026-12-22T09:00:00.000Z" } },
  [{ role: "staff" }]
);
const USER_A = { id: "11111111-1111-4111-8111-111111111111" };
const STEP9_COLUMNS = {
  learning_pathways: ["language", "updated_at"],
  ip_assets: ["asset_type", "status", "reference_number", "notes", "archived_at"],
  ip_asset_practice_links: ["ip_asset_id", "practice_id"]
};
// Older Part 3/4 reads and the audit writer still use select("*"); not changed in Step 9.
const OLDER_STAR_TABLES = new Set(["saved_items", "recently_viewed", "content_progress", "audit_logs"]);

function seed(d) {
  const domain = { id: crypto.randomUUID(), slug: "understanding-the-human-being", title_en: "zz Understanding", title_hi: "zz समझ", sort_order: 1 };
  d.rowsOf("knowledge_domains").push(domain);
  d.rowsOf("hos_dimensions").push({ id: crypto.randomUUID(), key: "mind", title_en: "Mind", title_hi: null, sort_order: 1 });
  const add = (seq, status) => {
    const row = {
      id: crypto.randomUUID(),
      slug: "zz-sd-" + seq,
      title: "zz Store Module " + seq,
      summary: "zz summary",
      item_kind: "module",
      publication_status: status,
      is_published: status === "published",
      access_level: "free_member",
      sort_order: seq,
      sequence_number: seq,
      module_code: "CSL-KM-" + seq,
      language: "en",
      estimated_minutes: 10,
      knowledge_domain_id: domain.id,
      main_media_kind: "none",
      written_content: "zz SECRET lesson text"
    };
    d.rowsOf("learning_items").push(row);
    return row.id;
  };
  const practice = { id: crypto.randomUUID(), slug: "zz-sd-practice", title: "zz Store Practice", publication_status: "draft", is_published: false, duration_seconds: 300 };
  d.rowsOf("practices").push(practice);
  return { m902: add(902, "published"), m903: add(903, "published"), m904: add(904, "draft"), practiceId: practice.id };
}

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
}

describe("Step 9 migration columns are visible to the store double", () => {
  test("learning_pathways, ip_assets and ip_asset_practice_links carry the new columns", () => {
    for (const [table, cols] of Object.entries(STEP9_COLUMNS)) {
      cols.forEach((c) => assert.ok(COLUMNS[table] && COLUMNS[table].has(c), table + "." + c));
    }
  });
});

describe("pathways over the Supabase store", () => {
  test("admin create, ordered list, reorder, publish; member list, page and Part of", async () => {
    const d = createPostgrestDouble();
    const ids = seed(d);
    const store = createSupabaseAuthStore(d.client);
    const admin = createAdminPathwaysService({ store, safeLog: () => {} });

    const made = await admin.createPathway(STAFF, { fields: { title: "zz Store Path", language: "hi", summary: "zz सारांश" } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const id = made.body.pathway.id;
    assert.equal(made.body.pathway.slug, "zz-store-path");

    const set = await admin.setModules(STAFF, id, { module_ids: [ids.m903, ids.m904, ids.m902] });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.deepEqual(
      d.rowsOf("learning_pathway_items").map((r) => [r.learning_item_id, r.position]).sort((a, b) => a[1] - b[1]),
      [[ids.m903, 1], [ids.m904, 2], [ids.m902, 3]]
    );
    const reorder = await admin.setModules(STAFF, id, { module_ids: [ids.m902, ids.m903] });
    assert.equal(reorder.status, 200, JSON.stringify(reorder.body));
    assert.deepEqual(
      d.rowsOf("learning_pathway_items").map((r) => [r.learning_item_id, r.position]).sort((a, b) => a[1] - b[1]),
      [[ids.m902, 1], [ids.m903, 2]]
    );
    assert.equal((await admin.setModules(STAFF, id, { module_ids: [ids.m902, ids.m902] })).body.error, "duplicate_module");

    assert.equal((await admin.submitForReview(STAFF, id, {})).status, 200);
    const pub = await admin.publish(STAFF, id, {});
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    assert.equal(d.rowsOf("learning_pathways")[0].publication_status, "published");
    const list = await admin.listPathways({});
    assert.equal(list.body.pathways[0].published_module_count, 2);

    const member = createLearningLibraryService(store);
    const cards = await member.pathwaysForMember(USER_A);
    assert.deepEqual(cards.body.pathways.map((p) => [p.slug, p.completed, p.total, p.language]), [["zz-store-path", 0, 2, "hi"]]);
    const page = await member.pathwayForMember(USER_A, "zz-store-path");
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.deepEqual(page.body.modules.map((c) => c.slug), ["zz-sd-902", "zz-sd-903"]);
    assert.doesNotMatch(JSON.stringify(page.body), /SECRET/);
    const mod = await member.moduleForMember(USER_A, "zz-sd-903");
    assert.equal(mod.status, 200, JSON.stringify(mod.body));
    assert.deepEqual(mod.body.pathways.map((p) => p.slug), ["zz-store-path"]);

    await admin.unpublish(STAFF, id, {});
    assert.equal((await member.pathwayForMember(USER_A, "zz-store-path")).status, 404);
    assert.deepEqual((await member.pathwaysForMember(USER_A)).body.pathways, []);
    assertOpsAgainstMigrations(d);
    const pathwayReads = d.ops.filter((o) => o.table === "learning_pathways" && o.select);
    pathwayReads.forEach((o) => assert.doesNotMatch(o.select, /\*/));
  });
});

describe("IP register over the Supabase store", () => {
  test("generated codes, save, links (both tables), archive filter and CSV, all within migration columns", async () => {
    const d = createPostgrestDouble();
    const ids = seed(d);
    const store = createSupabaseAuthStore(d.client);
    const ip = createAdminIpService({ store, safeLog: () => {}, now: () => new Date("2026-12-22T10:00:00.000Z") });

    const a = await ip.createAsset(STAFF, { fields: { title: "zz Store Asset", asset_type: "framework", owner: "zz Owner" } });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    const b = await ip.createAsset(STAFF, { fields: { title: "=zz Formula", asset_type: "trademark", status: "registered", reference_number: "zz-TM-1" } });
    assert.equal(b.status, 201, JSON.stringify(b.body));
    assert.deepEqual(d.rowsOf("ip_assets").map((r) => r.asset_code), ["CSL-IP-001", "CSL-IP-002"]);
    assert.equal(d.rowsOf("ip_assets")[0].status, "claimed");
    assert.equal(d.rowsOf("ip_assets")[0].legal_entity, "zz Owner");
    assert.equal(d.rowsOf("ip_assets")[0].created_by, STAFF_ID);

    const id = a.body.asset.id;
    const saved = await ip.saveAsset(STAFF, id, { fields: { notes: "zz note", status: "application_filed" } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const linked = await ip.setLinks(STAFF, id, { module_ids: [ids.m902], practice_ids: [ids.practiceId] });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    assert.deepEqual(d.rowsOf("ip_asset_links").map((r) => [r.ip_asset_id, r.learning_item_id]), [[id, ids.m902]]);
    assert.deepEqual(d.rowsOf("ip_asset_practice_links").map((r) => [r.ip_asset_id, r.practice_id]), [[id, ids.practiceId]]);
    const relinked = await ip.setLinks(STAFF, id, { module_ids: [ids.m903] });
    assert.equal(relinked.status, 200);
    assert.deepEqual(d.rowsOf("ip_asset_links").map((r) => r.learning_item_id), [ids.m903]);

    assert.equal((await ip.archiveAsset(STAFF, b.body.asset.id, {})).status, 200);
    assert.deepEqual((await ip.listAssets({})).body.assets.map((r) => r.asset_code), ["CSL-IP-001"]);
    assert.deepEqual((await ip.listAssets({ archived: "only" })).body.assets.map((r) => r.asset_code), ["CSL-IP-002"]);
    assert.equal((await ip.listAssets({ archived: "include" })).body.assets.length, 2);

    const csv = await ip.exportCsv(STAFF, { archived: "include" });
    assert.ok(csv.csv.includes("CSL-IP-001,zz Store Asset,framework,application_filed,zz Owner,,zz note,CSL-KM-903,zz-sd-practice,"), csv.csv);
    assert.ok(csv.csv.includes("CSL-IP-002,'=zz Formula,trademark,registered,,zz-TM-1"), csv.csv);

    await store.updateIpAsset(id, { asset_code: "CSL-IP-777", notes: "zz" });
    assert.equal(d.rowsOf("ip_assets")[0].asset_code, "CSL-IP-001", "the store never sends asset_code on update");
    d.ops.filter((o) => o.table === "ip_assets" && o.op === "update").forEach((o) => assert.equal(o.keys.includes("asset_code"), false));
    assertOpsAgainstMigrations(d);
    d.ops.filter((o) => /^ip_/.test(o.table) && o.select).forEach((o) => assert.doesNotMatch(o.select, /\*/));
  });

  test("the highest code is read from asset_code (desc, limit 1)", async () => {
    const d = createPostgrestDouble();
    d.rowsOf("ip_assets").push({ id: crypto.randomUUID(), asset_code: "CSL-IP-041", title: "zz" });
    d.rowsOf("ip_assets").push({ id: crypto.randomUUID(), asset_code: "CSL-IP-007", title: "zz" });
    const store = createSupabaseAuthStore(d.client);
    assert.equal(await store.getMaxIpAssetNumber(), 41);
    assertOpsAgainstMigrations(d);
  });
});
