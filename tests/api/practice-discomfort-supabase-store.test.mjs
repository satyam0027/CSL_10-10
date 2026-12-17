"use strict";

/**
 * practice_discomfort_reports against a PostgREST-style store double.
 * Unknown columns must fail like PostgREST.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";

const require = createRequire(import.meta.url);
const { createSupabaseAuthStore } = require("../../api/_lib/auth-store-supabase.js");

const TABLE_COLUMNS = {
  practice_discomfort_reports: [
    "id",
    "practice_id",
    "content_version",
    "reason_code",
    "note",
    "contact_ok",
    "user_id",
    "status",
    "reviewed_by",
    "reviewed_at",
    "created_at"
  ],
  practices: ["id", "slug", "title"],
  users: ["id", "display_id"]
};

function unknownColumns(table, select) {
  if (!select || select === "*") return [];
  const allowed = TABLE_COLUMNS[table] || [];
  return String(select)
    .split(",")
    .map(function (part) {
      return part.trim();
    })
    .filter(function (col) {
      return col && allowed.indexOf(col) === -1;
    });
}

function createPostgrestDouble(seed) {
  const tables = {
    practice_discomfort_reports: (seed && seed.practice_discomfort_reports) || [],
    practices: (seed && seed.practices) || [],
    users: (seed && seed.users) || []
  };
  const recorded = { selects: [] };

  function from(table) {
    const state = {
      table: table,
      select: "*",
      filters: [],
      error: null,
      insertRow: null,
      updateRow: null,
      limit: null,
      head: false,
      count: null
    };

    function matching() {
      return (tables[table] || []).filter(function (row) {
        return state.filters.every(function (filter) {
          return row[filter.col] === filter.val;
        });
      });
    }

    function project(rows) {
      if (!state.select || state.select === "*") return rows;
      const cols = state.select.split(",").map(function (part) {
        return part.trim();
      });
      return rows.map(function (row) {
        const out = {};
        cols.forEach(function (col) {
          out[col] = row[col];
        });
        return out;
      });
    }

    function execute() {
      if (state.error) return { data: null, error: state.error, count: null };
      if (state.insertRow) {
        const row = Object.assign(
          {
            id: "rep-1",
            status: "new",
            reviewed_at: null,
            created_at: "2026-12-17T00:00:00.000Z"
          },
          state.insertRow
        );
        tables[table].push(row);
        return { data: project([row])[0], error: null };
      }
      if (state.updateRow) {
        const rows = matching();
        rows.forEach(function (row) {
          Object.assign(row, state.updateRow);
        });
        return { data: project(rows)[0] || null, error: null };
      }
      let rows = matching();
      if (state.limit != null) rows = rows.slice(0, state.limit);
      if (state.head) return { data: null, error: null, count: rows.length };
      return { data: project(rows), error: null, count: rows.length };
    }

    const api = {
      select(cols, opts) {
        recorded.selects.push({ table: table, cols: cols });
        const unknown = unknownColumns(table, cols);
        if (unknown.length) {
          state.error = {
            code: "42703",
            message: "column " + table + "." + unknown[0] + " does not exist"
          };
        }
        state.select = cols;
        if (opts && opts.head) state.head = true;
        return api;
      },
      insert(row) {
        state.insertRow = row;
        return api;
      },
      update(row) {
        state.updateRow = row;
        return api;
      },
      eq(col, val) {
        state.filters.push({ col: col, val: val });
        return api;
      },
      order() {
        return api;
      },
      limit(n) {
        state.limit = n;
        return api;
      },
      maybeSingle() {
        const result = execute();
        if (result.error) return Promise.resolve(result);
        const data = Array.isArray(result.data) ? result.data[0] || null : result.data;
        return Promise.resolve({ data: data, error: null });
      },
      single() {
        return api.maybeSingle();
      },
      then(resolve, reject) {
        return Promise.resolve(execute()).then(resolve, reject);
      }
    };
    return api;
  }

  return { recorded: recorded, tables: tables, from: from };
}

describe("practice discomfort supabase store double", () => {
  test("unknown columns fail and list/insert use only migration columns", async () => {
    const fake = createPostgrestDouble({
      practice_discomfort_reports: [
        {
          id: "rep-1",
          practice_id: "prac-1",
          content_version: 1,
          reason_code: "other",
          note: "short",
          contact_ok: false,
          user_id: null,
          status: "new",
          reviewed_by: null,
          reviewed_at: null,
          created_at: "2026-12-17T00:00:00.000Z"
        }
      ]
    });
    const store = createSupabaseAuthStore(fake);
    const rows = await store.listPracticeDiscomfortReports({ limit: 100 });
    assert.equal(rows.length, 1);
    fake.recorded.selects.forEach(function (entry) {
      if (entry.table !== "practice_discomfort_reports") return;
      assert.equal(unknownColumns(entry.table, entry.cols).length, 0, entry.cols);
      assert.notEqual(entry.cols, "*");
    });

    const bad = fake.from("practice_discomfort_reports").select("id,email,ip_address");
    const badResult = await bad;
    assert.equal(badResult.error.code, "42703");

    await store.insertPracticeDiscomfortReport({
      practice_id: "prac-1",
      reason_code: "other",
      contact_ok: false,
      user_id: "should-be-cleared"
    });
    const inserted = fake.tables.practice_discomfort_reports[1];
    assert.equal(inserted.user_id, null);
    assert.equal(inserted.contact_ok, false);
    ["email", "ip", "ip_address", "device_id", "user_agent", "session_id"].forEach(function (key) {
      assert.equal(Object.prototype.hasOwnProperty.call(inserted, key), false, key);
    });

    await store.markPracticeDiscomfortReviewed("rep-1", "staff-1", "2026-12-17T01:00:00.000Z");
    assert.equal(fake.tables.practice_discomfort_reports[0].status, "reviewed");
    assert.equal(fake.tables.practice_discomfort_reports[0].reviewed_at, "2026-12-17T01:00:00.000Z");
  });
});
