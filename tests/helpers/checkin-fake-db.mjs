// Shared in-memory fake of the check-in tables (copied from checkin-restart.test.mjs).
import crypto from "node:crypto";
export const VERSION_ID = "11111111-1111-4111-8111-111111111111";
export const SCORING_ID = "22222222-2222-4222-8222-222222222222";
export const USER_ID = "33333333-3333-4333-8333-333333333333";

export function uuid() {
  return crypto.randomUUID();
}

export function makeDb() {
  const state = {
    versions: [
      {
        id: VERSION_ID,
        assessment_key: "life_reset",
        version_code: "part5-test",
        status: "approved",
        approved_at: "2026-12-01T00:00:00.000Z",
        domain_labels_i18n: {},
        shared_prompt_i18n: {
          en: { text: "Think about the last 14 days.", is_approved: true }
        }
      }
    ],
    questions: Array.from({ length: 33 }, function (_, i) {
      const n = i + 1;
      const isPref = n >= 31;
      return {
        id: uuid(),
        questionnaire_version_id: VERSION_ID,
        question_number: n,
        domain_key: isPref ? "preferences" : "thinking",
        option_group: isPref ? "pref_area" : "frequency_14d",
        question_kind: isPref ? "preference" : "frequency",
        is_scored: !isPref,
        reverse_score: false,
        sort_order: n,
        prompt_i18n: { en: { text: "Q" + n + "?", is_approved: true } },
        helper_i18n: { en: { text: "", is_approved: false } }
      };
    }),
    options: [
      {
        id: uuid(),
        questionnaire_version_id: VERSION_ID,
        option_group: "frequency_14d",
        value: "never",
        sort_order: 1,
        label_i18n: { en: { text: "Never", is_approved: true } }
      },
      {
        id: uuid(),
        questionnaire_version_id: VERSION_ID,
        option_group: "frequency_14d",
        value: "d1_3",
        sort_order: 2,
        label_i18n: { en: { text: "1–3 days", is_approved: true } }
      },
      {
        id: uuid(),
        questionnaire_version_id: VERSION_ID,
        option_group: "pref_area",
        value: "thinking",
        sort_order: 1,
        label_i18n: { en: { text: "Thinking", is_approved: true } }
      }
    ],
    pricing: [
      {
        assessment_key: "life_reset",
        guest_retention_days: 7,
        retake_interval_days: 30
      }
    ],
    scoring_versions: [
      {
        id: SCORING_ID,
        assessment_key: "life_reset",
        status: "approved",
        approved_at: "2026-12-01T00:00:00.000Z",
        option_scores_json: {},
        band_rules_json: {},
        caption_i18n: {}
      }
    ],
    attempts: [],
    responses: [],
    scores: [],
    reports: [],
    orders: [],
    jobs: [],
    analytics: [],
    products: [],
    removedFiles: [],
    storageFailure: null,
    events: []
  };

  function matches(row, filters) {
    return filters.every(function (f) {
      if (f.op === "eq") return row[f.col] === f.val;
      if (f.op === "in") return f.val.indexOf(row[f.col]) !== -1;
      if (f.op === "is") return row[f.col] == null;
      if (f.op === "lt") return row[f.col] != null && row[f.col] < f.val;
      if (f.op === "gte") return row[f.col] != null && row[f.col] >= f.val;
      return true;
    });
  }

  function tableApi(name) {
    let filters = [];
    let orderCol = null;
    let orderAsc = true;
    let limitN = null;
    let action = "select";
    let payload = null;
    let onConflict = null;
    let rangeFrom = null;
    let rangeTo = null;

    const api = {
      select: function () {
        action =
          action === "update" || action === "insert" || action === "delete" ? action : "select";
        return api;
      },
      insert: function (row) {
        action = "insert";
        payload = row;
        return api;
      },
      update: function (row) {
        action = "update";
        payload = row;
        return api;
      },
      upsert: function (row) {
        action = "upsert";
        payload = row;
        return api;
      },
      eq: function (col, val) {
        filters.push({ op: "eq", col: col, val: val });
        return api;
      },
      in: function (col, vals) {
        filters.push({ op: "in", col: col, val: vals });
        return api;
      },
      lt: function (col, val) {
        filters.push({ op: "lt", col: col, val: val });
        return api;
      },
      gte: function (col, val) {
        filters.push({ op: "gte", col: col, val: val });
        return api;
      },
      range: function (from, to) {
        rangeFrom = from;
        rangeTo = to;
        return api;
      },
      delete: function () {
        action = "delete";
        return api;
      },
      is: function (col, val) {
        filters.push({ op: "is", col: col, val: val });
        return api;
      },
      order: function (col, opts) {
        orderCol = col;
        orderAsc = !(opts && opts.ascending === false);
        return api;
      },
      limit: function (n) {
        limitN = n;
        return api;
      },
      maybeSingle: async function () {
        const res = await api._run();
        const rows = res.data || [];
        return { data: rows[0] || null, error: null };
      },
      single: async function () {
        const res = await api._run();
        const rows = res.data || [];
        if (!rows[0]) return { data: null, error: { message: "not_found" } };
        return { data: rows[0], error: null };
      },
      then: function (resolve, reject) {
        return api._run().then(resolve, reject);
      },
      _run: async function () {
        const rows = state[name] || [];
        if (action === "insert") {
          const row = Object.assign({ id: uuid(), created_at: new Date().toISOString() }, payload);
          if (name === "attempts") {
            row.started_at = row.started_at || new Date().toISOString();
            row.updated_at = row.updated_at || row.started_at;
          }
          rows.push(row);
          state[name] = rows;
          return { data: [row], error: null };
        }
        if (action === "delete") {
          const removed = [];
          state[name] = rows.filter(function (r) {
            if (!matches(r, filters)) return true;
            removed.push(r);
            return false;
          });
          return {
            data: removed.map(function (r) {
              return { id: r.id };
            }),
            error: null
          };
        }
        if (action === "update") {
          const updated = [];
          state[name] = rows.map(function (r) {
            if (!matches(r, filters)) return r;
            const next = Object.assign({}, r, payload);
            updated.push(next);
            return next;
          });
          return { data: updated, error: null };
        }
        if (action === "upsert" && name === "responses") {
          const existing = rows.findIndex(function (r) {
            return r.attempt_id === payload.attempt_id && r.question_number === payload.question_number;
          });
          const row = Object.assign({ id: uuid() }, payload);
          if (existing >= 0) rows[existing] = Object.assign({}, rows[existing], row);
          else rows.push(row);
          state[name] = rows;
          return { data: [row], error: null };
        }

        let found = rows.filter(function (r) {
          return matches(r, filters);
        });
        if (orderCol) {
          found.sort(function (a, b) {
            const av = a[orderCol];
            const bv = b[orderCol];
            if (av === bv) return 0;
            if (av == null) return 1;
            if (bv == null) return -1;
            return av > bv ? (orderAsc ? 1 : -1) : orderAsc ? -1 : 1;
          });
        }
        if (rangeFrom != null) found = found.slice(rangeFrom, rangeTo + 1);
        if (limitN != null) found = found.slice(0, limitN);
        return { data: found, error: null };
      }
    };
    return api;
  }

  return {
    state: state,
    storage: {
      from: function (bucket) {
        return {
          remove: async function (keys) {
            if (state.storageFailure) {
              return { data: null, error: { message: state.storageFailure } };
            }
            keys.forEach(function (k) {
              state.removedFiles.push(bucket + "/" + k);
            });
            return {
              data: keys.map(function (k) {
                return { name: k };
              }),
              error: null
            };
          }
        };
      }
    },
    from: function (table) {
      const map = {
        questionnaire_versions: "versions",
        questions: "questions",
        answer_options: "options",
        report_pricing: "pricing",
        scoring_versions: "scoring_versions",
        assessment_attempts: "attempts",
        assessment_responses: "responses",
        assessment_scores: "scores",
        assessment_events: "events",
        reports: "reports",
        orders_payments: "orders",
        report_generation_jobs: "jobs",
        checkin_analytics_events: "analytics",
        interpretation_templates: "empty",
        observation_rules: "empty",
        practices: "empty",
        learning_items: "empty",
        products: "products"
      };
      const key = map[table] || "empty";
      if (!state[key]) state[key] = [];
      return tableApi(key);
    }
  };

}

/** Wrap a fake db so tests can count round trips (one per from() call). */
export function countingDb(db) {
  const counter = { queries: 0, byTable: {} };
  return {
    state: db.state,
    counter: counter,
    from: function (table) {
      counter.queries += 1;
      counter.byTable[table] = (counter.byTable[table] || 0) + 1;
      return db.from(table);
    }
  };
}
