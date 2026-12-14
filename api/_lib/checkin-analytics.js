"use strict";

/**
 * Anonymous check-in analytics (Step 9).
 *
 * Kept apart from the answer tables on purpose. A row can only hold:
 *   event name (fixed list), question number (1-33), an anonymous id, a timestamp.
 * There is no column for an answer, a score, free text, a user id or an attempt id,
 * so none of those can be stored here (see the proposed migration's CHECKs too).
 *
 * The anonymous id is an HMAC of the attempt id. It lets us count distinct
 * attempts without storing the attempt id itself. Nothing here is ever sent to
 * Google Analytics, Meta or session recording.
 */

const crypto = require("crypto");

const ASSESSMENT_PRODUCT_SKU = "life-reset-detailed-report";

const EVENT_NAMES = [
  "checkin_started",
  "question_answered",
  "question_skipped",
  "checkin_completed"
];

const PAGE_SIZE = 1000;
const MAX_ROWS = 50000;
const MAX_DAYS = 365;

function anonKey(env) {
  const secret = env && env.sessionSecret ? String(env.sessionSecret) : "";
  if (!secret) return null;
  return crypto.createHmac("sha256", secret).update("checkin-analytics-v1").digest();
}

/** Anonymous id for an attempt, or null when no server secret is configured. */
function anonId(env, attemptId) {
  const key = anonKey(env);
  if (!key || !attemptId) return null;
  return crypto.createHmac("sha256", key).update(String(attemptId)).digest("hex").slice(0, 32);
}

/** Validated row (only the four allowed fields) or null. */
function buildEventRow(env, input) {
  const name = String((input && input.eventName) || "");
  if (EVENT_NAMES.indexOf(name) === -1) return null;
  const id = anonId(env, input && input.attemptId);
  if (!id) return null;
  let question = null;
  if (input.questionNumber != null) {
    const n = Number(input.questionNumber);
    if (!Number.isInteger(n) || n < 1 || n > 33) return null;
    question = n;
  }
  return { event_name: name, question_number: question, anon_id: id };
}

/** Best-effort write. Never throws, never blocks a member's answer. */
async function recordEvent(db, env, input) {
  const row = buildEventRow(env, input);
  if (!row) return false;
  try {
    const result = await db.from("checkin_analytics_events").insert(row);
    return !(result && result.error);
  } catch (_err) {
    return false;
  }
}

function clampDays(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return 30;
  return Math.min(MAX_DAYS, n);
}

async function loadEvents(db, fromIso) {
  const rows = [];
  let truncated = false;
  for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
    const { data, error } = await db
      .from("checkin_analytics_events")
      .select("event_name, question_number, anon_id")
      .gte("created_at", fromIso)
      .order("created_at", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = data || [];
    page.forEach(function (r) {
      rows.push(r);
    });
    if (page.length < PAGE_SIZE) return { rows: rows, truncated: false };
  }
  truncated = true;
  return { rows: rows, truncated: truncated };
}

/** Pure: counts, completion rate and drop-off by question from event rows. */
function summariseEvents(rows) {
  const started = new Set();
  const completed = new Set();
  const answered = {};
  const skipped = {};
  rows.forEach(function (r) {
    if (r.event_name === "checkin_started") started.add(r.anon_id);
    else if (r.event_name === "checkin_completed") completed.add(r.anon_id);
    else if (r.event_name === "question_answered" || r.event_name === "question_skipped") {
      const q = Number(r.question_number);
      if (!Number.isInteger(q)) return;
      (answered[q] = answered[q] || new Set()).add(r.anon_id);
      if (r.event_name === "question_skipped") (skipped[q] = skipped[q] || new Set()).add(r.anon_id);
    }
  });

  let completedOfStarted = 0;
  completed.forEach(function (id) {
    if (started.has(id)) completedOfStarted += 1;
  });

  const questions = [];
  let previous = started.size;
  for (let q = 1; q <= 33; q += 1) {
    const reached = answered[q] ? answered[q].size : 0;
    questions.push({
      question_number: q,
      reached: reached,
      skipped: skipped[q] ? skipped[q].size : 0,
      dropped_before: Math.max(0, previous - reached)
    });
    previous = reached;
  }

  return {
    started: started.size,
    completed: completed.size,
    completion_rate: started.size ? Math.round((completedOfStarted / started.size) * 1000) / 1000 : null,
    questions: questions
  };
}

/** Paid / refunded report orders in the window. Totals only, no buyer fields. */
async function salesSummary(db, fromIso) {
  const { data: product, error: pErr } = await db
    .from("products")
    .select("id")
    .eq("sku", ASSESSMENT_PRODUCT_SKU)
    .maybeSingle();
  if (pErr) throw pErr;
  const empty = { paid_orders: 0, refunded_orders: 0, by_currency: [] };
  if (!product || !product.id) return empty;

  const { data, error } = await db
    .from("orders_payments")
    .select("status, amount_minor, currency")
    .eq("product_id", product.id)
    .in("status", ["paid", "refunded"])
    .gte("created_at", fromIso)
    .limit(10000);
  if (error) throw error;

  const byCurrency = {};
  let paid = 0;
  let refunded = 0;
  (data || []).forEach(function (o) {
    const cur = String(o.currency || "INR");
    const slot = (byCurrency[cur] = byCurrency[cur] || {
      currency: cur,
      paid_total_minor: 0,
      refunded_total_minor: 0
    });
    if (o.status === "paid") {
      paid += 1;
      slot.paid_total_minor += Number(o.amount_minor) || 0;
    } else {
      refunded += 1;
      slot.refunded_total_minor += Number(o.amount_minor) || 0;
    }
  });
  return {
    paid_orders: paid,
    refunded_orders: refunded,
    by_currency: Object.keys(byCurrency).map(function (k) {
      return byCurrency[k];
    })
  };
}

/** Admin summary. Aggregates only; nothing about any one person. */
async function adminSummary(db, options) {
  const days = clampDays(options && options.days);
  const now = options && options.nowMs != null ? options.nowMs : Date.now();
  const fromIso = new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
  const loaded = await loadEvents(db, fromIso);
  const events = summariseEvents(loaded.rows);
  const sales = await salesSummary(db, fromIso);
  return {
    ok: true,
    window_days: days,
    from: fromIso,
    truncated: loaded.truncated,
    started: events.started,
    completed: events.completed,
    completion_rate: events.completion_rate,
    drop_off_by_question: events.questions,
    report_sales: sales,
    note: "Counts only. Individual answers and scores are not available in this view."
  };
}

module.exports = {
  EVENT_NAMES,
  ASSESSMENT_PRODUCT_SKU,
  anonId,
  buildEventRow,
  recordEvent,
  summariseEvents,
  adminSummary,
  clampDays
};
