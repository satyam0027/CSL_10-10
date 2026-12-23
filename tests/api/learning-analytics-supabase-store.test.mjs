/**
 * Part 7 Step 10 — anonymous learning analytics over the Supabase store, run
 * against a PostgREST double whose tables and functions come from
 * supabase/migrations (20261223100000_part07_step10_learning_analytics.sql).
 * A write key, conflict column, function name, argument or result column that
 * is not in the migration fails here.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { COLUMNS, FUNCTIONS, createPostgrestDouble } from "../helpers/postgrest-double.mjs";

const require = createRequire(import.meta.url);
const {
  createSupabaseAuthStore,
  LEARNING_MONTHLY_COLUMNS,
  LEARNING_TOTALS_COLUMNS
} = require("../../api/_lib/auth-store-supabase.js");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const analytics = require("../../api/_lib/learning-analytics-service.js");

const ITEM = crypto.randomUUID();
const ANON = "a".repeat(32);

describe("learning analytics on the Supabase store (PostgREST double)", () => {
  test("the migration's table has exactly four columns: no user id, no timestamp, no free text", () => {
    assert.deepEqual(Array.from(COLUMNS.learning_analytics_events).sort(), ["anon_id", "event_date", "event_name", "learning_item_id"]);
  });

  test("insert writes only migration columns, upserts on the primary key, and a same-day repeat is ignored", async () => {
    const d = createPostgrestDouble();
    const store = createSupabaseAuthStore(d.client);
    const row = { event_name: "module_start", learning_item_id: ITEM, anon_id: ANON, event_date: "2026-12-23" };
    assert.equal(await store.insertLearningAnalyticsEvent(row), true);
    assert.equal(await store.insertLearningAnalyticsEvent(Object.assign({}, row, { user_id: "never-sent" })), true);
    const writes = d.ops.filter((o) => o.table === "learning_analytics_events");
    assert.equal(writes.length, 2);
    writes.forEach((o) => {
      assert.equal(o.op, "upsert");
      assert.equal(o.error, null);
      assert.deepEqual(o.keys.slice().sort(), ["anon_id", "event_date", "event_name", "learning_item_id"]);
      assert.equal(o.select, null, "no select(): the table is never read back by the writer");
    });
    assert.equal(d.rowsOf("learning_analytics_events").length, 1, "ON CONFLICT DO NOTHING");
  });

  test("the store rethrows a write error so the recorder can swallow it", async () => {
    const d = createPostgrestDouble();
    const store = createSupabaseAuthStore(d.client);
    const realFrom = d.client.from;
    d.client.from = (t) => {
      const q = realFrom(t);
      const upsert = q.upsert;
      q.upsert = (...args) => {
        const out = upsert(...args);
        out.then = (resolve) => Promise.resolve({ data: null, error: { code: "42501", message: "denied" } }).then(resolve);
        return out;
      };
      return q;
    };
    await assert.rejects(
      store.insertLearningAnalyticsEvent({ event_name: "module_start", learning_item_id: ITEM, anon_id: ANON, event_date: "2026-12-23" })
    );
  });

  test("both report functions exist in the migration with one p_month argument; store, service and memory columns match RETURNS TABLE", async () => {
    const monthly = FUNCTIONS.learning_analytics_monthly;
    const totals = FUNCTIONS.learning_analytics_monthly_totals;
    assert.ok(monthly && totals);
    assert.deepEqual(monthly.params, ["p_month"]);
    assert.deepEqual(totals.params, ["p_month"]);
    assert.deepEqual(LEARNING_MONTHLY_COLUMNS, monthly.columns);
    assert.deepEqual(LEARNING_TOTALS_COLUMNS, totals.columns);
    assert.deepEqual(analytics.MONTHLY_COLUMNS, monthly.columns);
    assert.deepEqual(analytics.TOTALS_COLUMNS, totals.columns);

    const mem = createMemoryAuthStore();
    const domain = (await mem.listKnowledgeDomains())[0];
    const mod = await mem.createModule({
      slug: "zz-sd-analytics",
      title: "zz Analytics",
      language: "en",
      knowledge_domain_id: domain.id,
      sequence_number: 950,
      module_code: "CSL-KM-950",
      estimated_minutes: 5
    });
    await mem.insertLearningAnalyticsEvent({ event_name: "module_start", learning_item_id: mod.id, anon_id: ANON, event_date: "2026-12-02" });
    const memRows = await mem.learningAnalyticsMonthly("2026-12-01");
    assert.deepEqual(Object.keys(memRows[0]), monthly.columns, "memory store mirrors the SQL columns");
    assert.deepEqual(Object.keys(await mem.learningAnalyticsMonthlyTotals("2026-12-01")), totals.columns);
  });

  test("rpc calls use the migration names and argument; rows come back with exactly the RETURNS TABLE columns", async () => {
    const d = createPostgrestDouble();
    const store = createSupabaseAuthStore(d.client);
    d.rpcResults.learning_analytics_monthly = [
      { learning_item_id: ITEM, module_code: "CSL-KM-901", module_slug: "zz-a", module_title: "zz A", start_count: 3, extra: "dropped" }
    ];
    d.rpcResults.learning_analytics_monthly_totals = [{ active_learners: 2, start_count: 3 }];
    const rows = await store.learningAnalyticsMonthly("2026-12-01");
    const totals = await store.learningAnalyticsMonthlyTotals("2026-12-01");
    assert.deepEqual(Object.keys(rows[0]), LEARNING_MONTHLY_COLUMNS);
    assert.equal(rows[0].start_count, 3);
    assert.equal(rows[0].complete_count, null);
    assert.equal("extra" in rows[0], false);
    assert.deepEqual(Object.keys(totals), LEARNING_TOTALS_COLUMNS);
    assert.equal(totals.active_learners, 2);
    const calls = d.ops.filter((o) => o.op === "rpc");
    assert.deepEqual(calls.map((c) => [c.rpc, c.keys, c.error]), [
      ["learning_analytics_monthly", ["p_month"], null],
      ["learning_analytics_monthly_totals", ["p_month"], null]
    ]);
    assert.equal(d.ops.filter((o) => o.table === "learning_analytics_events").length, 0, "the report never reads raw event rows");
  });

  test("a failing rpc becomes learning_analytics_unavailable (no database detail leaks)", async () => {
    const d = createPostgrestDouble();
    const store = createSupabaseAuthStore(d.client);
    d.client.rpc = async () => ({ data: null, error: { code: "42883", message: "function does not exist" } });
    await assert.rejects(store.learningAnalyticsMonthly("2026-12-01"), /learning_analytics_unavailable/);
    await assert.rejects(store.learningAnalyticsMonthlyTotals("2026-12-01"), /learning_analytics_unavailable/);
  });
});
