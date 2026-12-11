"use strict";

/**
 * Founder-approved copy lives in the database.
 * Until a row is approved, PDF text uses clearly marked placeholders.
 * Grep for [[PLACEHOLDER: to find every site.
 */

const PLACEHOLDER_RE = /\[\[PLACEHOLDER:([a-z0-9_.-]+)\]\]/gi;

function placeholder(key, hint) {
  const k = String(key || "").trim();
  const h = hint != null && String(hint).trim() ? " " + String(hint).trim() : "";
  return "[[PLACEHOLDER:" + k + "]]" + h;
}

function collectPlaceholders(value, into) {
  const set = into || new Set();
  if (value == null) return set;
  if (typeof value === "string") {
    let m;
    PLACEHOLDER_RE.lastIndex = 0;
    while ((m = PLACEHOLDER_RE.exec(value))) {
      set.add(m[1]);
    }
    return set;
  }
  if (Array.isArray(value)) {
    value.forEach(function (v) {
      collectPlaceholders(v, set);
    });
    return set;
  }
  if (typeof value === "object") {
    Object.keys(value).forEach(function (k) {
      collectPlaceholders(value[k], set);
    });
    return set;
  }
  return set;
}

/** Canonical keys the generator may emit when DB text is missing. */
const KNOWN_KEYS = [
  "report.intro",
  "report.method",
  "report.limits",
  "report.disclaimer",
  "report.next_steps",
  "report.pattern_connection",
  "report.priorities_intro",
  "report.strengths_intro",
  "report.resources_intro",
  "report.cover_subtitle",
  "domain.thinking.explanation",
  "domain.emotional.explanation",
  "domain.rest.explanation",
  "domain.relationships.explanation",
  "domain.intention.explanation",
  "domain.decisions.explanation",
  "exercise.thinking",
  "exercise.emotional",
  "exercise.rest",
  "exercise.relationships",
  "exercise.intention",
  "exercise.decisions",
  "plan.intro",
  "plan.day1",
  "plan.day2",
  "plan.day3",
  "plan.day4",
  "plan.day5",
  "plan.day6",
  "plan.day7"
];

module.exports = {
  placeholder,
  collectPlaceholders,
  KNOWN_KEYS,
  PLACEHOLDER_RE
};
