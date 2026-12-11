/**
 * Minimal in-memory Supabase-like client for checkout unit tests.
 */
import crypto from "node:crypto";

function deepClone(v) {
  return JSON.parse(JSON.stringify(v));
}

export function createMemoryCheckoutDb(seed) {
  const tables = {
    report_pricing: [],
    products: [],
    assessment_attempts: [],
    orders_payments: [],
    payment_webhook_events: [],
    product_entitlements: [],
    reports: [],
    report_generation_jobs: [],
    ...(seed || {})
  };

  function matchesFilters(row, filters) {
    for (const f of filters) {
      if (f.type === "eq" && String(row[f.col]) !== String(f.val)) return false;
      if (f.type === "is" && row[f.col] != null) return false;
      if (f.type === "in" && f.vals.indexOf(row[f.col]) === -1) return false;
      if (f.type === "lte") {
        if (!(String(row[f.col]) <= String(f.val))) return false;
      }
      if (f.type === "lt") {
        if (!(String(row[f.col]) < String(f.val))) return false;
      }
    }
    return true;
  }

  function from(tableName) {
    if (!tables[tableName]) tables[tableName] = [];
    const state = {
      table: tableName,
      filters: [],
      orderCol: null,
      orderAsc: true,
      limitN: null,
      mode: "select",
      payload: null,
      patch: null,
      single: false,
      maybeSingle: false,
      columns: "*"
    };

    const api = {
      select(columns) {
        state.columns = columns || "*";
        state.mode = state.mode === "insert" || state.mode === "update" ? state.mode : "select";
        return api;
      },
      insert(row) {
        state.mode = "insert";
        state.payload = Array.isArray(row) ? row : [row];
        return api;
      },
      update(patch) {
        state.mode = "update";
        state.patch = patch;
        return api;
      },
      eq(col, val) {
        state.filters.push({ type: "eq", col, val });
        return api;
      },
      is(col, val) {
        if (val === null) state.filters.push({ type: "is", col });
        else state.filters.push({ type: "eq", col, val });
        return api;
      },
      in(col, vals) {
        state.filters.push({ type: "in", col, vals: vals || [] });
        return api;
      },
      lte(col, val) {
        state.filters.push({ type: "lte", col, val });
        return api;
      },
      lt(col, val) {
        state.filters.push({ type: "lt", col, val });
        return api;
      },
      order(col, opts) {
        state.orderCol = col;
        state.orderAsc = !(opts && opts.ascending === false);
        return api;
      },
      limit(n) {
        state.limitN = n;
        return api;
      },
      single() {
        state.single = true;
        return api.thenable();
      },
      maybeSingle() {
        state.maybeSingle = true;
        return api.thenable();
      },
      then(resolve, reject) {
        return api.thenable().then(resolve, reject);
      },
      thenable() {
        return Promise.resolve().then(() => execute(state));
      }
    };

    // Make awaitable without .single()
    api.then = function (resolve, reject) {
      return api.thenable().then(resolve, reject);
    };

    return api;
  }

  function execute(state) {
    const rows = tables[state.table];

    if (state.mode === "insert") {
      const inserted = [];
      for (const raw of state.payload) {
        const row = Object.assign(
          { id: raw.id || crypto.randomUUID() },
          deepClone(raw)
        );
        // Unique event_id
        if (state.table === "payment_webhook_events") {
          const dup = rows.find((r) => r.event_id === row.event_id);
          if (dup) {
            return {
              data: null,
              error: { code: "23505", message: "duplicate key" }
            };
          }
        }
        if (
          state.table === "orders_payments" &&
          row.status === "paid" &&
          row.attempt_id &&
          row.product_id
        ) {
          const dupPaid = rows.find(
            (r) =>
              r.attempt_id === row.attempt_id &&
              r.product_id === row.product_id &&
              r.status === "paid"
          );
          if (dupPaid) {
            return {
              data: null,
              error: { code: "23505", message: "duplicate paid attempt" }
            };
          }
        }
        rows.push(row);
        inserted.push(row);
      }
      const data = inserted.length === 1 ? inserted[0] : inserted;
      if (state.single || state.maybeSingle) {
        return { data: inserted[0] || null, error: null };
      }
      return { data, error: null };
    }

    let matched = rows.filter((r) => matchesFilters(r, state.filters));
    if (state.orderCol) {
      matched.sort((a, b) => {
        const av = a[state.orderCol];
        const bv = b[state.orderCol];
        if (av === bv) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return state.orderAsc ? (av > bv ? 1 : -1) : av > bv ? -1 : 1;
      });
    }

    if (state.mode === "update") {
      const updated = [];
      for (const row of matched) {
        Object.assign(row, deepClone(state.patch));
        updated.push(deepClone(row));
      }
      if (state.single) {
        if (!updated.length) {
          return { data: null, error: { message: "not found" } };
        }
        return { data: updated[0], error: null };
      }
      if (state.maybeSingle) {
        return { data: updated[0] || null, error: null };
      }
      if (state.limitN != null) {
        return { data: updated.slice(0, state.limitN), error: null };
      }
      return { data: updated, error: null };
    }

    // select
    let out = matched.map(deepClone);
    if (state.limitN != null) out = out.slice(0, state.limitN);
    if (state.single) {
      if (!out.length) return { data: null, error: { message: "not found" } };
      return { data: out[0], error: null };
    }
    if (state.maybeSingle) {
      return { data: out[0] || null, error: null };
    }
    return { data: out, error: null };
  }

  return {
    from,
    _tables: tables
  };
}
