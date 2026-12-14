"use strict";

/**
 * Step 9: a member's "download my data" and "delete my check-in data", plus the
 * guest-attempt cleanup used by the scheduled job.
 *
 * Rules:
 *  - Identity comes from the caller (session); nothing here trusts a request id.
 *  - Deleting removes answers, scores, consents, events, anonymous analytics rows
 *    and the report file in private storage.
 *  - Orders / payment records are kept for accounting. An attempt that has an
 *    order is kept only as an empty shell (no answers, status "abandoned") because
 *    the order points at it; every other attempt row is deleted.
 *  - Nothing here logs answers or scores. Callers log counts only.
 */

const { REPORT_BUCKET } = require("./checkin-report-storage");
const analytics = require("./checkin-analytics");

const ASSESSMENT_KEY = "life_reset";
const CHUNK = 50;
const GUEST_BATCH = 200;
const DEFAULT_RETENTION_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

function chunks(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function unique(list) {
  return Array.from(new Set(list.filter(Boolean)));
}

function createCheckinPrivacyService(deps) {
  const db = deps.db;
  const env = deps.env || {};
  const nowMs = deps.nowMs || Date.now;

  async function rowsIn(table, select, column, ids) {
    let all = [];
    const parts = chunks(ids, CHUNK);
    for (let i = 0; i < parts.length; i += 1) {
      const { data, error } = await db.from(table).select(select).in(column, parts[i]);
      if (error) throw error;
      all = all.concat(data || []);
    }
    return all;
  }

  async function deleteIn(table, column, ids) {
    let count = 0;
    const parts = chunks(ids, CHUNK);
    for (let i = 0; i < parts.length; i += 1) {
      const { data, error } = await db.from(table).delete().in(column, parts[i]).select("id");
      if (error) throw error;
      count += (data || []).length;
    }
    return count;
  }

  async function removeReportFiles(keys) {
    const parts = chunks(unique(keys), CHUNK);
    for (let i = 0; i < parts.length; i += 1) {
      const { error } = await db.storage.from(REPORT_BUCKET).remove(parts[i]);
      if (error) {
        const e = new Error("report_file_remove_failed");
        e.code = "report_file_remove_failed";
        throw e;
      }
    }
    return unique(keys).length;
  }

  /**
   * Remove everything the check-in stored for these attempts.
   * mode "member": attempts with an order become empty shells.
   * mode "guest":  attempts with an order are left completely untouched.
   * Idempotent: running it again after a failure finishes the job.
   */
  async function purgeAttempts(attemptIds, mode) {
    const counts = {
      attempts_deleted: 0,
      attempts_kept_for_orders: 0,
      responses_deleted: 0,
      scores_deleted: 0,
      report_files_removed: 0,
      skipped_with_orders: 0
    };
    const ids = unique(attemptIds);
    if (!ids.length) return counts;

    const orders = await rowsIn("orders_payments", "attempt_id", "attempt_id", ids);
    const withOrder = new Set(
      orders.map(function (o) {
        return o.attempt_id;
      })
    );

    let targets = ids;
    if (mode === "guest") {
      targets = ids.filter(function (id) {
        return !withOrder.has(id);
      });
      counts.skipped_with_orders = ids.length - targets.length;
    }
    if (!targets.length) return counts;

    // 1. Files first. If storage fails we stop with the database untouched,
    //    so a retry can finish the job.
    const reports = await rowsIn("reports", "id, attempt_id, storage_key", "attempt_id", targets);
    counts.report_files_removed = await removeReportFiles(
      reports.map(function (r) {
        return r.storage_key;
      })
    );

    // 2. Answers, scores, consents and queue rows.
    counts.responses_deleted = await deleteIn("assessment_responses", "attempt_id", targets);
    counts.scores_deleted = await deleteIn("assessment_scores", "attempt_id", targets);
    await deleteIn("assessment_consents", "attempt_id", targets);
    await deleteIn("report_generation_jobs", "attempt_id", targets);
    await deleteIn("assessment_events", "attempt_id", targets);

    // 3. Anonymous analytics rows belonging to these attempts.
    const anonIds = targets
      .map(function (id) {
        return analytics.anonId(env, id);
      })
      .filter(Boolean);
    if (anonIds.length) await deleteIn("checkin_analytics_events", "anon_id", anonIds);

    // 4. Reports and attempts.
    const keep = targets.filter(function (id) {
      return withOrder.has(id);
    });
    const drop = targets.filter(function (id) {
      return !withOrder.has(id);
    });

    if (keep.length) {
      const stamp = new Date(nowMs()).toISOString();
      const keepParts = chunks(keep, CHUNK);
      for (let i = 0; i < keepParts.length; i += 1) {
        // Keep the report row (and its order link) but remove the file reference.
        let r = await db
          .from("reports")
          .update({ status: "revoked", storage_key: null, updated_at: stamp })
          .in("attempt_id", keepParts[i]);
        if (r.error) throw r.error;
        r = await db
          .from("assessment_attempts")
          .update({
            status: "abandoned",
            admin_optional_noida: null,
            updated_at: stamp
          })
          .in("id", keepParts[i]);
        if (r.error) throw r.error;
      }
      counts.attempts_kept_for_orders = keep.length;
    }
    if (drop.length) {
      await deleteIn("reports", "attempt_id", drop);
      counts.attempts_deleted = await deleteIn("assessment_attempts", "id", drop);
    }
    return counts;
  }

  async function memberAttemptIds(userId) {
    const { data, error } = await db
      .from("assessment_attempts")
      .select("id")
      .eq("user_id", userId)
      .eq("assessment_key", ASSESSMENT_KEY)
      .limit(1000);
    if (error) throw error;
    return (data || []).map(function (r) {
      return r.id;
    });
  }

  /** Everything this member has stored in the check-in, as one JSON object. */
  async function exportMemberData(userId) {
    if (!userId) return { ok: false, error: "auth_required", status: 401 };
    const { data: attempts, error } = await db
      .from("assessment_attempts")
      .select("id, status, locale, started_at, completed_at, questionnaire_version_id")
      .eq("user_id", userId)
      .eq("assessment_key", ASSESSMENT_KEY)
      .order("started_at", { ascending: true })
      .limit(1000);
    if (error) throw error;
    const list = attempts || [];
    const ids = list.map(function (a) {
      return a.id;
    });
    const versionIds = unique(
      list.map(function (a) {
        return a.questionnaire_version_id;
      })
    );

    const [responses, scores, consents, reports, orders, versions] = await Promise.all([
      rowsIn("assessment_responses", "attempt_id, question_number, option_value, is_skipped, answered_at", "attempt_id", ids),
      rowsIn("assessment_scores", "attempt_id, domain_scores, computed_at", "attempt_id", ids),
      rowsIn("assessment_consents", "attempt_id, consent_type, granted, recorded_at", "attempt_id", ids),
      rowsIn("reports", "attempt_id, report_kind, status, unlocked_at", "attempt_id", ids),
      rowsIn("orders_payments", "id, attempt_id, status, amount_minor, currency, created_at", "attempt_id", ids),
      rowsIn("questionnaire_versions", "id, version_code", "id", versionIds)
    ]);

    function by(rows, key) {
      const m = {};
      rows.forEach(function (r) {
        (m[r[key]] = m[r[key]] || []).push(r);
      });
      return m;
    }
    const versionCode = {};
    versions.forEach(function (v) {
      versionCode[v.id] = v.version_code;
    });
    const resp = by(responses, "attempt_id");
    const sc = by(scores, "attempt_id");
    const co = by(consents, "attempt_id");
    const rp = by(reports, "attempt_id");
    const od = by(orders, "attempt_id");

    return {
      ok: true,
      data: {
        exported_at: new Date(nowMs()).toISOString(),
        about:
          "Your Life Reset Check-in data held by CureSoulLife. This is not a medical or diagnostic record.",
        check_ins: list.map(function (a) {
          return {
            attempt_id: a.id,
            status: a.status,
            started_at: a.started_at,
            completed_at: a.completed_at || null,
            questions_version: versionCode[a.questionnaire_version_id] || null,
            answers: (resp[a.id] || [])
              .slice()
              .sort(function (x, y) {
                return x.question_number - y.question_number;
              })
              .map(function (r) {
                return {
                  question_number: r.question_number,
                  answer: r.is_skipped ? null : r.option_value,
                  skipped: !!r.is_skipped,
                  answered_at: r.answered_at
                };
              }),
            scores: (sc[a.id] || []).map(function (s) {
              return { computed_at: s.computed_at, areas: s.domain_scores };
            })[0] || null,
            consents: (co[a.id] || []).map(function (c) {
              return {
                consent_type: c.consent_type,
                granted: !!c.granted,
                recorded_at: c.recorded_at
              };
            }),
            reports: (rp[a.id] || []).map(function (r) {
              return { kind: r.report_kind, status: r.status, unlocked_at: r.unlocked_at };
            }),
            orders: (od[a.id] || []).map(function (o) {
              return {
                order_id: o.id,
                status: o.status,
                amount_minor: o.amount_minor,
                currency: o.currency,
                created_at: o.created_at
              };
            })
          };
        })
      },
      counts: { attempts: list.length, answers: responses.length }
    };
  }

  /** Attempt count for the audit entry written before anything is deleted. */
  async function countMemberAttempts(userId) {
    return (await memberAttemptIds(userId)).length;
  }

  async function deleteMemberData(userId) {
    if (!userId) return { ok: false, error: "auth_required", status: 401 };
    const ids = await memberAttemptIds(userId);
    const counts = await purgeAttempts(ids, "member");
    return { ok: true, counts: counts };
  }

  async function getRetentionDays() {
    const { data } = await db
      .from("report_pricing")
      .select("guest_retention_days")
      .eq("assessment_key", ASSESSMENT_KEY)
      .maybeSingle();
    const days = data && Number(data.guest_retention_days);
    return Number.isFinite(days) && days >= 1 ? days : DEFAULT_RETENTION_DAYS;
  }

  /** Delete guest attempts older than the retention setting. Members are never touched. */
  async function cleanupExpiredGuests() {
    const retentionDays = await getRetentionDays();
    const now = nowMs();
    const nowIso = new Date(now).toISOString();
    const cutoffIso = new Date(now - retentionDays * DAY_MS).toISOString();

    const found = [];
    const a = await db
      .from("assessment_attempts")
      .select("id")
      .is("user_id", null)
      .lt("expires_at", nowIso)
      .limit(GUEST_BATCH);
    if (a.error) throw a.error;
    (a.data || []).forEach(function (r) {
      found.push(r.id);
    });
    const b = await db
      .from("assessment_attempts")
      .select("id")
      .is("user_id", null)
      .lt("started_at", cutoffIso)
      .limit(GUEST_BATCH);
    if (b.error) throw b.error;
    (b.data || []).forEach(function (r) {
      found.push(r.id);
    });

    const ids = unique(found).slice(0, GUEST_BATCH);
    const counts = await purgeAttempts(ids, "guest");
    return Object.assign({ retention_days: retentionDays, examined: ids.length }, counts);
  }

  return {
    exportMemberData,
    countMemberAttempts,
    deleteMemberData,
    cleanupExpiredGuests,
    purgeAttempts
  };
}

module.exports = { createCheckinPrivacyService };
