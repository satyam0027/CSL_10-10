"use strict";

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  resolveRetakeIntervalDays,
  evaluateRetake,
  formatNextAvailableDate,
  DEFAULT_RETAKE_DAYS,
  MS_PER_DAY
} = require("../../api/_lib/checkin-retake.js");

test("resolveRetakeIntervalDays defaults to 30", () => {
  assert.equal(resolveRetakeIntervalDays(null, false), DEFAULT_RETAKE_DAYS);
  assert.equal(resolveRetakeIntervalDays(undefined, true), DEFAULT_RETAKE_DAYS);
  assert.equal(resolveRetakeIntervalDays(-1, true), DEFAULT_RETAKE_DAYS);
});

test("resolveRetakeIntervalDays allows 0 only in test env", () => {
  assert.equal(resolveRetakeIntervalDays(0, true), 0);
  assert.equal(resolveRetakeIntervalDays(0, false), DEFAULT_RETAKE_DAYS);
  assert.equal(resolveRetakeIntervalDays(14, false), 14);
});

test("evaluateRetake allows immediately when interval is 0", () => {
  const result = evaluateRetake("2026-12-01T00:00:00.000Z", 0, Date.parse("2026-12-01T01:00:00.000Z"));
  assert.equal(result.allowed, true);
  assert.equal(result.next_available_at, null);
  assert.equal(result.retake_interval_days, 0);
});

test("evaluateRetake blocks until interval elapses", () => {
  const completed = "2026-12-01T00:00:00.000Z";
  const now = Date.parse(completed) + 10 * MS_PER_DAY;
  const blocked = evaluateRetake(completed, 30, now);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.next_available_at);
  assert.equal(
    Date.parse(blocked.next_available_at),
    Date.parse(completed) + 30 * MS_PER_DAY
  );

  const later = Date.parse(completed) + 30 * MS_PER_DAY;
  const open = evaluateRetake(completed, 30, later);
  assert.equal(open.allowed, true);
  assert.equal(open.next_available_at, null);
});

test("formatNextAvailableDate returns a readable label", () => {
  const label = formatNextAvailableDate("2026-12-31T12:00:00.000Z");
  assert.ok(label);
  assert.match(label, /2026/);
});
