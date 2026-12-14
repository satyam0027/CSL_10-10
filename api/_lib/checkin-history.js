"use strict";

/**
 * Step 8: a member's check-in history and plain-language comparison.
 *
 * Server-only reads (service_role). Every read is filtered by the signed-in
 * member's id taken from the session, never from the request. Guests have no
 * history. Completed attempts only, newest first.
 *
 * No new scoring maths: scores come from assessment_scores exactly as stored.
 * Comparison never produces an overall score and makes no health claim; it only
 * says whether an experience was reported on more, fewer or about the same
 * number of days, and only between attempts that used the SAME questionnaire
 * version.
 */

const { buildPublicDomains, DOMAIN_ORDER } = require("./checkin-result");
const { evaluateRetake, formatNextAvailableDate } = require("./checkin-retake");

const ASSESSMENT_KEY = "life_reset";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const HISTORY_LIMIT = 100;
// Scores are shown to one decimal on a 0-15 scale. A move smaller than this is
// described as "about the same" (presentation only; stored scores are untouched).
const SAME_THRESHOLD = 0.5;

const CAPTION =
  "A higher number means these experiences were reported on more days in the last 14 days. It is not a rating of health.";

const DIFFERENT_VERSIONS_MESSAGE =
  "These two check-ins used different versions of the questions, so they can't be compared area by area. You can still open each result on its own.";

function oneDecimal(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 10) / 10;
}

function dateLabel(iso) {
  return formatNextAvailableDate(iso);
}

/** Direction of one area between an earlier and a later check-in. */
function compareDomain(earlier, later) {
  if (
    !earlier ||
    !later ||
    earlier.status !== "scored" ||
    later.status !== "scored" ||
    oneDecimal(earlier.score_display) == null ||
    oneDecimal(later.score_display) == null
  ) {
    return "not_comparable";
  }
  const diff = oneDecimal(later.score_display) - oneDecimal(earlier.score_display);
  if (Math.abs(diff) < SAME_THRESHOLD) return "same";
  return diff < 0 ? "fewer" : "more";
}

const DIRECTION_TEXT = {
  fewer: "reported on fewer days",
  more: "reported on more days",
  same: "reported on about the same number of days",
  not_comparable:
    "not enough answers in one of the two check-ins to compare this area"
};

/**
 * Pure: build the area-by-area comparison from two public domain lists
 * (as returned by buildPublicDomains), earlier first.
 */
function buildComparison(earlierDomains, laterDomains) {
  const byKeyLater = {};
  (laterDomains || []).forEach(function (d) {
    byKeyLater[d.domain_key] = d;
  });
  return (earlierDomains || []).map(function (e) {
    const l = byKeyLater[e.domain_key] || null;
    const direction = compareDomain(e, l);
    const showNumbers = direction !== "not_comparable";
    return {
      domain_key: e.domain_key,
      name: e.name,
      direction: direction,
      text:
        e.name +
        ": " +
        DIRECTION_TEXT[direction] +
        (showNumbers ? " (" + e.score_label + " to " + l.score_label + ")" : "") +
        ".",
      earlier_label: e.score_label || null,
      later_label: l ? l.score_label || null : null,
      earlier_band: e.band_label || null,
      later_band: l ? l.band_label || null : null
    };
  });
}

function createCheckinHistoryService(deps) {
  const db = deps.db;
  const checkin = deps.checkin;
  const nowMs = deps.nowMs || null;

  async function loadCompletedAttempts(userId, onlyIds) {
    let q = db
      .from("assessment_attempts")
      .select("id, questionnaire_version_id, completed_at, status")
      .eq("user_id", userId)
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("status", "completed");
    if (onlyIds) q = q.in("id", onlyIds);
    const { data, error } = await q
      .order("completed_at", { ascending: false })
      .limit(HISTORY_LIMIT);
    if (error) throw error;
    return data || [];
  }

  async function loadScores(attemptIds) {
    if (!attemptIds.length) return {};
    const { data, error } = await db
      .from("assessment_scores")
      .select("attempt_id, domain_scores")
      .in("attempt_id", attemptIds);
    if (error) throw error;
    const map = {};
    (data || []).forEach(function (row) {
      map[row.attempt_id] = row.domain_scores || {};
    });
    return map;
  }

  async function loadVersions(versionIds) {
    if (!versionIds.length) return {};
    const { data, error } = await db
      .from("questionnaire_versions")
      .select("id, version_code, domain_labels_i18n")
      .in("id", versionIds);
    if (error) throw error;
    const map = {};
    (data || []).forEach(function (row) {
      map[row.id] = row;
    });
    return map;
  }

  async function loadReportStates(attemptIds) {
    if (!attemptIds.length) return {};
    const { data, error } = await db
      .from("reports")
      .select("attempt_id, status, storage_key, unlocked_at")
      .eq("report_kind", "detailed")
      .in("attempt_id", attemptIds);
    if (error) throw error;
    const map = {};
    (data || []).forEach(function (row) {
      let state = "none";
      if (row.unlocked_at) state = row.status === "ready" && row.storage_key ? "ready" : "unlocked";
      map[row.attempt_id] = state;
    });
    return map;
  }

  function domainsFor(attempt, scores, versions) {
    const version = versions[attempt.questionnaire_version_id] || {};
    return buildPublicDomains(
      scores[attempt.id] || null,
      version.domain_labels_i18n || {},
      []
    );
  }

  function summarise(attempt, scores, versions, reports) {
    const version = versions[attempt.questionnaire_version_id] || {};
    const domains = domainsFor(attempt, scores, versions).map(function (d) {
      return {
        domain_key: d.domain_key,
        name: d.name,
        status: d.status,
        score_label: d.score_label,
        score_max: d.score_max,
        band_label: d.band_label
      };
    });
    const reportState = reports[attempt.id] || "none";
    return {
      attempt_id: attempt.id,
      completed_at: attempt.completed_at,
      completed_label: dateLabel(attempt.completed_at),
      questions_version: version.version_code || null,
      domains: domains,
      report: {
        state: reportState,
        label:
          reportState === "ready"
            ? "Detailed report ready to download"
            : reportState === "unlocked"
              ? "Detailed report unlocked"
              : "No detailed report"
      },
      result_href: "/app/assessment/result/" + encodeURIComponent(attempt.id) + "/"
    };
  }

  async function retakeFor(latestCompletedAt) {
    const intervalDays = await checkin.getRetakeIntervalDays();
    const evaluated = evaluateRetake(latestCompletedAt, intervalDays, nowMs ? nowMs() : undefined);
    return {
      retake_interval_days: evaluated.retake_interval_days,
      can_start_new: evaluated.allowed,
      next_available_at: evaluated.next_available_at,
      next_available_label: dateLabel(evaluated.next_available_at)
    };
  }

  /** Completed attempts of this member, newest first. Guests: refused. */
  async function listHistory(options) {
    const userId = options.userId;
    if (!userId) return { ok: false, error: "auth_required", status: 401 };

    const attempts = await loadCompletedAttempts(userId, null);
    const ids = attempts.map(function (a) {
      return a.id;
    });
    const versionIds = Array.from(
      new Set(
        attempts.map(function (a) {
          return a.questionnaire_version_id;
        })
      )
    ).filter(Boolean);
    const results = await Promise.all([
      loadScores(ids),
      loadVersions(versionIds),
      loadReportStates(ids)
    ]);
    const scores = results[0];
    const versions = results[1];
    const reports = results[2];

    const retake = await retakeFor(attempts.length ? attempts[0].completed_at : null);
    return {
      ok: true,
      caption: CAPTION,
      attempts: attempts.map(function (a) {
        return summarise(a, scores, versions, reports);
      }),
      // Check-ins that have a paid (unlocked) detailed report. Used by the delete
      // confirmation to warn first and to offer "download my report first".
      paid_reports: attempts
        .map(function (a) {
          return summarise(a, scores, versions, reports);
        })
        .filter(function (row) {
          return row.report.state !== "none";
        })
        .map(function (row) {
          return {
            attempt_id: row.attempt_id,
            completed_label: row.completed_label,
            downloadable: row.report.state === "ready"
          };
        }),
      latest_attempt_id: attempts.length ? attempts[0].id : null,
      retake: retake,
      can_compare: attempts.length >= 2
    };
  }

  /**
   * Compare two of this member's completed attempts, area by area.
   * Different questionnaire versions are never compared.
   */
  async function compareAttempts(options) {
    const userId = options.userId;
    if (!userId) return { ok: false, error: "auth_required", status: 401 };
    const a = String(options.a || "");
    const b = String(options.b || "");
    if (!UUID_RE.test(a) || !UUID_RE.test(b) || a === b) {
      return { ok: false, error: "invalid_selection", status: 400 };
    }

    const rows = await loadCompletedAttempts(userId, [a, b]);
    // Anything that is not this member's completed attempt looks like "not found".
    if (rows.length !== 2) return { ok: false, error: "not_found", status: 404 };

    // rows are newest first
    const later = rows[0];
    const earlier = rows[1];
    const ids = [earlier.id, later.id];
    const versionIds = Array.from(
      new Set([earlier.questionnaire_version_id, later.questionnaire_version_id])
    ).filter(Boolean);
    const results = await Promise.all([
      loadScores(ids),
      loadVersions(versionIds),
      loadReportStates(ids)
    ]);
    const scores = results[0];
    const versions = results[1];
    const reports = results[2];

    const base = {
      ok: true,
      caption: CAPTION,
      earlier: summarise(earlier, scores, versions, reports),
      later: summarise(later, scores, versions, reports)
    };

    if (
      !earlier.questionnaire_version_id ||
      earlier.questionnaire_version_id !== later.questionnaire_version_id
    ) {
      return Object.assign(base, {
        comparable: false,
        reason: "different_versions",
        message: DIFFERENT_VERSIONS_MESSAGE,
        differences: []
      });
    }

    return Object.assign(base, {
      comparable: true,
      reason: null,
      message:
        "Both check-ins used the same version of the questions. Each area is described on its own, in plain words.",
      differences: buildComparison(
        domainsFor(earlier, scores, versions),
        domainsFor(later, scores, versions)
      )
    });
  }

  return { listHistory, compareAttempts };
}

module.exports = {
  createCheckinHistoryService,
  buildComparison,
  compareDomain,
  CAPTION,
  SAME_THRESHOLD,
  DIFFERENT_VERSIONS_MESSAGE,
  DOMAIN_ORDER
};
