"use strict";

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import crypto from "node:crypto";

const require = createRequire(import.meta.url);
const { createCheckinService } = require("../../api/_lib/checkin-service.js");

const VERSION_ID = "11111111-1111-4111-8111-111111111111";
const SCORING_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

function uuid() {
  return crypto.randomUUID();
}

function makeDb() {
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
    events: []
  };

  function matches(row, filters) {
    return filters.every(function (f) {
      if (f.op === "eq") return row[f.col] === f.val;
      if (f.op === "in") return f.val.indexOf(row[f.col]) !== -1;
      if (f.op === "is") return row[f.col] == null;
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

    const api = {
      select: function () {
        action = action === "update" || action === "insert" ? action : "select";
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
        if (limitN != null) found = found.slice(0, limitN);
        return { data: found, error: null };
      }
    };
    return api;
  }

  return {
    state: state,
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
        interpretation_templates: "empty",
        observation_rules: "empty",
        practices: "empty",
        learning_items: "empty",
        products: "empty"
      };
      const key = map[table] || "empty";
      if (!state[key]) state[key] = [];
      return tableApi(key);
    }
  };
}

function service(db, appEnv) {
  return createCheckinService({
    db: db,
    env: {
      appEnv: appEnv || "test",
      isProduction: false,
      otpPepper: "test-pepper",
      sessionSecret: "test-session"
    }
  });
}

test("getSession returns completed screen data, not question resume", async () => {
  const db = makeDb();
  const guestHash = "a".repeat(64);
  const attemptId = uuid();
  db.state.attempts.push({
    id: attemptId,
    assessment_key: "life_reset",
    questionnaire_version_id: VERSION_ID,
    user_id: null,
    guest_token_hash: guestHash,
    status: "completed",
    current_question_number: 33,
    locale: "en",
    started_at: "2026-12-01T00:00:00.000Z",
    completed_at: "2026-12-01T01:00:00.000Z",
    expires_at: null
  });

  const checkin = service(db, "test");
  // Forge guest token that hashes to guestHash by stubbing
  const realHash = checkin.hashGuestToken;
  const token = "guest-token-1";
  // Override hash by placing attempt under the real hash
  db.state.attempts[0].guest_token_hash = realHash(token);

  const session = await checkin.getSession({ guestToken: token });
  assert.equal(session.ok, true);
  assert.equal(session.session_kind, "completed");
  assert.equal(session.attempt.status, "completed");
  assert.equal(session.catalog, null);
  assert.equal(session.attempt.current_question_number, 33);
  assert.ok(session.retake);
});

test("startAttempt refuses to reopen a completed attempt as questions", async () => {
  const db = makeDb();
  const checkin = service(db, "test");
  const token = "guest-completed";
  db.state.attempts.push({
    id: uuid(),
    assessment_key: "life_reset",
    questionnaire_version_id: VERSION_ID,
    user_id: null,
    guest_token_hash: checkin.hashGuestToken(token),
    status: "completed",
    current_question_number: 33,
    locale: "en",
    started_at: "2026-12-01T00:00:00.000Z",
    completed_at: "2026-12-01T01:00:00.000Z",
    expires_at: null
  });

  const result = await checkin.startAttempt({ guestToken: token, locale: "en" });
  assert.equal(result.ok, false);
  assert.equal(result.error, "already_completed");
  assert.equal(result.session_kind, "completed");
  assert.equal(result.attempt.status, "completed");
});

test("startOver abandons unfinished attempt and creates a new one with new guest token", async () => {
  const db = makeDb();
  const checkin = service(db, "test");
  const oldToken = "guest-old";
  const oldId = uuid();
  db.state.attempts.push({
    id: oldId,
    assessment_key: "life_reset",
    questionnaire_version_id: VERSION_ID,
    user_id: null,
    guest_token_hash: checkin.hashGuestToken(oldToken),
    status: "in_progress",
    current_question_number: 12,
    locale: "en",
    started_at: "2026-12-10T00:00:00.000Z",
    completed_at: null,
    expires_at: null
  });

  const result = await checkin.startOverAttempt({ guestToken: oldToken, locale: "en" });
  assert.equal(result.ok, true);
  assert.equal(result.created, true);
  assert.equal(result.abandoned_attempt_id, oldId);
  assert.ok(result.guestToken);
  assert.notEqual(result.guestToken, oldToken);

  const abandoned = db.state.attempts.find(function (a) {
    return a.id === oldId;
  });
  assert.equal(abandoned.status, "abandoned");
  assert.equal(abandoned.guest_token_hash, checkin.hashGuestToken(oldToken));

  const fresh = db.state.attempts.find(function (a) {
    return a.id === result.attempt.id;
  });
  assert.equal(fresh.status, "in_progress");
  assert.equal(fresh.current_question_number, 1);
  assert.equal(fresh.guest_token_hash, checkin.hashGuestToken(result.guestToken));
  assert.notEqual(fresh.guest_token_hash, abandoned.guest_token_hash);
});

test("startNew keeps completed history and replaces guest cookie when interval allows", async () => {
  const db = makeDb();
  db.state.pricing[0].retake_interval_days = 0;
  const checkin = service(db, "test");
  const oldToken = "guest-done";
  const oldId = uuid();
  db.state.attempts.push({
    id: oldId,
    assessment_key: "life_reset",
    questionnaire_version_id: VERSION_ID,
    user_id: null,
    guest_token_hash: checkin.hashGuestToken(oldToken),
    status: "completed",
    current_question_number: 33,
    locale: "en",
    started_at: "2026-12-01T00:00:00.000Z",
    completed_at: "2026-12-01T01:00:00.000Z",
    expires_at: null
  });
  db.state.scores.push({
    id: uuid(),
    attempt_id: oldId,
    domain_scores: { thinking: { status: "scored", score_display: 5 } }
  });

  const result = await checkin.startNewAttempt({ guestToken: oldToken, locale: "en" });
  assert.equal(result.ok, true);
  assert.equal(result.previous_attempt_id, oldId);
  assert.ok(result.guestToken);
  assert.notEqual(result.guestToken, oldToken);

  const old = db.state.attempts.find(function (a) {
    return a.id === oldId;
  });
  assert.equal(old.status, "completed");
  assert.equal(old.guest_token_hash, checkin.hashGuestToken(oldToken));
  assert.equal(db.state.scores[0].attempt_id, oldId);

  // Old cookie no longer resolves the new in-progress; new cookie does
  const withOld = await checkin.getSession({ guestToken: oldToken });
  assert.equal(withOld.session_kind, "completed");
  assert.equal(withOld.attempt.id, oldId);

  const withNew = await checkin.getSession({ guestToken: result.guestToken });
  assert.equal(withNew.session_kind, "in_progress");
  assert.equal(withNew.attempt.id, result.attempt.id);
});

test("startNew blocks when retake interval has not elapsed", async () => {
  const db = makeDb();
  db.state.pricing[0].retake_interval_days = 30;
  const checkin = service(db, "production");
  // force non-test clamp path via env
  const checkinProd = createCheckinService({
    db: db,
    env: {
      appEnv: "production",
      isProduction: true,
      otpPepper: "test-pepper",
      sessionSecret: "test-session"
    }
  });
  const token = "guest-wait";
  db.state.attempts.push({
    id: uuid(),
    assessment_key: "life_reset",
    questionnaire_version_id: VERSION_ID,
    user_id: null,
    guest_token_hash: checkinProd.hashGuestToken(token),
    status: "completed",
    current_question_number: 33,
    locale: "en",
    started_at: new Date().toISOString(),
    completed_at: new Date().toISOString(),
    expires_at: null
  });

  const result = await checkinProd.startNewAttempt({ guestToken: token, locale: "en" });
  assert.equal(result.ok, false);
  assert.equal(result.error, "retake_too_early");
  assert.ok(result.retake);
  assert.equal(result.retake.can_start_new, false);
  assert.ok(result.retake.next_available_at);
  assert.equal(db.state.attempts.length, 1);
});

test("complete then getResult with the same guest cookie returns 200", async () => {
  const db = makeDb();
  db.state.pricing[0].retake_interval_days = 0;
  const checkin = service(db, "test");
  const token = "guest-complete-then-result";

  const started = await checkin.startAttempt({ guestToken: null, locale: "en" });
  assert.equal(started.ok, true);
  assert.ok(started.guestToken);
  // Use the cookie token issued at start (simulates browser keeping csl_checkin_guest).
  const cookie = started.guestToken;
  const attemptId = started.attempt.id;

  // Same cookie must still match the attempt hash after complete (no rotation).
  assert.equal(
    db.state.attempts[0].guest_token_hash,
    checkin.hashGuestToken(cookie)
  );

  // Seed a stored score so complete is idempotent without full Q1–30 answers.
  db.state.scores.push({
    id: uuid(),
    attempt_id: attemptId,
    scoring_version_id: SCORING_ID,
    domain_scores: {
      thinking: {
        status: "scored",
        score_display: 6,
        band_key: "mid",
        band_label: "Some recurring",
        valid_count: 5
      }
    },
    metadata: { caption: "Synthetic caption." },
    computed_at: new Date().toISOString()
  });

  const completed = await checkin.completeAndScore({
    guestToken: cookie,
    attemptId: attemptId
  });
  assert.equal(completed.ok, true);
  assert.equal(completed.attempt_id, attemptId);
  assert.equal(completed.already_scored, true);

  // complete must not mint a new guest token or change the stored hash
  assert.equal(
    db.state.attempts.find(function (a) {
      return a.id === attemptId;
    }).guest_token_hash,
    checkin.hashGuestToken(cookie)
  );

  const result = await checkin.getResult({
    attemptId: attemptId,
    guestToken: cookie
  });
  assert.equal(result.ok, true);
  assert.equal(result.result.attempt_id, attemptId);

  const wrongCookie = await checkin.getResult({
    attemptId: attemptId,
    guestToken: "different-guest-token"
  });
  assert.equal(wrongCookie.ok, false);
  assert.equal(wrongCookie.error, "forbidden");
  assert.equal(wrongCookie.status, 403);
});

test("member startNew keeps old attempt under same user_id", async () => {
  const db = makeDb();
  db.state.pricing[0].retake_interval_days = 0;
  const checkin = service(db, "test");
  const oldId = uuid();
  db.state.attempts.push({
    id: oldId,
    assessment_key: "life_reset",
    questionnaire_version_id: VERSION_ID,
    user_id: USER_ID,
    guest_token_hash: null,
    status: "completed",
    current_question_number: 33,
    locale: "en",
    started_at: "2026-11-01T00:00:00.000Z",
    completed_at: "2026-11-01T01:00:00.000Z",
    expires_at: null
  });

  const result = await checkin.startNewAttempt({ userId: USER_ID, locale: "en" });
  assert.equal(result.ok, true);
  assert.equal(result.guestToken, null);
  assert.equal(result.attempt.status, "in_progress");

  const old = db.state.attempts.find(function (a) {
    return a.id === oldId;
  });
  assert.equal(old.status, "completed");
  assert.equal(old.user_id, USER_ID);

  const session = await checkin.getSession({ userId: USER_ID });
  assert.equal(session.session_kind, "in_progress");
  assert.notEqual(session.attempt.id, oldId);
});
