/**
 * PostgREST-style double of the Supabase client for store tests.
 * Table columns are read from supabase/migrations, so a select() column or an
 * insert/update key that is not in a migration fails (42703), as it would in
 * PostgREST. Memory-store tests cannot catch that.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Columns per table after every migration (CREATE TABLE bodies + ADD COLUMN). */
export function migrationColumns() {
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

export const COLUMNS = migrationColumns();

/** SQL functions with RETURNS TABLE: parameter names and result columns, from the migrations. */
export function migrationFunctions() {
  const dir = path.join(root, "supabase", "migrations");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const out = {};
  for (const file of files) {
    const sql = fs.readFileSync(path.join(dir, file), "utf8").replace(/--[^\n]*/g, "");
    const re = /CREATE (?:OR REPLACE )?FUNCTION public\.([a-z_][a-z0-9_]*)\(([^)]*)\)\s*RETURNS TABLE \(([\s\S]*?)\n\)/g;
    let m;
    while ((m = re.exec(sql))) {
      const params = m[2]
        .split(",")
        .map((p) => p.trim().split(/\s+/)[0])
        .filter(Boolean);
      const columns = m[3]
        .split("\n")
        .map((line) => (/^\s*([a-z_][a-z0-9_]*)\s+[a-z]/.exec(line) || [])[1])
        .filter(Boolean);
      out[m[1]] = { params, columns };
    }
    // Functions returning one value (integer, uuid, boolean, ...): rpc() sends that value back.
    const scalarRe = /CREATE (?:OR REPLACE )?FUNCTION public\.([a-z_][a-z0-9_]*)\(([^)]*)\)\s*RETURNS (?!TABLE\b)(?!trigger\b)([a-z][a-z0-9_]*)/g;
    while ((m = scalarRe.exec(sql))) {
      if (out[m[1]]) continue;
      const params = m[2]
        .split(",")
        .map((p) => p.trim().split(/\s+/)[0])
        .filter(Boolean);
      out[m[1]] = { params, columns: null, returns: m[3] };
    }
  }
  return out;
}

export const FUNCTIONS = migrationFunctions();

/**
 * Tables where service_role may SELECT only some columns (GRANT SELECT (cols) ... TO
 * service_role in a migration). Selecting any other column, or "*", is refused with
 * 42501 as PostgREST would.
 */
export function migrationColumnGrants() {
  const dir = path.join(root, "supabase", "migrations");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const out = {};
  for (const file of files) {
    const sql = fs.readFileSync(path.join(dir, file), "utf8").replace(/--[^\n]*/g, "");
    const re = /GRANT SELECT \(([^)]*)\)\s+ON TABLE public\.([a-z_][a-z0-9_]*) TO ([^;]*);/g;
    let m;
    while ((m = re.exec(sql))) {
      if (!/\bservice_role\b/.test(m[3])) continue;
      out[m[2]] = new Set(m[1].split(",").map((c) => c.trim()).filter(Boolean));
    }
  }
  return out;
}

export const COLUMN_GRANTS = migrationColumnGrants();

export function parseInList(raw) {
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

export const UNIQUE = {
  learning_items: [["slug"], ["sequence_number"], ["module_code"]],
  knowledge_revisions: [["learning_item_id", "version"]],
  learning_item_dimensions: [["learning_item_id", "dimension_id"]],
  learning_item_practices: [["learning_item_id", "practice_id"]],
  learning_item_related: [["learning_item_id", "related_item_id"]],
  saved_items: [["user_id", "item_kind", "item_id"]],
  recently_viewed: [["user_id", "item_kind", "item_id"]],
  content_progress: [["user_id", "content_kind", "content_key"]],
  member_activity_events: [["user_id", "dedupe_key"]],
  recommendation_map: [["map_key", "source_kind", "source_value", "target_kind", "target_ref"]],
  learning_pathways: [["slug"]],
  // (pathway_id, position) is also unique but DEFERRABLE INITIALLY DEFERRED (checked at commit), so it is not checked per row here.
  learning_pathway_items: [["pathway_id", "learning_item_id"]],
  ip_assets: [["asset_code"]],
  ip_asset_links: [["ip_asset_id", "learning_item_id"]],
  ip_asset_practice_links: [["ip_asset_id", "practice_id"]],
  learning_analytics_events: [["event_name", "learning_item_id", "anon_id", "event_date"]],
  experts: [["user_id"], ["slug"]],
  expert_services: [["service_code"]],
  legal_entities: [["code"]]
};

export function createPostgrestDouble() {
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
      // A filter or sort on a column needs SELECT on that column too.
      if (COLUMN_GRANTS[table] && !COLUMN_GRANTS[table].has(c)) {
        fail({ code: "42501", message: "permission denied for table " + table });
      }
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
        const granted = COLUMN_GRANTS[table];
        if (granted) {
          const wanted = st.select === "*" ? ["*"] : st.select.split(",").map((s) => s.trim());
          const denied = wanted.find((c) => c === "*" || !granted.has(c));
          if (denied) fail({ code: "42501", message: "permission denied for table " + table });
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
      is(c, v) {
        col(c);
        if (v === null) st.filters.push((r) => r[c] == null);
        else fail({ code: "PGRST100", message: "unsupported is." + v });
        return q;
      },
      gt(c, v) {
        col(c);
        st.filters.push((r) => r[c] != null && String(r[c]) > String(v));
        return q;
      },
      gte(c, v) {
        col(c);
        st.filters.push((r) => r[c] != null && String(r[c]) >= String(v));
        return q;
      },
      lt(c, v) {
        col(c);
        st.filters.push((r) => r[c] != null && String(r[c]) < String(v));
        return q;
      },
      lte(c, v) {
        col(c);
        st.filters.push((r) => r[c] != null && String(r[c]) <= String(v));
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
          // PostgREST upsert without ignoreDuplicates is ON CONFLICT DO UPDATE:
          // only the sent columns change on the existing row.
          if (st.op === "upsert" && st.opts && st.opts.onConflict && !st.opts.ignoreDuplicates) {
            const keys = st.opts.onConflict.split(",").map((s) => s.trim());
            const existing = all.find((r) => keys.every((k) => r[k] != null && String(r[k]) === String(row[k])));
            if (existing) {
              Object.assign(existing, raw);
              inserted.push(existing);
              continue;
            }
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
          if (table === "ip_assets" && "asset_code" in st.payload && String(st.payload.asset_code) !== String(r.asset_code)) {
            const err = { code: "23514", message: "ip_assets_asset_code_locked: asset_code cannot change once set." };
            ops[ops.length - 1].error = err;
            return { data: null, error: err };
          }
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

  /**
   * rpc(): the function must exist in a migration and the argument names must be
   * its parameters. Rows come from rpcResults[name], trimmed to the function's
   * RETURNS TABLE columns (what PostgREST would send back).
   */
  const rpcResults = {};
  async function rpc(name, args) {
    const keys = Object.keys(args || {});
    const fn = FUNCTIONS[name];
    let error = null;
    if (!fn) error = { code: "PGRST202", message: "function public." + name + " not found" };
    else if (keys.length !== fn.params.length || keys.some((k) => !fn.params.includes(k))) {
      error = { code: "PGRST202", message: "function public." + name + "(" + keys.join(", ") + ") not found" };
    }
    ops.push({ table: null, op: "rpc", rpc: name, keys, error });
    if (error) return { data: null, error };
    if (fn.columns === null) {
      return { data: Object.prototype.hasOwnProperty.call(rpcResults, name) ? rpcResults[name] : null, error: null };
    }
    const rows = (rpcResults[name] || []).map((row) => {
      const outRow = {};
      fn.columns.forEach((c) => {
        if (Object.prototype.hasOwnProperty.call(row, c)) outRow[c] = row[c];
      });
      return outRow;
    });
    return { data: rows, error: null };
  }

  return { client: { from, rpc }, data, ops, rowsOf, rpcResults };
}
