"use strict";

/**
 * Anonymous learning analytics (Part 7 Step 10), built like Part 6 practice
 * analytics. A row holds only: event name, module id, anonymous id, UTC date.
 * The anonymous id is an HMAC of the member id keyed from SESSION_SECRET; with
 * no usable secret nothing is recorded (never the raw member id). Nothing here
 * goes to Google Tag Manager, the dataLayer or any ad platform.
 *
 * The monthly report reads only the two SQL aggregate functions and returns
 * counts. No per-person rows, no anonymous ids.
 */

const crypto = require("crypto");
const { csvCell } = require("./practice-analytics-service");
const { KNOWLEDGE_TYPES } = require("./admin-modules-service");

const EVENT_NAMES = [
  "module_start",
  "module_complete",
  "module_saved",
  "learning_resume",
  "related_practice_open"
];

const ANON_LABEL = "learning-analytics-v1";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH_RE = /^(\d{4})-(\d{2})$/;
const REPORT_MONTHS = 12;
const TOP_LIMIT = 10;

const SMALL_COUNTS_NOTE = "Small counts come from very few members. Treat them as indicative.";
const ESTIMATE_NOTE =
  "Estimated learning minutes = completions x each module's estimated minutes. We do not measure watch or reading time.";

const MONTHLY_COLUMNS = [
  "learning_item_id",
  "module_code",
  "module_slug",
  "module_title",
  "language",
  "knowledge_domain_slug",
  "knowledge_types",
  "estimated_minutes",
  "start_count",
  "complete_count",
  "saved_count",
  "resume_count",
  "practice_open_count",
  "learner_count",
  "estimated_learning_minutes"
];

const TOTALS_COLUMNS = [
  "published_modules",
  "active_learners",
  "returning_learners",
  "repeat_learners",
  "start_count",
  "complete_count",
  "saved_count",
  "resume_count",
  "practice_open_count",
  "estimated_learning_minutes",
  "completed_without_minutes"
];

const COUNT_KEYS = [
  "start_count",
  "complete_count",
  "saved_count",
  "resume_count",
  "practice_open_count",
  "estimated_learning_minutes"
];

const TYPE_LABELS = {
  established_science: "Established science",
  emerging_research: "Emerging research",
  ancient_wisdom: "Ancient wisdom",
  philosophical_interpretation: "Philosophical interpretation",
  founder_perspective: "Founder perspective",
  expert_experience: "Expert experience",
  practical_exercise: "Practical exercise"
};

const LANGUAGE_LABELS = { en: "English", hi: "Hindi" };

// ---- anonymous id and recording ---------------------------------------------

/** A usable secret: set, and not the built-in "dev-" fallback from env.js. */
function analyticsSecret(env) {
  const secret = env && env.sessionSecret ? String(env.sessionSecret) : "";
  if (!secret || secret.indexOf("dev-") === 0) return "";
  return secret;
}

/** 32 hex characters, or null when there is no usable secret or no member id. */
function learningAnonId(env, userId) {
  const secret = analyticsSecret(env);
  if (!secret || !userId) return null;
  const key = crypto.createHmac("sha256", secret).update(ANON_LABEL).digest();
  return crypto.createHmac("sha256", key).update(String(userId)).digest("hex").slice(0, 32);
}

function utcDate(nowMs) {
  const d = new Date(nowMs == null ? Date.now() : nowMs);
  return d.toISOString().slice(0, 10);
}

/**
 * Best-effort recorder. Never throws and never blocks the member's action.
 * Returns true only when a row was handed to the store.
 */
function createLearningAnalytics(deps) {
  const store = deps && deps.store;
  const env = deps && deps.env;
  const now = deps && typeof deps.now === "function" ? deps.now : null;

  async function record(userId, learningItemId, eventName) {
    if (EVENT_NAMES.indexOf(eventName) === -1) return false;
    if (!store || typeof store.insertLearningAnalyticsEvent !== "function") return false;
    const itemId = String(learningItemId || "");
    if (!UUID_RE.test(itemId)) return false;
    const anonId = learningAnonId(env, userId);
    if (!anonId) return false;
    try {
      await store.insertLearningAnalyticsEvent({
        event_name: eventName,
        learning_item_id: itemId,
        anon_id: anonId,
        event_date: utcDate(now ? now() : null)
      });
      return true;
    } catch (_err) {
      return false;
    }
  }

  return { record: record };
}

// ---- monthly report ---------------------------------------------------------

function deny(status, error, message) {
  return { ok: false, status: status, body: { ok: false, error: error, message: message } };
}

function monthOf(date) {
  return date.getUTCFullYear() + "-" + String(date.getUTCMonth() + 1).padStart(2, "0");
}

/** The current UTC month first, then the 11 before it. */
function reportMonths(nowMs) {
  const base = new Date(nowMs == null ? Date.now() : nowMs);
  const out = [];
  for (let i = 0; i < REPORT_MONTHS; i += 1) {
    out.push(monthOf(new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() - i, 1))));
  }
  return out;
}

function parseReportMonth(raw, nowMs) {
  const months = reportMonths(nowMs);
  if (raw == null || String(raw).trim() === "") return { month: months[0], months: months };
  const value = String(raw).trim();
  const match = MONTH_RE.exec(value);
  if (!match || months.indexOf(value) === -1) {
    return { error: deny(422, "invalid_month", "Choose a month from the last 12 months.") };
  }
  return { month: value, months: months };
}

function pick(row, columns) {
  const src = row && typeof row === "object" ? row : {};
  const out = {};
  columns.forEach(function (key) {
    out[key] = Object.prototype.hasOwnProperty.call(src, key) ? src[key] : null;
  });
  return out;
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function emptyCounts(key, label) {
  const out = { key: key, label: label };
  COUNT_KEYS.forEach(function (k) {
    out[k] = 0;
  });
  return out;
}

function addCounts(target, row) {
  COUNT_KEYS.forEach(function (k) {
    target[k] += num(row[k]);
  });
}

function hasEvents(row) {
  return (
    num(row.start_count) + num(row.complete_count) + num(row.saved_count) + num(row.resume_count) + num(row.practice_open_count) > 0
  );
}

/** Groups per-module rows; a row can fall in several groups (types, pathways). */
function breakdown(rows, groupsOf, order) {
  const groups = new Map();
  rows.forEach(function (row) {
    groupsOf(row).forEach(function (g) {
      if (!groups.has(g.key)) groups.set(g.key, emptyCounts(g.key, g.label));
      addCounts(groups.get(g.key), row);
    });
  });
  const list = Array.from(groups.values()).filter(hasEvents);
  list.sort(function (a, b) {
    const ia = order.indexOf(a.key);
    const ib = order.indexOf(b.key);
    if (ia !== ib) return (ia === -1 ? 1e6 : ia) - (ib === -1 ? 1e6 : ib);
    return String(a.label).localeCompare(String(b.label));
  });
  return list;
}

function moduleRow(row) {
  const picked = pick(row, MONTHLY_COLUMNS);
  COUNT_KEYS.concat(["learner_count"]).forEach(function (k) {
    picked[k] = num(picked[k]);
  });
  picked.knowledge_types = Array.isArray(picked.knowledge_types) ? picked.knowledge_types.slice() : [];
  return picked;
}

function topModules(rows, key) {
  return rows
    .filter(function (r) {
      return r[key] > 0;
    })
    .slice()
    .sort(function (a, b) {
      return b[key] - a[key] || String(a.module_code || a.module_slug).localeCompare(String(b.module_code || b.module_slug));
    })
    .slice(0, TOP_LIMIT)
    .map(function (r) {
      return {
        module_code: r.module_code,
        module_title: r.module_title,
        module_slug: r.module_slug,
        language: r.language,
        start_count: r.start_count,
        complete_count: r.complete_count
      };
    });
}

function createLearningReportService(store) {
  async function monthlyReport(rawMonth, nowMs) {
    const parsed = parseReportMonth(rawMonth, nowMs);
    if (parsed.error) return parsed.error;
    if (!store || !store.learningAnalyticsMonthly || !store.learningAnalyticsMonthlyTotals) {
      return deny(502, "store_unavailable", "The learning report is not available.");
    }
    const pMonth = parsed.month + "-01";
    const rows = ((await store.learningAnalyticsMonthly(pMonth)) || []).map(moduleRow);
    const totalsRaw = await store.learningAnalyticsMonthlyTotals(pMonth);
    const totals = pick(Array.isArray(totalsRaw) ? totalsRaw[0] || {} : totalsRaw || {}, TOTALS_COLUMNS);
    TOTALS_COLUMNS.forEach(function (k) {
      totals[k] = num(totals[k]);
    });

    const domains = store.listKnowledgeDomains ? (await store.listKnowledgeDomains()) || [] : [];
    const domainLabel = {};
    const domainOrder = [];
    domains.forEach(function (d) {
      domainLabel[d.slug] = d.title_en || d.slug;
      domainOrder.push(d.slug);
    });

    const itemIds = rows.map(function (r) {
      return r.learning_item_id;
    });
    const pathwaysOf = new Map();
    const pathwayOrder = [];
    if (itemIds.length && store.listPathwaysAdmin && store.listPathwayItems) {
      const pathways = ((await store.listPathwaysAdmin({})) || []).filter(function (p) {
        return p.publication_status !== "archived";
      });
      const byId = new Map();
      pathways.forEach(function (p) {
        byId.set(String(p.id), p);
        pathwayOrder.push(String(p.id));
      });
      const items = pathways.length ? (await store.listPathwayItems(pathways.map(function (p) {
        return p.id;
      }))) || [] : [];
      items.forEach(function (it) {
        const p = byId.get(String(it.pathway_id));
        if (!p) return;
        const key = String(it.learning_item_id);
        if (!pathwaysOf.has(key)) pathwaysOf.set(key, []);
        pathwaysOf.get(key).push({ key: String(p.id), label: p.title || p.slug });
      });
    }

    const started = totals.start_count;
    const completed = totals.complete_count;
    const body = {
      ok: true,
      month: parsed.month,
      months: parsed.months,
      note: SMALL_COUNTS_NOTE,
      estimate_note: ESTIMATE_NOTE,
      tiles: {
        published_modules: totals.published_modules,
        active_learners: totals.active_learners,
        modules_started: started,
        modules_completed: completed,
        estimated_learning_minutes: totals.estimated_learning_minutes,
        saved_modules: totals.saved_count,
        returning_learners: totals.returning_learners,
        practice_referrals: totals.practice_open_count
      },
      completion_rate: started > 0 ? Math.round((completed / started) * 1000) / 1000 : null,
      repeat_learning: {
        resume_count: totals.resume_count,
        repeat_learners: totals.repeat_learners
      },
      completed_without_minutes: totals.completed_without_minutes,
      by_domain: breakdown(
        rows,
        function (r) {
          const slug = r.knowledge_domain_slug || "none";
          return [{ key: slug, label: domainLabel[slug] || (slug === "none" ? "No domain" : slug) }];
        },
        domainOrder
      ),
      by_language: breakdown(
        rows,
        function (r) {
          const lang = r.language || "none";
          return [{ key: lang, label: LANGUAGE_LABELS[lang] || "Not set" }];
        },
        ["en", "hi"]
      ),
      by_knowledge_type: breakdown(
        rows,
        function (r) {
          const types = r.knowledge_types.filter(function (t) {
            return TYPE_LABELS[t];
          });
          if (!types.length) return [{ key: "none", label: "No label" }];
          return types.map(function (t) {
            return { key: t, label: TYPE_LABELS[t] };
          });
        },
        KNOWLEDGE_TYPES.concat(["none"])
      ),
      by_pathway: breakdown(
        rows,
        function (r) {
          const list = pathwaysOf.get(String(r.learning_item_id));
          return list && list.length ? list : [{ key: "none", label: "Not in a pathway" }];
        },
        pathwayOrder.concat(["none"])
      ),
      top_by_starts: topModules(rows, "start_count"),
      top_by_completions: topModules(rows, "complete_count"),
      modules: rows.map(function (r) {
        return {
          module_code: r.module_code,
          module_title: r.module_title,
          module_slug: r.module_slug,
          language: r.language,
          knowledge_domain: domainLabel[r.knowledge_domain_slug] || r.knowledge_domain_slug || "",
          start_count: r.start_count,
          complete_count: r.complete_count,
          saved_count: r.saved_count,
          resume_count: r.resume_count,
          practice_open_count: r.practice_open_count,
          learner_count: r.learner_count,
          estimated_learning_minutes: r.estimated_learning_minutes
        };
      })
    };
    return { ok: true, status: 200, month: parsed.month, body: body };
  }

  return { monthlyReport: monthlyReport };
}

// ---- CSV --------------------------------------------------------------------

function csvRow(values) {
  return values.map(csvCell).join(",");
}

function breakdownLines(title, list) {
  const lines = [csvRow([title, "started", "completed", "saved", "resumed", "practice_referrals", "estimated_learning_minutes"])];
  list.forEach(function (g) {
    lines.push(
      csvRow([g.label, g.start_count, g.complete_count, g.saved_count, g.resume_count, g.practice_open_count, g.estimated_learning_minutes])
    );
  });
  return lines;
}

/** Aggregate counts only; module rows carry code and title, never a person. */
function buildLearningReportCsv(body) {
  const b = body || {};
  const t = b.tiles || {};
  const lines = [];
  lines.push(csvRow(["Monthly learning report", b.month]));
  lines.push(csvRow(["Note", SMALL_COUNTS_NOTE]));
  lines.push(csvRow(["Note", ESTIMATE_NOTE]));
  lines.push("");
  lines.push(csvRow(["measure", "value"]));
  [
    ["Published modules (now)", t.published_modules],
    ["Active learners", t.active_learners],
    ["Modules started", t.modules_started],
    ["Modules completed", t.modules_completed],
    ["Estimated learning minutes (ESTIMATED)", t.estimated_learning_minutes],
    ["Saved modules", t.saved_modules],
    ["Returning learners", t.returning_learners],
    ["Practice referrals", t.practice_referrals],
    ["Completion rate", b.completion_rate == null ? "" : b.completion_rate],
    ["Module resumes", b.repeat_learning ? b.repeat_learning.resume_count : 0],
    ["Learners who resumed a module", b.repeat_learning ? b.repeat_learning.repeat_learners : 0],
    ["Completed modules with no estimated minutes", b.completed_without_minutes]
  ].forEach(function (pair) {
    lines.push(csvRow([pair[0], pair[1] == null ? 0 : pair[1]]));
  });
  [
    ["knowledge_domain", b.by_domain],
    ["language", b.by_language],
    ["knowledge_type", b.by_knowledge_type],
    ["pathway", b.by_pathway]
  ].forEach(function (pair) {
    lines.push("");
    breakdownLines(pair[0], pair[1] || []).forEach(function (line) {
      lines.push(line);
    });
  });
  lines.push("");
  lines.push(
    csvRow([
      "module_code",
      "module_title",
      "language",
      "knowledge_domain",
      "started",
      "completed",
      "saved",
      "resumed",
      "practice_referrals",
      "learners",
      "estimated_learning_minutes"
    ])
  );
  (b.modules || []).forEach(function (m) {
    lines.push(
      csvRow([
        m.module_code || m.module_slug,
        m.module_title,
        m.language,
        m.knowledge_domain,
        m.start_count,
        m.complete_count,
        m.saved_count,
        m.resume_count,
        m.practice_open_count,
        m.learner_count,
        m.estimated_learning_minutes
      ])
    );
  });
  return lines.join("\r\n") + "\r\n";
}

module.exports = {
  EVENT_NAMES,
  ANON_LABEL,
  MONTHLY_COLUMNS,
  TOTALS_COLUMNS,
  SMALL_COUNTS_NOTE,
  ESTIMATE_NOTE,
  TYPE_LABELS,
  learningAnonId,
  utcDate,
  createLearningAnalytics,
  reportMonths,
  parseReportMonth,
  createLearningReportService,
  buildLearningReportCsv
};
