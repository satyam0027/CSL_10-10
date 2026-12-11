/**
 * Life Reset Check-in scoring unit tests (guide cases).
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  scoreDomainFromValidScores,
  bandForDisplayScore,
  scoreDomain,
  scoreAttempt,
  applyReverse,
  DEFAULT_BANDS
} = require("../../api/_lib/checkin-scoring.js");

describe("checkin-scoring domain formula", () => {
  test("[2,1,3,2,1] gives 9.0", () => {
    const r = scoreDomainFromValidScores([2, 1, 3, 2, 1]);
    assert.equal(r.status, "scored");
    assert.equal(r.score_stored, 9);
    assert.equal(r.score_display, 9.0);
  });

  test("all never (0) gives 0.0", () => {
    const r = scoreDomainFromValidScores([0, 0, 0, 0, 0]);
    assert.equal(r.status, "scored");
    assert.equal(r.score_stored, 0);
    assert.equal(r.score_display, 0.0);
  });

  test("all 8–14 days (3) gives 15.0", () => {
    const r = scoreDomainFromValidScores([3, 3, 3, 3, 3]);
    assert.equal(r.status, "scored");
    assert.equal(r.score_stored, 15);
    assert.equal(r.score_display, 15.0);
  });

  test("sums of 5, 6, 10, 11 over five answers", () => {
    assert.equal(scoreDomainFromValidScores([1, 1, 1, 1, 1]).score_display, 5.0); // sum 5
    assert.equal(scoreDomainFromValidScores([2, 1, 1, 1, 1]).score_display, 6.0); // sum 6
    assert.equal(scoreDomainFromValidScores([2, 2, 2, 2, 2]).score_display, 10.0); // sum 10
    assert.equal(scoreDomainFromValidScores([3, 2, 2, 2, 2]).score_display, 11.0); // sum 11
  });

  test("four valid summing 8 gives 10.0", () => {
    const r = scoreDomainFromValidScores([2, 2, 2, 2]);
    assert.equal(r.sum, 8);
    assert.equal(r.valid_count, 4);
    assert.equal(r.score_stored, 10);
    assert.equal(r.score_display, 10.0);
  });

  test("four valid summing 9 gives 11.3", () => {
    const r = scoreDomainFromValidScores([3, 2, 2, 2]);
    assert.equal(r.sum, 9);
    assert.equal(r.valid_count, 4);
    assert.equal(r.score_stored, 11.25);
    assert.equal(r.score_display, 11.3);
  });

  test("three valid answers gives Insufficient", () => {
    const r = scoreDomainFromValidScores([3, 2, 1]);
    assert.equal(r.status, "insufficient");
    assert.equal(r.score_stored, null);
    assert.equal(r.score_display, null);
    assert.equal(r.label, "Insufficient responses");
  });
});

describe("checkin-scoring bands from display score", () => {
  test("up to and including 5.0 → less frequently reported", () => {
    assert.equal(bandForDisplayScore(0.0, DEFAULT_BANDS).band_key, "low");
    assert.equal(bandForDisplayScore(5.0, DEFAULT_BANDS).band_key, "low");
    assert.match(bandForDisplayScore(5.0, DEFAULT_BANDS).label, /Less frequently/i);
  });

  test("above 5.0 up to 10.0 → some recurring", () => {
    assert.equal(bandForDisplayScore(5.1, DEFAULT_BANDS).band_key, "mid");
    assert.equal(bandForDisplayScore(10.0, DEFAULT_BANDS).band_key, "mid");
  });

  test("above 10.0 up to 15.0 → more frequently reported", () => {
    assert.equal(bandForDisplayScore(10.1, DEFAULT_BANDS).band_key, "high");
    assert.equal(bandForDisplayScore(11.3, DEFAULT_BANDS).band_key, "high");
    assert.equal(bandForDisplayScore(15.0, DEFAULT_BANDS).band_key, "high");
  });

  test("insufficient has no numeric band", () => {
    assert.equal(bandForDisplayScore(null, DEFAULT_BANDS).band_key, "insufficient");
  });
});

describe("checkin-scoring reverse flag and preferences", () => {
  test("reverse_score flips 0↔3 and 1↔2", () => {
    assert.equal(applyReverse(0, true), 3);
    assert.equal(applyReverse(3, true), 0);
    assert.equal(applyReverse(1, true), 2);
    assert.equal(applyReverse(2, true), 1);
    assert.equal(applyReverse(2, false), 2);
  });

  test("NA and skipped are excluded; Never counts as 0", () => {
    const questions = [1, 2, 3, 4, 5].map((n) => ({
      question_number: n,
      domain_key: "thinking",
      is_scored: true,
      reverse_score: false
    }));
    const responses = [
      { question_number: 1, option_value: "never", is_skipped: false },
      { question_number: 2, option_value: "never", is_skipped: false },
      { question_number: 3, option_value: "never", is_skipped: false },
      { question_number: 4, option_value: "na", is_skipped: false },
      { question_number: 5, is_skipped: true }
    ];
    const r = scoreDomain(responses, questions);
    // three never = three valid 0s → insufficient
    assert.equal(r.status, "insufficient");
  });

  test("Q31–33 never change scores", () => {
    const questions = [];
    for (let n = 1; n <= 5; n += 1) {
      questions.push({
        question_number: n,
        domain_key: "thinking",
        is_scored: true,
        reverse_score: false
      });
    }
    questions.push(
      { question_number: 31, domain_key: "preferences", is_scored: false },
      { question_number: 32, domain_key: "preferences", is_scored: false },
      { question_number: 33, domain_key: "preferences", is_scored: false }
    );
    const responses = [
      { question_number: 1, option_value: "d4_7" },
      { question_number: 2, option_value: "d1_3" },
      { question_number: 3, option_value: "d8_14" },
      { question_number: 4, option_value: "d4_7" },
      { question_number: 5, option_value: "d1_3" },
      { question_number: 31, option_value: "thinking" },
      { question_number: 32, option_value: "m5" },
      { question_number: 33, option_value: "reading" }
    ];
    const out = scoreAttempt({ questions: questions, responses: responses });
    assert.equal(out.overall_score, null);
    assert.equal(out.domain_scores.thinking.score_display, 9.0);
    assert.ok(!out.domain_scores.preferences);
  });

  test("caption is not a rating of health", () => {
    const out = scoreAttempt({
      questions: [{ question_number: 1, domain_key: "thinking", is_scored: true }],
      responses: []
    });
    assert.match(out.caption, /not a rating of health/i);
  });
});
