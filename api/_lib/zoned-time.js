"use strict";

/**
 * IANA time zone helpers for the member slot finder. The database remains the
 * judge of whether a start is bookable; these helpers produce the same local
 * wall times the availability rules use.
 */

const ZONE = /^(UTC|[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+)$/;

function isIanaZone(zone) {
  const text = String(zone || "");
  if (!ZONE.test(text)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: text }).format(new Date());
    return true;
  } catch (_err) {
    return false;
  }
}

function partsInZone(ms, zone) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    weekday: "short"
  });
  const out = {};
  fmt.formatToParts(new Date(ms)).forEach(function (part) {
    if (part.type !== "literal") out[part.type] = part.value;
  });
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour),
    minute: Number(out.minute),
    second: Number(out.second),
    weekday: out.weekday
  };
}

function ymd(parts) {
  return (
    String(parts.year).padStart(4, "0") +
    "-" +
    String(parts.month).padStart(2, "0") +
    "-" +
    String(parts.day).padStart(2, "0")
  );
}

function hms(parts) {
  return (
    String(parts.hour).padStart(2, "0") +
    ":" +
    String(parts.minute).padStart(2, "0") +
    ":" +
    String(parts.second).padStart(2, "0")
  );
}

/** Offset of `zone` at instant `ms`: local wall time minus UTC, in ms. */
function offsetMs(ms, zone) {
  const p = partsInZone(ms, zone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - ms;
}

/**
 * UTC milliseconds for a local date and time in `zone`. Returns null when that
 * local time does not exist (a daylight-saving gap) or is ambiguous.
 */
function localToUtcMs(dateYmd, timeHms, zone) {
  if (!isIanaZone(zone)) return null;
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateYmd || ""));
  const tm = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(timeHms || ""));
  if (!dm || !tm) return null;
  const wanted = Date.UTC(+dm[1], +dm[2] - 1, +dm[3], +tm[1], +tm[2], +(tm[3] || 0));
  let utc = wanted - offsetMs(wanted, zone);
  utc = wanted - offsetMs(utc, zone);
  const back = partsInZone(utc, zone);
  if (ymd(back) !== dateYmd || hms(back) !== (tm[3] ? timeHms : timeHms + ":00")) return null;
  const again = wanted - offsetMs(utc - 3600000, zone);
  if (again !== utc) {
    const other = partsInZone(again, zone);
    if (ymd(other) === dateYmd && hms(other) === hms(back)) return null;
  }
  return utc;
}

function formatInZone(iso, zone) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || !isIanaZone(zone)) return null;
  const p = partsInZone(ms, zone);
  return {
    date: ymd(p),
    time: hms(p).slice(0, 5),
    zone: zone
  };
}

/** ISO weekday 1 (Monday) to 7 (Sunday) for a YYYY-MM-DD date, independent of zone. */
function isoWeekday(dateYmd) {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateYmd || ""));
  if (!dm) return null;
  const day = new Date(Date.UTC(+dm[1], +dm[2] - 1, +dm[3])).getUTCDay();
  return day === 0 ? 7 : day;
}

function addDays(dateYmd, days) {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateYmd || ""));
  if (!dm) return null;
  const d = new Date(Date.UTC(+dm[1], +dm[2] - 1, +dm[3] + days));
  return d.toISOString().slice(0, 10);
}

function timeToSeconds(value) {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(value || ""));
  if (!m) return null;
  return +m[1] * 3600 + +m[2] * 60 + +(m[3] || 0);
}

function secondsToTime(total) {
  const hh = Math.floor(total / 3600);
  const mm = Math.floor((total % 3600) / 60);
  const ss = total % 60;
  return (
    String(hh).padStart(2, "0") +
    ":" +
    String(mm).padStart(2, "0") +
    ":" +
    String(ss).padStart(2, "0")
  );
}

module.exports = {
  isIanaZone,
  partsInZone,
  localToUtcMs,
  formatInZone,
  isoWeekday,
  addDays,
  timeToSeconds,
  secondsToTime,
  ymdFromParts: ymd
};
