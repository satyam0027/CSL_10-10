"use strict";

/**
 * Builds the member slot list with the same grid the database enforces:
 * start = rule start + a whole number of (duration + buffer) steps, zero seconds,
 * and the session ends by the rule end on the same local day.
 */

const zoned = require("./zoned-time");

function overlaps(startMs, endMs, busy) {
  return (busy || []).some(function (row) {
    const from = Date.parse(row.busy_from || row.from);
    const to = Date.parse(row.busy_to || row.to);
    return Number.isFinite(from) && Number.isFinite(to) && startMs < to && from < endMs;
  });
}

function ruleApplies(rule, dateYmd, slotKind) {
  if (!rule || rule.is_active === false) return false;
  if (rule.slot_kind !== slotKind && rule.slot_kind !== "any") return false;
  if (Number(rule.weekday) !== zoned.isoWeekday(dateYmd)) return false;
  if (rule.valid_from && dateYmd < String(rule.valid_from).slice(0, 10)) return false;
  if (rule.valid_until && dateYmd > String(rule.valid_until).slice(0, 10)) return false;
  return zoned.isIanaZone(rule.timezone);
}

/**
 * @returns {{ starts_at, ends_at, occupied_until }[]} UTC ISO strings, sorted.
 */
function findSlots(input) {
  const src = input || {};
  const duration = Number(src.durationMinutes);
  const buffer = Number(src.bufferMinutes);
  const step = duration + buffer;
  if (!(duration > 0) || !(buffer >= 0) || !(step > 0)) return [];

  const from = String(src.fromDate || "");
  const to = String(src.toDate || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) return [];

  const nowMs = src.nowMs == null ? Date.now() : src.nowMs;
  const cutoffMs = nowMs + Number(src.cutoffMinutes || 0) * 60000;
  const windowMs = nowMs + Number(src.windowDays || 0) * 86400000;
  const slotKind = src.slotKind === "paid" ? "paid" : "free";
  const fullDays = src.fullLocalDays || new Set();
  const expertZone = src.expertTimezone;
  const seen = new Set();
  const out = [];

  for (let day = from; day && day <= to; day = zoned.addDays(day, 1)) {
    (src.rules || []).forEach(function (rule) {
      if (!ruleApplies(rule, day, slotKind)) return;
      const startSec = zoned.timeToSeconds(rule.start_local);
      const endSec = zoned.timeToSeconds(rule.end_local);
      if (startSec == null || endSec == null || startSec >= endSec) return;
      for (let t = startSec; t + duration * 60 <= endSec; t += step * 60) {
        const localStart = zoned.secondsToTime(t);
        const startMs = zoned.localToUtcMs(day, localStart, rule.timezone);
        if (startMs == null) continue;
        if (startMs < cutoffMs || startMs > windowMs) continue;
        const endMs = startMs + duration * 60000;
        const occupiedUntil = endMs + buffer * 60000;
        if (overlaps(startMs, occupiedUntil, src.busy)) continue;
        if (slotKind === "free" && expertZone) {
          const localDay = zoned.formatInZone(new Date(startMs).toISOString(), expertZone);
          if (localDay && fullDays.has(localDay.date)) continue;
        }
        const key = new Date(startMs).toISOString();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          starts_at: key,
          ends_at: new Date(endMs).toISOString(),
          occupied_until: new Date(occupiedUntil).toISOString()
        });
      }
    });
  }

  out.sort(function (a, b) {
    return a.starts_at < b.starts_at ? -1 : a.starts_at > b.starts_at ? 1 : 0;
  });
  return out;
}

module.exports = { findSlots, overlaps, ruleApplies };
