"use strict";

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { makeDb, countingDb, USER_ID } from "../helpers/checkin-fake-db.mjs";

const require = createRequire(import.meta.url);
const { createCheckinService, clearCatalogCache } = require("../../api/_lib/checkin-service.js");

function service(db, extra) {
  return createCheckinService(
    Object.assign(
      {
        db: db,
        catalogCache: new Map(),
        env: {
          appEnv: "test",
          isProduction: false,
          otpPepper: "test-pepper",
          sessionSecret: "test-session"
        }
      },
      extra || {}
    )
  );
}

async function startGuest(checkin, userId) {
  const started = await checkin.startAttempt({
    userId: userId || null,
    guestToken: null,
    locale: "en"
  });
  assert.equal(started.ok, true);
  return started;
}

// ---- Problem 2: speed ------------------------------------------------------

test("question catalog is loaded from the database once, then served from memory", async () => {
  const base = makeDb();
  const db = countingDb(base);
  const checkin = service(db);
  const started = await startGuest(checkin);

  const before = db.counter.byTable.questions || 0;
  const versionsBefore = db.counter.byTable.questionnaire_versions || 0;
  for (let n = 1; n <= 5; n += 1) {
    const res = await checkin.saveAnswer({
      guestToken: started.guestToken,
      questionNumber: n,
      optionValue: "never"
    });
    assert.equal(res.ok, true);
  }
  // Starting loaded the catalog. Five answers add no catalog reads at all.
  assert.ok(before >= 1);
  assert.equal(db.counter.byTable.questions || 0, before);
  assert.equal(db.counter.byTable.questionnaire_versions || 0, versionsBefore);
});

test("catalog cache never holds scores or Hindi drafts, and can be cleared", async () => {
  const cache = new Map();
  const checkin = service(makeDb(), { catalogCache: cache });
  const started = await startGuest(checkin);
  const cached = Array.from(cache.values())[0].catalog;
  const text = JSON.stringify(cached);
  assert.equal(/"score"|option_score|excludes_from_scoring|"hi"/.test(text), false);
  assert.ok(started.catalog.questions.length > 0);
  clearCatalogCache(cache);
  assert.equal(cache.size, 0);
});

test("saving one answer needs at most 4 database round trips", async () => {
  const base = makeDb();
  const db = countingDb(base);
  const checkin = service(db);
  const started = await startGuest(checkin);

  // warm the catalog cache with the first answer, then measure the next one
  await checkin.saveAnswer({ guestToken: started.guestToken, questionNumber: 1, optionValue: "never" });
  const before = db.counter.queries;
  const res = await checkin.saveAnswer({
    guestToken: started.guestToken,
    questionNumber: 2,
    optionValue: "d1_3",
    currentQuestionNumber: 3
  });
  const used = db.counter.queries - before;
  assert.equal(res.ok, true);
  assert.ok(used <= 4, "round trips for one answer: " + used);
  assert.equal(res.attempt.current_question_number, 3);

  const stored = base.state.responses.filter(function (r) {
    return r.question_number === 2;
  });
  assert.equal(stored.length, 1);
  assert.equal(stored[0].option_value, "d1_3");
  assert.equal(base.state.attempts[0].current_question_number, 3);
});

test("answers are validated against the approved catalog and re-answering overwrites", async () => {
  const db = makeDb();
  const checkin = service(db);
  const started = await startGuest(checkin);
  await checkin.saveAnswer({ guestToken: started.guestToken, questionNumber: 4, optionValue: "never" });
  await checkin.saveAnswer({ guestToken: started.guestToken, questionNumber: 4, optionValue: "d1_3" });
  const rows = db.state.responses.filter(function (r) {
    return r.question_number === 4;
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].option_value, "d1_3");

  const bad = await checkin.saveAnswer({
    guestToken: started.guestToken,
    questionNumber: 99,
    optionValue: "never"
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 400);
});

// ---- Problem 1: signed-in member, guest cookie, result ---------------------

test("complete writes the score and marks the attempt completed in one request", async () => {
  const db = makeDb();
  const checkin = service(db);
  const started = await startGuest(checkin);
  await checkin.saveAnswer({ guestToken: started.guestToken, questionNumber: 1, optionValue: "never" });

  const done = await checkin.completeAndScore({ guestToken: started.guestToken });
  assert.equal(done.ok, true);
  assert.equal(db.state.scores.length, 1);
  assert.equal(db.state.attempts[0].status, "completed");

  const result = await checkin.getResult({
    attemptId: done.attempt_id,
    guestToken: started.guestToken
  });
  assert.equal(result.ok, true);
});

test("signed-in member with a guest cookie: attempt attaches to the account on complete", async () => {
  const db = makeDb();
  const checkin = service(db);
  const started = await startGuest(checkin); // started while not recognised as signed in
  await checkin.saveAnswer({ guestToken: started.guestToken, questionNumber: 1, optionValue: "never" });

  const done = await checkin.completeAndScore({
    userId: USER_ID,
    guestToken: started.guestToken
  });
  assert.equal(done.ok, true);
  assert.equal(db.state.attempts[0].user_id, USER_ID);
  assert.equal(db.state.scores[0].user_id, USER_ID);
  assert.equal(
    db.state.responses.every(function (r) {
      return r.user_id === USER_ID;
    }),
    true
  );

  // Readable by the account alone (no cookie) and still by the cookie.
  const byUser = await checkin.getResult({ attemptId: done.attempt_id, userId: USER_ID });
  assert.equal(byUser.ok, true);
  const byCookie = await checkin.getResult({
    attemptId: done.attempt_id,
    guestToken: started.guestToken
  });
  assert.equal(byCookie.ok, true);
});

test("an open guest attempt is picked up by the member who holds its cookie", async () => {
  const db = makeDb();
  const checkin = service(db);
  const started = await startGuest(checkin);

  const res = await checkin.saveAnswer({
    userId: USER_ID,
    guestToken: started.guestToken,
    questionNumber: 1,
    optionValue: "never"
  });
  assert.equal(res.ok, true);
  assert.equal(db.state.attempts.length, 1);
  assert.equal(db.state.attempts[0].user_id, USER_ID);
  assert.equal(db.state.attempts[0].expires_at, null);
});

test("a member's own open attempt wins; the guest attempt is not merged into it", async () => {
  const db = makeDb();
  const checkin = service(db);
  const guest = await startGuest(checkin);
  const own = await startGuest(checkin, USER_ID);
  const res = await checkin.saveAnswer({
    userId: USER_ID,
    guestToken: guest.guestToken,
    questionNumber: 1,
    optionValue: "never"
  });
  assert.equal(res.ok, true);
  assert.equal(res.attempt.id, own.attempt.id);
  const guestRow = db.state.attempts.find(function (a) {
    return a.id === guest.attempt.id;
  });
  assert.equal(guestRow.user_id, null);
});

test("someone else's cookie cannot attach or read an attempt", async () => {
  const db = makeDb();
  const checkin = service(db);
  const started = await startGuest(checkin);
  await checkin.saveAnswer({ guestToken: started.guestToken, questionNumber: 1, optionValue: "never" });
  const done = await checkin.completeAndScore({ guestToken: started.guestToken });

  const other = await checkin.getResult({
    attemptId: done.attempt_id,
    userId: USER_ID,
    guestToken: "someone-elses-token"
  });
  assert.equal(other.ok, false);
  assert.equal(other.status, 403);
  assert.equal(db.state.attempts[0].user_id, null);
});

test("result route reasons: 404 invalid id, 404 unknown attempt, 403 wrong cookie", async () => {
  const db = makeDb();
  const checkin = service(db);
  const started = await startGuest(checkin);
  await checkin.saveAnswer({ guestToken: started.guestToken, questionNumber: 1, optionValue: "never" });
  const done = await checkin.completeAndScore({ guestToken: started.guestToken });

  const bad = await checkin.getResult({ attemptId: "not-a-uuid" });
  assert.equal(bad.status, 404);
  assert.equal(bad.reason, "invalid_attempt_id");

  const unknown = await checkin.getResult({
    attemptId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    guestToken: started.guestToken
  });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.reason, "attempt_not_found");

  const wrong = await checkin.getResult({ attemptId: done.attempt_id, guestToken: "nope" });
  assert.equal(wrong.status, 403);
  assert.equal(wrong.reason, "identity_mismatch");

  // yes/no facts used by the test-only diagnostics line
  assert.equal(bad.attemptFound, false);
  assert.equal(unknown.attemptFound, false);
  assert.equal(unknown.hasScore, false);
  assert.equal(wrong.attemptFound, true);
  assert.equal(wrong.hasScore, true);
});

// ---- Problem 1: half-finished completion ----------------------------------

function failCompletedUpdateOnce(base) {
  let failed = false;
  return {
    state: base.state,
    from: function (table) {
      const t = base.from(table);
      if (table !== "assessment_attempts") return t;
      const orig = t.update;
      t.update = function (row) {
        if (!failed && row && row.status === "completed") {
          failed = true;
          const chain = {
            eq: function () {
              return chain;
            },
            then: function (resolve, reject) {
              return Promise.resolve({ data: null, error: { message: "boom" } }).then(
                resolve,
                reject
              );
            }
          };
          return chain;
        }
        return orig(row);
      };
      return t;
    }
  };
}

test("if marking completed fails after scoring, the error is raised and a retry finishes it", async () => {
  const base = makeDb();
  const checkin = service(failCompletedUpdateOnce(base));
  const started = await startGuest(checkin);
  await checkin.saveAnswer({ guestToken: started.guestToken, questionNumber: 1, optionValue: "never" });

  await assert.rejects(checkin.completeAndScore({ guestToken: started.guestToken }));
  assert.equal(base.state.scores.length, 1);
  assert.equal(base.state.attempts[0].status, "in_progress");

  // The result page itself heals it instead of showing "not found".
  const healed = await checkin.completeAndScore({ guestToken: started.guestToken });
  assert.equal(healed.ok, true);
  assert.equal(base.state.scores.length, 1);
  assert.equal(base.state.attempts[0].status, "completed");
});

test("two parallel complete calls keep exactly one score and finish completed", async () => {
  const base = makeDb();
  let inserted = false;
  const racing = {
    state: base.state,
    from: function (table) {
      const t = base.from(table);
      if (table !== "assessment_scores") return t;
      const origInsert = t.insert;
      t.insert = function (row) {
        if (inserted) return origInsert(row);
        inserted = true;
        // A parallel request wins the unique (attempt_id) race first.
        base.state.scores.push(Object.assign({ id: "winner" }, row));
        const chain = {
          select: function () {
            return chain;
          },
          single: async function () {
            return { data: null, error: { code: "23505", message: "duplicate key" } };
          }
        };
        return chain;
      };
      return t;
    }
  };
  const checkin = service(racing);
  const started = await startGuest(checkin);
  const done = await checkin.completeAndScore({ guestToken: started.guestToken });
  assert.equal(done.ok, true);
  assert.equal(base.state.scores.length, 1);
  assert.equal(base.state.attempts[0].status, "completed");
});
