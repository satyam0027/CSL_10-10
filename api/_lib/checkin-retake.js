"use strict";

/**
 * Retake interval helpers for Life Reset Check-in.
 * Interval lives in report_pricing.retake_interval_days (default 30).
 * Value 0 (immediate) is only honoured when APP_ENV=test.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DEFAULT_RETAKE_DAYS = 30;

function resolveRetakeIntervalDays(rawDays, isTestEnv) {
  let days = Number(rawDays);
  if (!Number.isFinite(days) || days < 0) days = DEFAULT_RETAKE_DAYS;
  days = Math.floor(days);
  if (days === 0 && !isTestEnv) {
    return DEFAULT_RETAKE_DAYS;
  }
  return days;
}

/**
 * @returns {{ allowed: boolean, next_available_at: string|null, retake_interval_days: number }}
 */
function evaluateRetake(completedAt, intervalDays, nowMs) {
  const days = Number(intervalDays);
  const safeDays = Number.isFinite(days) && days >= 0 ? Math.floor(days) : DEFAULT_RETAKE_DAYS;
  if (safeDays <= 0) {
    return {
      allowed: true,
      next_available_at: null,
      retake_interval_days: 0
    };
  }
  if (!completedAt) {
    return {
      allowed: true,
      next_available_at: null,
      retake_interval_days: safeDays
    };
  }
  const completedMs = Date.parse(completedAt);
  if (!Number.isFinite(completedMs)) {
    return {
      allowed: true,
      next_available_at: null,
      retake_interval_days: safeDays
    };
  }
  const now = nowMs == null ? Date.now() : nowMs;
  const nextMs = completedMs + safeDays * MS_PER_DAY;
  if (now >= nextMs) {
    return {
      allowed: true,
      next_available_at: null,
      retake_interval_days: safeDays
    };
  }
  return {
    allowed: false,
    next_available_at: new Date(nextMs).toISOString(),
    retake_interval_days: safeDays
  };
}

function formatNextAvailableDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-IN", {
    year: "numeric",
    month: "long",
    day: "numeric"
  });
}

module.exports = {
  DEFAULT_RETAKE_DAYS,
  MS_PER_DAY,
  resolveRetakeIntervalDays,
  evaluateRetake,
  formatNextAvailableDate
};
