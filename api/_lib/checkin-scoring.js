"use strict";

/**
 * Life Reset Check-in scoring (server only).
 * Never=0, 1–3=1, 4–7=2, 8–14=3; NA / skipped excluded.
 * Domain = (sum / count) × 5, max 15, ≥4 valid else Insufficient.
 * Store 2 decimals; display / band from 1 decimal. No overall score.
 * Q31–33 never scored. reverse_score flips 0↔3, 1↔2 on the 0–3 scale.
 */

const DEFAULT_OPTION_SCORES = {
  never: 0,
  d1_3: 1,
  d4_7: 2,
  d8_14: 3
};

const DEFAULT_BANDS = [
  {
    band_key: "low",
    label: "Less frequently reported",
    max_inclusive: 5.0
  },
  {
    band_key: "mid",
    label: "Some recurring",
    min_exclusive: 5.0,
    max_inclusive: 10.0
  },
  {
    band_key: "high",
    label: "More frequently reported",
    min_exclusive: 10.0,
    max_inclusive: 15.0
  }
];

const DEFAULT_CAPTION =
  "A higher number means these experiences were reported on more days in the last 14 days. It is not a rating of health.";

const MIN_VALID = 4;
const DOMAIN_MULTIPLIER = 5;
const MAX_ITEM_SCORE = 3;

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function round1(n) {
  return Math.round(Number(n) * 10) / 10;
}

/**
 * UI label only: always one decimal place ("7.5", "5.0", "0.0").
 * Does not change stored maths — formats the 1-decimal display value.
 */
function formatScoreDisplayOneDecimal(scoreDisplay) {
  if (scoreDisplay == null || !Number.isFinite(Number(scoreDisplay))) return null;
  return Number(scoreDisplay).toFixed(1);
}

function applyReverse(score, reverse) {
  if (!reverse) return score;
  if (score == null || !Number.isFinite(Number(score))) return score;
  return MAX_ITEM_SCORE - Number(score);
}

/**
 * @param {number[]} validScores - already mapped 0–3 scores (after reverse)
 * @returns {{ status: 'scored', score_stored: number, score_display: number } | { status: 'insufficient', score_stored: null, score_display: null }}
 */
function scoreDomainFromValidScores(validScores) {
  const valid = (validScores || []).filter(function (s) {
    return s != null && Number.isFinite(Number(s));
  }).map(Number);

  if (valid.length < MIN_VALID) {
    return {
      status: "insufficient",
      label: "Insufficient responses",
      score_stored: null,
      score_display: null,
      valid_count: valid.length,
      sum: null
    };
  }

  const sum = valid.reduce(function (a, b) {
    return a + b;
  }, 0);
  const raw = (sum / valid.length) * DOMAIN_MULTIPLIER;
  const capped = Math.min(15, raw);
  const score_stored = round2(capped);
  const score_display = round1(score_stored);

  return {
    status: "scored",
    score_stored: score_stored,
    score_display: score_display,
    valid_count: valid.length,
    sum: sum
  };
}

/**
 * Choose band from 1-decimal display score using band definition data.
 */
function bandForDisplayScore(scoreDisplay, bands) {
  if (scoreDisplay == null || !Number.isFinite(Number(scoreDisplay))) {
    return {
      band_key: "insufficient",
      label: "Insufficient responses"
    };
  }
  const s = Number(scoreDisplay);
  const list = Array.isArray(bands) && bands.length ? bands : DEFAULT_BANDS;

  for (let i = 0; i < list.length; i += 1) {
    const b = list[i];
    if (b.is_insufficient) continue;
    const minEx = b.min_exclusive != null ? Number(b.min_exclusive) : null;
    const minIn = b.min_inclusive != null ? Number(b.min_inclusive) : null;
    const maxIn = b.max_inclusive != null ? Number(b.max_inclusive) : null;
    const maxEx = b.max_exclusive != null ? Number(b.max_exclusive) : null;

    if (minEx != null && !(s > minEx)) continue;
    if (minIn != null && !(s >= minIn)) continue;
    if (maxIn != null && !(s <= maxIn)) continue;
    if (maxEx != null && !(s < maxEx)) continue;

    return {
      band_key: b.band_key,
      label: b.label || b.band_key
    };
  }

  return {
    band_key: "unknown",
    label: null
  };
}

/**
 * Map option value → base score (null if excluded).
 */
function baseScoreForOption(optionValue, optionScoreMap) {
  if (optionValue == null || optionValue === "") return null;
  const map = optionScoreMap || DEFAULT_OPTION_SCORES;
  if (optionValue === "na") return null;
  if (!Object.prototype.hasOwnProperty.call(map, optionValue)) return null;
  const score = map[optionValue];
  if (score == null) return null;
  return Number(score);
}

/**
 * Score one domain from response rows + question defs.
 * @param {Array<{ question_number, option_value?, is_skipped? }>} responses
 * @param {Array<{ question_number, reverse_score?, is_scored? }>} questions - scored frequency questions in this domain
 * @param {Record<string, number|null>} optionScoreMap
 */
function scoreDomain(responses, questions, optionScoreMap) {
  const byNumber = {};
  (responses || []).forEach(function (r) {
    byNumber[r.question_number] = r;
  });

  const validScores = [];
  (questions || []).forEach(function (q) {
    if (q.is_scored === false) return;
    const r = byNumber[q.question_number];
    if (!r || r.is_skipped) return;
    let base = baseScoreForOption(r.option_value, optionScoreMap);
    if (base == null) return;
    base = applyReverse(base, !!q.reverse_score);
    validScores.push(base);
  });

  return scoreDomainFromValidScores(validScores);
}

/**
 * Score all scored domains for an attempt.
 * @param {object} opts
 * @param {Array} opts.questions - all questions (1–33); preferences ignored
 * @param {Array} opts.responses
 * @param {Record<string, number|null>} [opts.optionScoreMap]
 * @param {Array} [opts.bands]
 * @param {string} [opts.caption]
 */
function scoreAttempt(opts) {
  const questions = opts.questions || [];
  const responses = opts.responses || [];
  const optionScoreMap = opts.optionScoreMap || DEFAULT_OPTION_SCORES;
  const bands = opts.bands || DEFAULT_BANDS;
  const caption = opts.caption || DEFAULT_CAPTION;

  const scoredQuestions = questions.filter(function (q) {
    return q.is_scored !== false && Number(q.question_number) >= 1 && Number(q.question_number) <= 30;
  });

  const byDomain = {};
  scoredQuestions.forEach(function (q) {
    const key = q.domain_key || "unknown";
    if (!byDomain[key]) byDomain[key] = [];
    byDomain[key].push(q);
  });

  const domain_scores = {};
  Object.keys(byDomain)
    .sort()
    .forEach(function (domainKey) {
      const result = scoreDomain(responses, byDomain[domainKey], optionScoreMap);
      if (result.status === "insufficient") {
        domain_scores[domainKey] = {
          status: "insufficient",
          label: "Insufficient responses",
          score_stored: null,
          score_display: null,
          band_key: "insufficient",
          band_label: "Insufficient responses",
          valid_count: result.valid_count
        };
        return;
      }
      const band = bandForDisplayScore(result.score_display, bands);
      domain_scores[domainKey] = {
        status: "scored",
        score_stored: result.score_stored,
        score_display: result.score_display,
        band_key: band.band_key,
        band_label: band.label,
        valid_count: result.valid_count
      };
    });

  return {
    domain_scores: domain_scores,
    overall_score: null,
    caption: caption,
    store_decimals: 2,
    display_decimals: 1
  };
}

module.exports = {
  DEFAULT_OPTION_SCORES,
  DEFAULT_BANDS,
  DEFAULT_CAPTION,
  MIN_VALID,
  round2,
  round1,
  formatScoreDisplayOneDecimal,
  applyReverse,
  baseScoreForOption,
  scoreDomainFromValidScores,
  bandForDisplayScore,
  scoreDomain,
  scoreAttempt
};
