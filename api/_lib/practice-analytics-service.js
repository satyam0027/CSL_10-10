"use strict";

/**
 * Monthly practice analytics for staff. Reads only the two SQL aggregate
 * functions. Never loads raw event rows.
 */

const MONTHLY_COLUMNS = [
  "practice_id",
  "practice_slug",
  "practice_title",
  "duration_seconds",
  "open_count",
  "play_count",
  "pause_count",
  "complete_count",
  "unique_listener_count",
  "streaming_file_bytes",
  "estimated_transfer_bytes",
  "estimated_listening_minutes"
];

const TOTALS_COLUMNS = [
  "open_count",
  "play_count",
  "pause_count",
  "complete_count",
  "unique_listener_count",
  "estimated_transfer_bytes",
  "transfer_size_unknown_practices",
  "estimated_listening_minutes"
];

const MONTH_RE = /^(\d{4})-(\d{2})$/;

function deny(status, error, message) {
  return {
    ok: false,
    status: status,
    body: { ok: false, error: error, message: message || undefined }
  };
}

function currentUtcMonth(now) {
  const date = now instanceof Date ? now : new Date();
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return year + "-" + month;
}

function parseAnalyticsMonth(raw, now) {
  if (raw == null || String(raw).trim() === "") {
    return { month: currentUtcMonth(now) };
  }
  const value = String(raw).trim();
  const match = MONTH_RE.exec(value);
  if (!match) return { error: deny(422, "invalid_month", "Month must be YYYY-MM.") };
  const monthNum = Number(match[2]);
  if (monthNum < 1 || monthNum > 12) {
    return { error: deny(422, "invalid_month", "Month must be YYYY-MM.") };
  }
  return { month: match[1] + "-" + match[2] };
}

function monthFirstDay(month) {
  return month + "-01";
}

function pickColumns(row, columns) {
  const src = row && typeof row === "object" ? row : {};
  const out = {};
  for (let i = 0; i < columns.length; i += 1) {
    const key = columns[i];
    out[key] = Object.prototype.hasOwnProperty.call(src, key) ? src[key] : null;
  }
  return out;
}

function csvCell(value) {
  let text = value == null ? "" : String(value);
  const first = text.charAt(0);
  if (first === "=" || first === "+" || first === "-" || first === "@" || first === "\t" || first === "\r") {
    text = "'" + text;
  }
  if (/[",\n\r]/.test(text)) {
    return '"' + text.replace(/"/g, '""') + '"';
  }
  return text;
}

function csvRow(values) {
  return values.map(csvCell).join(",");
}

function sizeOrUnknown(bytes) {
  if (bytes == null || bytes === "") return "size unknown";
  return bytes;
}

function transferOrUnknown(bytes, transfer) {
  if (bytes == null || bytes === "") return "size unknown";
  return transfer == null ? "size unknown" : transfer;
}

function buildAnalyticsCsv(month, practices, totals) {
  const header = [
    "practice_slug",
    "practice_title",
    "duration_seconds",
    "open_count",
    "play_count",
    "pause_count",
    "complete_count",
    "unique_listener_count",
    "streaming_file_bytes",
    "estimated_transfer_bytes",
    "estimated_listening_minutes"
  ];
  const lines = [csvRow(header)];
  (practices || []).forEach(function (row) {
    lines.push(
      csvRow([
        row.practice_slug,
        row.practice_title,
        row.duration_seconds,
        row.open_count,
        row.play_count,
        row.pause_count,
        row.complete_count,
        row.unique_listener_count,
        sizeOrUnknown(row.streaming_file_bytes),
        transferOrUnknown(row.streaming_file_bytes, row.estimated_transfer_bytes),
        row.estimated_listening_minutes
      ])
    );
  });
  const total = totals || {};
  lines.push(
    csvRow([
      "TOTAL",
      "TOTAL",
      "",
      total.open_count,
      total.play_count,
      total.pause_count,
      total.complete_count,
      total.unique_listener_count,
      total.transfer_size_unknown_practices
        ? String(total.transfer_size_unknown_practices) + " size unknown"
        : "",
      total.estimated_transfer_bytes,
      total.estimated_listening_minutes
    ])
  );
  return lines.join("\r\n") + "\r\n";
}

function decoratePracticeRow(row) {
  const picked = pickColumns(row, MONTHLY_COLUMNS);
  picked.size_unknown = picked.streaming_file_bytes == null;
  if (picked.size_unknown) {
    picked.size_label = "size unknown";
  }
  return picked;
}

function createPracticeAnalyticsService(store) {
  async function monthlyReport(rawMonth, now) {
    const parsed = parseAnalyticsMonth(rawMonth, now);
    if (parsed.error) return parsed.error;
    if (!store || !store.practiceAnalyticsMonthly || !store.practiceAnalyticsMonthlyTotals) {
      return deny(502, "store_unavailable", "The monthly report is not available.");
    }
    const pMonth = monthFirstDay(parsed.month);
    const rows = await store.practiceAnalyticsMonthly(pMonth);
    const totalsRows = await store.practiceAnalyticsMonthlyTotals(pMonth);
    const practices = (rows || []).map(decoratePracticeRow);
    const totals = pickColumns(
      Array.isArray(totalsRows) ? totalsRows[0] || {} : totalsRows || {},
      TOTALS_COLUMNS
    );
    return {
      ok: true,
      status: 200,
      month: parsed.month,
      body: {
        ok: true,
        month: parsed.month,
        practices: practices,
        totals: totals
      }
    };
  }

  return {
    monthlyReport: monthlyReport
  };
}

module.exports = {
  MONTHLY_COLUMNS,
  TOTALS_COLUMNS,
  currentUtcMonth,
  parseAnalyticsMonth,
  monthFirstDay,
  pickColumns,
  csvCell,
  buildAnalyticsCsv,
  createPracticeAnalyticsService
};
