"use strict";

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  scoreDomainFromValidScores,
  formatScoreDisplayOneDecimal,
  bandForDisplayScore,
  DEFAULT_BANDS
} = require("../../api/_lib/checkin-scoring.js");
const { buildPublicDomains } = require("../../api/_lib/checkin-result.js");

test("sum 6 over 4 valid answers renders display label 7.5", () => {
  // (6 / 4) × 5 = 7.5 — store 2dp, display 1dp, label always one decimal
  const r = scoreDomainFromValidScores([2, 2, 1, 1]);
  assert.equal(r.status, "scored");
  assert.equal(r.sum, 6);
  assert.equal(r.valid_count, 4);
  assert.equal(r.score_stored, 7.5);
  assert.equal(r.score_display, 7.5);
  assert.equal(formatScoreDisplayOneDecimal(r.score_display), "7.5");
  assert.equal(bandForDisplayScore(r.score_display, DEFAULT_BANDS).band_key, "mid");
});

test("all Never over 4+ answers renders display label 0.0", () => {
  const r = scoreDomainFromValidScores([0, 0, 0, 0]);
  assert.equal(r.status, "scored");
  assert.equal(r.score_stored, 0);
  assert.equal(r.score_display, 0);
  assert.equal(formatScoreDisplayOneDecimal(r.score_display), "0.0");
  assert.equal(formatScoreDisplayOneDecimal(0.0), "0.0");
  assert.equal(formatScoreDisplayOneDecimal(5), "5.0");
});

test("public domain payload keeps one-decimal score_label and no duplicate insufficient band", () => {
  const domains = buildPublicDomains(
    {
      thinking: {
        status: "scored",
        score_display: 7.5,
        score_stored: 7.5,
        band_key: "mid",
        band_label: "Some recurring",
        valid_count: 4
      },
      emotional: {
        status: "scored",
        score_display: 0,
        score_stored: 0,
        band_key: "low",
        band_label: "Less frequently reported",
        valid_count: 5
      },
      rest: {
        status: "insufficient",
        score_display: null,
        band_key: "insufficient",
        band_label: "Insufficient responses",
        valid_count: 2
      },
      relationships: {
        status: "insufficient",
        score_display: null,
        valid_count: 0
      },
      intention: {
        status: "scored",
        score_display: 5,
        score_stored: 5,
        band_key: "low",
        band_label: "Less frequently reported",
        valid_count: 5
      },
      decisions: {
        status: "scored",
        score_display: 11.3,
        score_stored: 11.25,
        band_key: "high",
        band_label: "More frequently reported",
        valid_count: 4
      }
    },
    {},
    []
  );

  const thinking = domains.find((d) => d.domain_key === "thinking");
  assert.equal(thinking.score_label, "7.5");
  const emotional = domains.find((d) => d.domain_key === "emotional");
  assert.equal(emotional.score_label, "0.0");
  const intention = domains.find((d) => d.domain_key === "intention");
  assert.equal(intention.score_label, "5.0");
  const rest = domains.find((d) => d.domain_key === "rest");
  assert.equal(rest.status, "insufficient");
  assert.equal(rest.band_label, null);
  assert.ok(rest.meaning);
});
