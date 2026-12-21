/**
 * Part 7 module admin against a PostgREST-style double of the Supabase store.
 * Table columns are read from supabase/migrations, so a select() column or an
 * insert/update key that is not in a migration fails here (42703), as it would
 * in PostgREST. Memory-store tests cannot catch that.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { createSupabaseAuthStore } = require("../../api/_lib/auth-store-supabase.js");
const { createAdminModulesService } = require("../../api/_lib/admin-modules-service.js");
const { actorFromResolved } = require("../../api/_lib/authorize.js");

const STAFF_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STAFF = actorFromResolved(
  { signed_in: true, user: { id: STAFF_ID }, session: { mfa_verified_at: "2026-12-19T09:00:00.000Z" } },
  [{ role: "staff" }]
);

const TABLES = [
  "learning_items",
  "knowledge_revisions",
  "learning_item_dimensions",
  "learning_item_practices",
  "learning_item_related",
  "knowledge_domains",
  "hos_dimensions",
  "practices",
  "audit_logs"
];

/** Columns per table after every migration (CREATE TABLE bodies + ADD COLUMN). */
function migrationColumns() {
  const dir = path.join(root, "supabase", "migrations");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const tables = {};
  const add = (table, col) => (tables[table] || (tables[table] = new Set())).add(col);
  for (const file of files) {
    const sql = fs.readFileSync(path.join(dir, file), "utf8").replace(/--[^\n]*/g, "");
    const createRe = /CREATE TABLE (?:IF NOT EXISTS )?public\.([a-z_][a-z0-9_]*)\s*\(([\s\S]*?)\n\);/g;
    let m;
    while ((m = createRe.exec(sql))) {
      for (const line of m[2].split("\n")) {
        // Column lines start with a lowercase name then a lowercase type; constraint
        // and continuation lines start with upper-case SQL keywords or punctuation.
        const cm = /^\s+([a-z_][a-z0-9_]*)\s+([a-z][a-z0-9_]*)/.exec(line);
        if (cm) add(m[1], cm[1]);
      }
    }
    const alterRe = /ALTER TABLE (?:IF EXISTS )?(?:ONLY )?public\.([a-z_][a-z0-9_]*)([\s\S]*?);/g;
    while ((m = alterRe.exec(sql))) {
      const addRe = /ADD COLUMN (?:IF NOT EXISTS )?([a-z_][a-z0-9_]*)/g;
      let a;
      while ((a = addRe.exec(m[2]))) add(m[1], a[1]);
    }
  }
  return tables;
}

const COLUMNS = migrationColumns();

function parseInList(raw) {
  const inner = String(raw || "").trim().replace(/^\(/, "").replace(/\)$/, "");
  if (!inner.trim()) return null;
  const values = [];
  const re = /"((?:\\.|[^"\\])*)"|([^,]+)/g;
  let match;
  while ((match = re.exec(inner))) {
    values.push(match[1] != null ? match[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\") : match[2].trim());
  }
  return values;
}

const UNIQUE = {
  learning_items: [["slug"], ["sequence_number"], ["module_code"]],
  knowledge_revisions: [["learning_item_id", "version"]],
  learning_item_dimensions: [["learning_item_id", "dimension_id"]],
  learning_item_practices: [["learning_item_id", "practice_id"]],
  learning_item_related: [["learning_item_id", "related_item_id"]]
};

function createPostgrestDouble() {
  const data = {};
  const ops = [];
  const rowsOf = (t) => data[t] || (data[t] = []);

  function badColumns(table, cols) {
    const allowed = COLUMNS[table];
    if (!allowed) return { code: "42P01", message: "relation public." + table + " does not exist" };
    const bad = cols.filter((c) => c && !allowed.has(c));
    return bad.length ? { code: "42703", message: "column " + table + "." + bad[0] + " does not exist" } : null;
  }

  function clash(table, row, ignoreRow) {
    return (UNIQUE[table] || []).some((cols) =>
      rowsOf(table).some(
        (other) =>
          other !== ignoreRow &&
          cols.every((c) => row[c] != null && String(other[c]) === String(row[c]))
      )
    );
  }

  function project(row, select) {
    if (!select || select === "*") return { ...row };
    const out = {};
    select.split(",").forEach((c) => {
      const key = c.trim();
      out[key] = row[key] === undefined ? null : row[key];
    });
    return out;
  }

  function from(table) {
    const st = { table, op: "select", select: null, payload: null, filters: [], order: null, limit: null, single: null, opts: null, error: null, keys: [] };
    const fail = (e) => {
      if (!st.error) st.error = e;
    };
    if (!COLUMNS[table]) fail({ code: "42P01", message: "relation public." + table + " does not exist" });
    const col = (c) => {
      const e = badColumns(table, [c]);
      if (e) fail(e);
    };
    const keysOf = (payload) => {
      const list = Array.isArray(payload) ? payload : [payload];
      const keys = new Set();
      list.forEach((r) => Object.keys(r || {}).forEach((k) => keys.add(k)));
      st.keys = Array.from(keys);
      const e = badColumns(table, st.keys);
      if (e) fail(e);
    };
    const q = {
      select(cols) {
        st.select = cols || "*";
        if (cols && cols !== "*") {
          const e = badColumns(table, cols.split(",").map((s) => s.trim()));
          if (e) fail(e);
        }
        return q;
      },
      insert(payload) {
        st.op = "insert";
        st.payload = payload;
        keysOf(payload);
        return q;
      },
      upsert(payload, opts) {
        st.op = "upsert";
        st.payload = payload;
        st.opts = opts || {};
        keysOf(payload);
        if (st.opts.onConflict) {
          const e = badColumns(table, st.opts.onConflict.split(",").map((s) => s.trim()));
          if (e) fail(e);
        }
        return q;
      },
      update(payload) {
        st.op = "update";
        st.payload = payload;
        keysOf(payload);
        return q;
      },
      delete() {
        st.op = "delete";
        return q;
      },
      eq(c, v) {
        col(c);
        st.filters.push((r) => r[c] != null && String(r[c]) === String(v));
        return q;
      },
      not(c, op, v) {
        col(c);
        if (op === "is" && v === null) {
          st.filters.push((r) => r[c] != null);
        } else if (op === "in") {
          const values = parseInList(v);
          if (!values) fail({ code: "PGRST100", message: "empty in() filter" });
          else st.filters.push((r) => !values.includes(String(r[c])));
        } else {
          fail({ code: "PGRST100", message: "unsupported not." + op });
        }
        return q;
      },
      in(c, values) {
        col(c);
        if (!Array.isArray(values) || !values.length) fail({ code: "PGRST100", message: "empty in() filter" });
        else st.filters.push((r) => values.map(String).includes(String(r[c])));
        return q;
      },
      order(c, opts) {
        col(c);
        st.order = { c, asc: !opts || opts.ascending !== false };
        return q;
      },
      limit(n) {
        st.limit = n;
        return q;
      },
      maybeSingle() {
        st.single = "maybe";
        return q;
      },
      single() {
        st.single = "one";
        return q;
      },
      then(resolve, reject) {
        return Promise.resolve().then(run).then(resolve, reject);
      }
    };

    function finish(rows) {
      let out = rows.map((r) => project(r, st.select));
      if (st.op !== "select" && !st.select) out = null;
      if (st.single === "maybe") {
        if (out && out.length > 1) return { data: null, error: { code: "PGRST116", message: "multiple rows" } };
        return { data: out && out.length ? out[0] : null, error: null };
      }
      if (st.single === "one") {
        if (!out || out.length !== 1) return { data: null, error: { code: "PGRST116", message: "expected one row" } };
        return { data: out[0], error: null };
      }
      return { data: out, error: null };
    }

    function run() {
      ops.push({ table, op: st.op, select: st.select, keys: st.keys.slice(), error: st.error });
      if (st.error) return { data: null, error: st.error };
      const all = rowsOf(table);
      const matches = all.filter((r) => st.filters.every((f) => f(r)));

      if (table === "knowledge_revisions" && (st.op === "update" || st.op === "delete" || st.op === "upsert")) {
        const err = { code: "42501", message: "permission denied for table knowledge_revisions" };
        ops[ops.length - 1].error = err;
        return { data: null, error: err };
      }

      if (st.op === "select") {
        let rows = matches.slice();
        if (st.order) {
          const { c, asc } = st.order;
          rows.sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1));
        }
        if (st.limit != null) rows = rows.slice(0, st.limit);
        return finish(rows);
      }

      if (st.op === "insert" || st.op === "upsert") {
        const list = Array.isArray(st.payload) ? st.payload : [st.payload];
        const inserted = [];
        for (const raw of list) {
          const row = Object.assign({ id: crypto.randomUUID(), created_at: new Date().toISOString() }, raw);
          if (table === "learning_items") {
            row.is_published = row.publication_status === "published";
          }
          if (clash(table, row)) {
            if (st.op === "upsert" && st.opts && st.opts.ignoreDuplicates) continue;
            const err = { code: "23505", message: "duplicate key value violates unique constraint" };
            ops[ops.length - 1].error = err;
            return { data: null, error: err };
          }
          all.push(row);
          inserted.push(row);
        }
        return finish(inserted);
      }

      if (st.op === "update") {
        for (const r of matches) {
          if (table === "learning_items") {
            for (const locked of ["module_code", "sequence_number"]) {
              if (locked in st.payload && r[locked] != null && String(st.payload[locked]) !== String(r[locked])) {
                const err = { code: "P0001", message: "learning_items_" + locked + "_locked" };
                ops[ops.length - 1].error = err;
                return { data: null, error: err };
              }
            }
          }
          Object.assign(r, st.payload);
          if (table === "learning_items") {
            r.is_published = r.publication_status === "published";
            if (r.is_published && !r.published_at) r.published_at = new Date().toISOString();
          }
        }
        return finish(matches);
      }

      if (st.op === "delete") {
        data[table] = all.filter((r) => !matches.includes(r));
        return finish(matches);
      }
      return { data: null, error: { code: "PGRST000", message: "unsupported" } };
    }
    return q;
  }

  return { client: { from }, data, ops, rowsOf };
}

function seed(double) {
  const domains = ["understanding-the-human-being", "living-well", "meaning-and-inner-development", "relationships-and-society", "future-and-contribution"];
  domains.forEach((slug, i) =>
    double.rowsOf("knowledge_domains").push({ id: crypto.randomUUID(), slug, title_en: slug, title_hi: null, sort_order: i + 1 })
  );
  ["body", "mind", "emotion", "energy", "relationships", "purpose", "work", "consciousness", "legacy"].forEach((key, i) =>
    double.rowsOf("hos_dimensions").push({ id: crypto.randomUUID(), key, title_en: key, title_hi: null, sort_order: i + 1 })
  );
  const pub = { id: crypto.randomUUID(), slug: "zz-pub", title: "Pub", publication_status: "published", is_published: true };
  const draft = { id: crypto.randomUUID(), slug: "zz-draft", title: "Draft", publication_status: "draft", is_published: false };
  double.rowsOf("practices").push(pub, draft);
  return { publishedPractice: pub, draftPractice: draft };
}

describe("migration column parser", () => {
  test("finds the Part 7 learning_items columns, knowledge_revisions and the link tables", () => {
    for (const t of TABLES) assert.ok(COLUMNS[t], "table " + t);
    for (const c of [
      "id", "slug", "title", "summary", "item_kind", "is_published", "sort_order", "metadata",
      "module_code", "sequence_number", "language", "knowledge_domain_id", "publication_status",
      "access_level", "estimated_minutes", "main_media_kind", "youtube_video_id", "media_id",
      "written_content", "key_insights", "reflection_questions", "daily_action", "references_list",
      "knowledge_types", "author_name", "reviewer_name", "expert_review_required", "expert_type",
      "expert_reviewer_name", "last_reviewed_at", "rights_confirmed", "approved_by", "approved_at",
      "content_version", "published_at", "translation_group_id"
    ]) {
      assert.ok(COLUMNS.learning_items.has(c), "learning_items." + c);
    }
    assert.deepEqual(Array.from(COLUMNS.knowledge_revisions).sort(), [
      "approved_by", "change_summary", "created_at", "edited_by", "id", "learning_item_id", "snapshot", "version"
    ]);
    assert.ok(COLUMNS.learning_item_dimensions.has("dimension_id"));
    assert.ok(COLUMNS.learning_item_practices.has("practice_id"));
    assert.ok(COLUMNS.learning_item_related.has("related_item_id"));
    for (const t of ["learning_item_dimensions", "learning_item_practices", "learning_item_related"]) {
      assert.ok(COLUMNS[t].has("learning_item_id"), t);
    }
    assert.ok(COLUMNS.practices.has("publication_status"));
    assert.ok(COLUMNS.hos_dimensions.has("key"));
    assert.ok(COLUMNS.knowledge_domains.has("slug"));
    assert.equal(COLUMNS.learning_items.has("domain_key"), false, "modules never use domain_key");
  });

  test("the double rejects an unknown column, an unknown insert key and an empty in()", async () => {
    const d = createPostgrestDouble();
    const a = await d.client.from("learning_items").select("id,not_a_column");
    assert.equal(a.error.code, "42703");
    const b = await d.client.from("knowledge_revisions").insert({ learning_item_id: STAFF_ID, version: 1, snapshot: {}, approved: true });
    assert.equal(b.error.code, "42703");
    const c = await d.client.from("practices").select("id").in("id", []);
    assert.equal(c.error.code, "PGRST100");
    const e = await d.client.from("knowledge_revisions").update({ change_summary: "x" }).eq("id", STAFF_ID);
    assert.equal(e.error.code, "42501");
  });
});

describe("module admin through the Supabase store (PostgREST double)", () => {
  test("full workflow: every select column and write key exists; no empty in(); revisions insert/select only", async () => {
    const d = createPostgrestDouble();
    const { publishedPractice, draftPractice } = seed(d);
    const store = createSupabaseAuthStore(d.client);
    const service = createAdminModulesService({ store, safeLog: () => {} });
    const expectOk = (result, label) => {
      assert.ok(result.ok, label + ": " + JSON.stringify(result.body));
      return result.body;
    };

    const domains = await store.listKnowledgeDomains();
    const dimensions = await store.listHosDimensions();
    assert.equal(domains.length, 5);
    assert.equal(dimensions.length, 9);

    const a = expectOk(await service.createModule(STAFF, { fields: { title: "zz Double One", language: "en" } }), "create a").module;
    const b = expectOk(await service.createModule(STAFF, { fields: { title: "zz Double One", language: "hi", knowledge_domain_id: domains[1].id } }), "create b").module;
    assert.equal(a.module_code, "CSL-KM-001");
    assert.equal(b.module_code, "CSL-KM-002");
    assert.equal(b.slug, "zz-double-one-2");
    const dup = await service.createModule(STAFF, { fields: { title: "x", language: "en", sequence_number: 1 } });
    assert.equal(dup.body.error, "sequence_taken");

    expectOk(
      await service.saveModule(STAFF, a.id, {
        fields: {
          summary: "Synthetic summary",
          knowledge_domain_id: domains[0].id,
          written_content: "## Synthetic\n\nBody with [a link](https://example.org).",
          key_insights: ["One"],
          reflection_questions: ["What changed?"],
          daily_action: "Breathe.",
          references: ["https://example.org/ref"],
          estimated_minutes: 10,
          knowledge_types: ["practical_exercise"],
          author_name: "zz Author",
          reviewer_name: "zz Reviewer",
          expert_review_required: false,
          expert_type: "yoga",
          expert_reviewer_name: null,
          last_reviewed_at: "2026-12-18",
          rights_confirmed: true,
          main_media_kind: "youtube",
          youtube_video_id: "dQw4w9WgXcQ",
          language: "en",
          title: "zz Double One"
        }
      }),
      "save"
    );
    const refused = await service.setLinks(STAFF, a.id, { practice_ids: [draftPractice.id] });
    assert.equal(refused.body.error, "practice_not_published");
    expectOk(
      await service.setLinks(STAFF, a.id, {
        dimension_ids: [dimensions[0].id, dimensions[1].id],
        practice_ids: [publishedPractice.id],
        related_ids: [b.id]
      }),
      "links"
    );
    expectOk(await service.setLinks(STAFF, a.id, { dimension_ids: [dimensions[1].id] }), "replace links");
    assert.deepEqual(
      d.rowsOf("learning_item_dimensions").filter((r) => r.learning_item_id === a.id).map((r) => r.dimension_id),
      [dimensions[1].id]
    );

    expectOk(await service.submitForReview(STAFF, a.id, {}), "submit");
    const published = expectOk(await service.publish(STAFF, a.id, {}), "publish").module;
    assert.equal(published.publication_status, "published");
    assert.equal(published.is_published, true);
    assert.equal(published.approved_by, STAFF_ID);
    expectOk(await service.saveModule(STAFF, a.id, { fields: { summary: "Edited" }, change_summary: "Edit" }), "published edit");
    expectOk(await service.setLinks(STAFF, a.id, { practice_ids: [] }), "published link edit");
    const refusedEdit = await service.saveModule(STAFF, a.id, { fields: { reviewer_name: "" } });
    assert.equal(refusedEdit.body.error, "edit_refused");
    expectOk(await service.unpublish(STAFF, a.id, {}), "unpublish");
    expectOk(await service.archive(STAFF, a.id), "archive");
    expectOk(await service.backToDraft(STAFF, a.id), "back to draft");

    const list = expectOk(await service.listModules({ status: "draft", domain: domains[0].slug }), "list");
    assert.deepEqual(list.modules.map((m) => m.id), [a.id]);
    const got = expectOk(await service.getModule(a.id), "get");
    assert.deepEqual(got.revisions.map((r) => r.version), [6, 5, 4, 3, 2]);
    assert.equal(got.module.content_version, 6);

    const revisions = d.rowsOf("knowledge_revisions");
    assert.equal(revisions.length, 5);
    assert.ok(revisions.every((r) => r.snapshot && typeof r.snapshot === "object"));
    assert.equal(revisions.find((r) => r.version === 3).approved_by, STAFF_ID);

    const failed = d.ops.filter((o) => o.error && o.error.code !== "23505");
    assert.deepEqual(failed, [], "no PostgREST errors (unknown column, empty in(), denied write)");
    const revisionOps = new Set(d.ops.filter((o) => o.table === "knowledge_revisions").map((o) => o.op));
    assert.deepEqual(Array.from(revisionOps).sort(), ["insert", "select"]);
    assert.ok(d.ops.some((o) => o.table === "audit_logs" && o.op === "insert"), "audit rows written");
    for (const t of ["learning_items", "knowledge_revisions", "learning_item_dimensions", "learning_item_practices", "learning_item_related", "knowledge_domains", "hos_dimensions", "practices", "audit_logs"]) {
      assert.ok(d.ops.some((o) => o.table === t), "exercised " + t);
    }
    const moduleSelect = d.ops.find((o) => o.table === "learning_items" && o.select && o.select.split(",").length > 30);
    assert.ok(moduleSelect, "the full module column list was selected and accepted");
  });

  test("updateModule sends only writable columns and never is_published, slug or identity fields", async () => {
    const d = createPostgrestDouble();
    seed(d);
    const store = createSupabaseAuthStore(d.client);
    const row = await store.createModule({ slug: "zz-w", title: "W", language: "en", knowledge_domain_id: null, sequence_number: 9, module_code: "CSL-KM-009" });
    const insertOp = d.ops.find((o) => o.table === "learning_items" && o.op === "insert");
    assert.equal(insertOp.keys.includes("is_published"), false, "is_published is derived by the database");
    await store.updateModule(row.id, { title: "W2", is_published: true, slug: "zz-hack", module_code: "CSL-KM-500", sequence_number: 500, item_kind: "article", access_level: "open", media_id: STAFF_ID });
    const updateOp = d.ops.filter((o) => o.table === "learning_items" && o.op === "update").pop();
    assert.deepEqual(updateOp.keys.sort(), ["title", "updated_at"]);
    const stored = d.rowsOf("learning_items").find((r) => r.id === row.id);
    assert.equal(stored.slug, "zz-w");
    assert.equal(stored.module_code, "CSL-KM-009");
    assert.equal(stored.item_kind, "module");
  });

  test("optimistic lock: a stale expected version or status returns null", async () => {
    const d = createPostgrestDouble();
    seed(d);
    const store = createSupabaseAuthStore(d.client);
    const row = await store.createModule({ slug: "zz-lock", title: "L", language: "en", sequence_number: 3, module_code: "CSL-KM-003" });
    assert.equal(await store.updateModule(row.id, { title: "x" }, { expected_content_version: 2 }), null);
    assert.equal(await store.updateModule(row.id, { title: "x" }, { expected_status: "published" }), null);
    const ok = await store.updateModule(row.id, { title: "x" }, { expected_status: "draft", expected_content_version: 1 });
    assert.equal(ok.title, "x");
  });

  test("empty id lists never reach PostgREST as in.()", async () => {
    const d = createPostgrestDouble();
    seed(d);
    const store = createSupabaseAuthStore(d.client);
    const row = await store.createModule({ slug: "zz-e", title: "E", language: "en", sequence_number: 4, module_code: "CSL-KM-004" });
    const before = d.ops.length;
    assert.deepEqual(await store.listPracticePublicationByIds([]), []);
    assert.deepEqual(await store.listLearningItemKindsByIds([]), []);
    assert.equal(d.ops.length, before, "no request for an empty list");
    await store.replaceModuleLinkSet(row.id, "practices", []);
    const last = d.ops[d.ops.length - 1];
    assert.equal(last.op, "delete");
    assert.equal(d.ops.some((o) => o.error && o.error.code === "PGRST100"), false);
    await assert.rejects(() => store.replaceModuleLinkSet(row.id, "nonsense", []), /unknown_link_kind/);
  });

  test("a duplicate revision version surfaces as 23505 (plain insert, never upsert)", async () => {
    const d = createPostgrestDouble();
    seed(d);
    const store = createSupabaseAuthStore(d.client);
    const row = await store.createModule({ slug: "zz-r", title: "R", language: "en", sequence_number: 5, module_code: "CSL-KM-005" });
    await store.insertKnowledgeRevision({ learning_item_id: row.id, version: 2, snapshot: {}, edited_by: STAFF_ID });
    await assert.rejects(
      () => store.insertKnowledgeRevision({ learning_item_id: row.id, version: 2, snapshot: {}, edited_by: STAFF_ID }),
      (err) => err.code === "23505"
    );
    assert.equal(d.ops.some((o) => o.table === "knowledge_revisions" && o.op === "upsert"), false);
  });
});

describe("link options through the Supabase store (PostgREST double)", () => {
  test("listModuleLinkOptions selects only migration columns, published practices only, modules only", async () => {
    const d = createPostgrestDouble();
    const { publishedPractice } = seed(d);
    const store = createSupabaseAuthStore(d.client);
    const service = createAdminModulesService({ store, safeLog: () => {} });
    const a = (await service.createModule(STAFF, { fields: { title: "zz Option A", language: "en" } })).body.module;
    const b = (await service.createModule(STAFF, { fields: { title: "zz Option B", language: "en" } })).body.module;
    d.rowsOf("learning_items").push({ id: crypto.randomUUID(), slug: "zz-article", title: "Article", item_kind: "article", is_published: true });

    const before = d.ops.length;
    const options = await store.listModuleLinkOptions();
    const ops = d.ops.slice(before);
    assert.deepEqual(ops.filter((o) => o.error), [], "no unknown column or other PostgREST error");
    assert.deepEqual(ops.map((o) => o.table).sort(), ["learning_items", "practices"]);
    for (const op of ops) {
      for (const col of String(op.select).split(",")) assert.ok(COLUMNS[op.table].has(col), op.table + "." + col);
    }
    assert.deepEqual(options.practices.map((p) => p.id), [publishedPractice.id], "draft practice excluded");
    assert.deepEqual(options.modules.map((m) => m.id), [a.id, b.id], "articles excluded, sequence order");
    assert.deepEqual(Object.keys(options.modules[0]).sort(), ["id", "module_code", "slug", "title"]);

    const viaService = await service.linkOptions({ exclude: a.id });
    assert.deepEqual(viaService.body.modules.map((m) => m.id), [b.id]);
  });
});

describe("CSV import through the Supabase store (PostgREST double)", () => {
  const GOOD = fs.readFileSync(path.join(root, "tests/fixtures/module-import-test-good.csv"), "utf8");

  function recordIn(d) {
    const calls = [];
    const original = d.client.from;
    d.client.from = (table) => {
      const q = original(table);
      const realIn = q.in;
      q.in = (column, values) => {
        calls.push({ table, column, size: Array.isArray(values) ? values.length : 0 });
        return realIn.call(q, column, values);
      };
      return q;
    };
    return calls;
  }

  test("check and commit: every select column and insert key exists; drafts only; re-run skips", async () => {
    const d = createPostgrestDouble();
    seed(d);
    const store = createSupabaseAuthStore(d.client);
    const audits = [];
    const service = createAdminModulesService({
      store,
      safeLog: () => {},
      writeAudit: async (s, row) => {
        audits.push(row);
        return s.writeAuditLog(row);
      }
    });

    const before = d.ops.length;
    const check = await service.importCheck({ csv_text: GOOD });
    assert.equal(check.body.valid, true, JSON.stringify(check.body));
    assert.equal(check.body.counts.will_create, 5);
    const checkOps = d.ops.slice(before);
    assert.ok(checkOps.every((o) => o.op === "select"), "a check only reads");

    const commit = await service.importCommit(STAFF, { csv_text: GOOD });
    assert.equal(commit.status, 200, JSON.stringify(commit.body));
    assert.equal(commit.body.counts.created, 5);

    assert.deepEqual(d.ops.filter((o) => o.error), [], "no unknown column, empty in() or denied write");
    for (const op of d.ops) {
      if (op.select && op.select !== "*") {
        for (const c of op.select.split(",")) assert.ok(COLUMNS[op.table].has(c.trim()), op.table + "." + c);
      }
      for (const k of op.keys || []) assert.ok(COLUMNS[op.table].has(k), op.table + "." + k);
    }
    const lookup = d.ops.find((o) => o.table === "learning_items" && o.select && o.select.includes("publication_status") && o.select.includes("knowledge_domain_id") && o.select.split(",").length === 8);
    assert.ok(lookup, "the import lookup select ran");
    const inserts = d.ops.filter((o) => o.table === "learning_items" && o.op === "insert");
    assert.equal(inserts.length, 5);
    assert.ok(inserts[0].keys.includes("summary") && inserts[0].keys.includes("estimated_minutes"));
    assert.equal(inserts[1].keys.includes("summary"), false, "empty optional cells are not sent");
    assert.ok(inserts.every((o) => !o.keys.includes("is_published") && !o.keys.includes("approved_by")));

    const items = d.rowsOf("learning_items").filter((r) => r.item_kind === "module");
    assert.deepEqual(items.map((r) => r.module_code).sort(), ["CSL-KM-911", "CSL-KM-912", "CSL-KM-913", "CSL-KM-914", "CSL-KM-915"]);
    assert.ok(items.every((r) => r.publication_status === "draft" && r.access_level === "free_member"));
    assert.equal(d.rowsOf("learning_item_dimensions").length, 8);
    assert.equal(audits.length, 1);
    assert.ok(d.ops.some((o) => o.table === "audit_logs" && o.op === "insert"));

    const again = await service.importCheck({ csv_text: GOOD });
    assert.equal(again.body.counts.already_imported, 5);
    assert.equal(again.body.counts.links_to_complete, 0);
    assert.ok(d.ops.some((o) => o.table === "learning_item_dimensions" && o.select === "learning_item_id"), "dimension check ran");
  });

  test("lookups send in() lists of at most 100 and never an empty list", async () => {
    const d = createPostgrestDouble();
    seed(d);
    const store = createSupabaseAuthStore(d.client);
    const ins = recordIn(d);
    const sequences = Array.from({ length: 250 }, (_v, i) => i + 1);
    const found = await store.findLearningItemsForImport({
      sequence_numbers: sequences,
      module_codes: sequences.map((s) => "CSL-KM-" + String(s).padStart(3, "0")),
      slugs: []
    });
    assert.deepEqual(found, []);
    const seqCalls = ins.filter((c) => c.column === "sequence_number");
    assert.deepEqual(seqCalls.map((c) => c.size), [100, 100, 50]);
    assert.equal(ins.some((c) => c.column === "slug"), false, "no request for an empty slug list");
    assert.ok(ins.every((c) => c.size > 0 && c.size <= 100));

    const ids = Array.from({ length: 120 }, () => crypto.randomUUID());
    d.rowsOf("learning_item_dimensions").push({ learning_item_id: ids[5], dimension_id: crypto.randomUUID() });
    d.rowsOf("learning_item_dimensions").push({ learning_item_id: ids[110], dimension_id: crypto.randomUUID() });
    const linked = await store.listModuleIdsWithDimensions(ids);
    assert.deepEqual(linked.sort(), [ids[5], ids[110]].sort());
    assert.deepEqual(ins.filter((c) => c.table === "learning_item_dimensions").map((c) => c.size), [100, 20]);
    assert.deepEqual(await store.listModuleIdsWithDimensions([]), []);
    assert.deepEqual(d.ops.filter((o) => o.error), []);
  });
});
