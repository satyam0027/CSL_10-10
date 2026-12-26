/**
 * A small PostgREST-shaped client over PGlite, enough for the Part 8 member
 * booking store. Queries run as service_role. Not a full Supabase client.
 */

function ident(name) {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error("bad identifier");
  return name;
}

export function createPgliteClient(db) {
  async function asRole(fn) {
    await db.exec("BEGIN");
    try {
      await db.exec("SET LOCAL ROLE service_role");
      const result = await fn();
      await db.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        await db.exec("ROLLBACK");
      } catch (_e) {
        /* already rolled back */
      }
      throw err;
    }
  }

  function from(table) {
    ident(table);
    const state = { table, cols: "*", filters: [], orders: [], limit: null, op: "select", payload: null };
    const api = {
      select(cols) {
        state.cols = cols || "*";
        if (state.cols !== "*") {
          state.cols.split(",").forEach((c) => ident(c.trim()));
        }
        return api;
      },
      insert(row) {
        state.op = "insert";
        state.payload = row;
        return api;
      },
      update(row) {
        state.op = "update";
        state.payload = row;
        return api;
      },
      eq(col, value) {
        state.filters.push({ col: ident(col), op: "=", value });
        return api;
      },
      gte(col, value) {
        state.filters.push({ col: ident(col), op: ">=", value });
        return api;
      },
      lte(col, value) {
        state.filters.push({ col: ident(col), op: "<=", value });
        return api;
      },
      in(col, values) {
        state.filters.push({ col: ident(col), op: "in", value: values });
        return api;
      },
      order(col, opts) {
        state.orders.push({ col: ident(col), asc: !opts || opts.ascending !== false });
        return api;
      },
      limit(n) {
        state.limit = n;
        return api;
      },
      maybeSingle() {
        state.single = "maybe";
        return api;
      },
      single() {
        state.single = "one";
        return api;
      },
      then(resolve, reject) {
        return run().then(resolve, reject);
      }
    };

    async function run() {
      try {
        const data = await asRole(async () => {
          const params = [];
          const where = state.filters
            .map((f) => {
              if (f.op === "in") {
                const list = f.value.map((v) => {
                  params.push(v);
                  return "$" + params.length;
                });
                return f.col + " IN (" + list.join(", ") + ")";
              }
              params.push(f.value);
              return f.col + " " + f.op + " $" + params.length;
            })
            .join(" AND ");
          if (state.op === "insert") {
            const keys = Object.keys(state.payload);
            keys.forEach(ident);
            const values = keys.map((k) => {
              params.push(state.payload[k]);
              return "$" + params.length;
            });
            const sql =
              "INSERT INTO public." +
              state.table +
              " (" +
              keys.join(", ") +
              ") VALUES (" +
              values.join(", ") +
              ") RETURNING *";
            const res = await db.query(sql, params);
            return res.rows;
          }
          if (state.op === "update") {
            const keys = Object.keys(state.payload);
            const sets = keys.map((k) => {
              ident(k);
              params.push(state.payload[k]);
              return k + " = $" + params.length;
            });
            const sql =
              "UPDATE public." +
              state.table +
              " SET " +
              sets.join(", ") +
              (where ? " WHERE " + where : "") +
              " RETURNING *";
            const res = await db.query(sql, params);
            return res.rows;
          }
          let sql = "SELECT " + state.cols + " FROM public." + state.table + (where ? " WHERE " + where : "");
          if (state.orders.length) {
            sql += " ORDER BY " + state.orders.map((o) => o.col + (o.asc ? " ASC" : " DESC")).join(", ");
          }
          if (state.limit != null) sql += " LIMIT " + Number(state.limit);
          const res = await db.query(sql, params);
          return res.rows;
        });
        if (state.single === "maybe") return { data: data[0] || null, error: null };
        if (state.single === "one") {
          if (data.length !== 1) return { data: null, error: { code: "PGRST116", message: "expected one row" } };
          return { data: data[0], error: null };
        }
        return { data, error: null };
      } catch (err) {
        return { data: null, error: { code: err.code || "XX000", message: err.message } };
      }
    }

    return api;
  }

  async function rpc(name, args) {
    ident(name);
    try {
      const data = await asRole(async () => {
        const keys = Object.keys(args || {});
        const params = keys.map((k) => args[k]);
        const call = keys.map((k, i) => ident(k) + " => $" + (i + 1)).join(", ");
        const res = await db.query("SELECT * FROM public." + name + "(" + call + ")", params);
        return res.rows;
      });
      return { data, error: null };
    } catch (err) {
      return { data: null, error: { code: err.code || "XX000", message: err.message } };
    }
  }

  return { from, rpc };
}
