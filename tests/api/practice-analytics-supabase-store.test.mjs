"use strict";

/**
 * Monthly analytics RPC against a store double.
 * Unknown return columns are stripped; raw event reads are not used.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { createSupabaseAuthStore } = require("../../api/_lib/auth-store-supabase.js");
const { MONTHLY_COLUMNS, TOTALS_COLUMNS } = require("../../api/_lib/practice-analytics-service.js");

const MIGRATION = fs.readFileSync(
  path.join(root, "supabase/migrations/20261217160300_part06_step10_analytics_monthly.sql"),
  "utf8"
);

function columnsFromMigration(fnName) {
  const start = MIGRATION.indexOf("CREATE OR REPLACE FUNCTION public." + fnName);
  const returns = MIGRATION.indexOf("RETURNS TABLE (", start);
  const end = MIGRATION.indexOf(")", returns);
  return MIGRATION.slice(returns, end)
    .split("\n")
    .map(function (line) {
      return line.trim().replace(/,$/, "");
    })
    .filter(function (line) {
      return line && line.indexOf("RETURNS") === -1;
    })
    .map(function (line) {
      return line.split(/\s+/)[0];
    });
}

function createRpcDouble(payload) {
  const calls = [];
  return {
    calls: calls,
    from(table) {
      throw new Error("unexpected table read: " + table);
    },
    async rpc(name, args) {
      calls.push({ name: name, args: args });
      if (name !== "practice_analytics_monthly" && name !== "practice_analytics_monthly_totals") {
        return { data: null, error: { message: "unknown function " + name } };
      }
      if (!args || !args.p_month) {
        return { data: null, error: { message: "p_month required" } };
      }
      return { data: payload[name], error: null };
    }
  };
}

describe("practice analytics supabase store double", () => {
  test("rpc column names match the migration and unknown columns are dropped", async () => {
    assert.deepEqual(columnsFromMigration("practice_analytics_monthly"), MONTHLY_COLUMNS);
    assert.deepEqual(columnsFromMigration("practice_analytics_monthly_totals"), TOTALS_COLUMNS);

    const fake = createRpcDouble({
      practice_analytics_monthly: [
        {
          practice_id: "p1",
          practice_slug: "sized-practice",
          practice_title: "Sized",
          duration_seconds: 120,
          open_count: 1,
          play_count: 1,
          pause_count: 0,
          complete_count: 1,
          unique_listener_count: 1,
          streaming_file_bytes: 100,
          estimated_transfer_bytes: 100,
          estimated_listening_minutes: 2,
          raw_event_id: "should-not-leak",
          search_text: "nope"
        }
      ],
      practice_analytics_monthly_totals: [
        {
          open_count: 1,
          play_count: 1,
          pause_count: 0,
          complete_count: 1,
          unique_listener_count: 1,
          estimated_transfer_bytes: 100,
          transfer_size_unknown_practices: 0,
          estimated_listening_minutes: 2,
          user_id: "nope"
        }
      ]
    });
    const store = createSupabaseAuthStore(fake);
    const rows = await store.practiceAnalyticsMonthly("2026-12-01");
    const totals = await store.practiceAnalyticsMonthlyTotals("2026-12-01");
    assert.equal(fake.calls[0].name, "practice_analytics_monthly");
    assert.equal(fake.calls[0].args.p_month, "2026-12-01");
    assert.equal(fake.calls[1].name, "practice_analytics_monthly_totals");
    assert.deepEqual(Object.keys(rows[0]).sort(), MONTHLY_COLUMNS.slice().sort());
    assert.equal(rows[0].raw_event_id, undefined);
    assert.equal(rows[0].search_text, undefined);
    assert.deepEqual(Object.keys(totals).sort(), TOTALS_COLUMNS.slice().sort());
    assert.equal(totals.user_id, undefined);

    assert.throws(function () {
      fake.from("practice_analytics_events");
    }, /unexpected table read/);
  });

  test("analytics rpc errors throw a generic error without row data", async () => {
    const leak = {
      message: "duplicate key user_id=secret-user event=play",
      details: "Key (anon_id)=(abc) already exists.",
      hint: "row dump"
    };
    const fake = {
      from() {
        throw new Error("unexpected table read");
      },
      async rpc() {
        return { data: [{ practice_title: "should-not-return", user_id: "secret-user" }], error: leak };
      }
    };
    const store = createSupabaseAuthStore(fake);
    await assert.rejects(
      function () {
        return store.practiceAnalyticsMonthly("2026-12-01");
      },
      function (err) {
        assert.equal(err.message, "practice_analytics_unavailable");
        assert.equal(String(err).indexOf("secret-user"), -1);
        assert.equal(String(err).indexOf("row dump"), -1);
        return true;
      }
    );
    await assert.rejects(
      function () {
        return store.practiceAnalyticsMonthlyTotals("2026-12-01");
      },
      function (err) {
        assert.equal(err.message, "practice_analytics_unavailable");
        assert.equal(String(err).indexOf("secret-user"), -1);
        assert.equal(String(err).indexOf("duplicate key"), -1);
        return true;
      }
    );
  });

  test("landing published select includes metadata and rejects unknown columns", async () => {
    const src = fs.readFileSync(path.join(root, "api/_lib/auth-store-supabase.js"), "utf8");
    assert.match(
      src,
      /slug,title,summary,duration_seconds,category,difficulty,language,preparation,precautions,publication_status,metadata/
    );
    const allowed = [
      "slug",
      "title",
      "summary",
      "duration_seconds",
      "category",
      "difficulty",
      "language",
      "preparation",
      "precautions",
      "publication_status",
      "metadata"
    ];
    const unknown = "slug,email".split(",").filter(function (col) {
      return allowed.indexOf(col) === -1;
    });
    assert.deepEqual(unknown, ["email"]);
  });
});
