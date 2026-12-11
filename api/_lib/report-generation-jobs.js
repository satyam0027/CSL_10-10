"use strict";

/**
 * Detailed report PDF jobs after verified payment.
 * Run inline after webhook when possible; reclaim stuck `running` via locked_at TTL.
 */

const { safeLog } = require("./safe-log");
const {
  LOCK_TTL_MS,
  MAX_JOB_ATTEMPTS,
  REPORT_KIND
} = require("./checkout-constants");

function createReportGenerationJobs(deps) {
  const db = deps.db;
  const env = deps.env || {};
  const reportService = deps.reportService || null;
  const nowFn = deps.now || function () {
    return new Date();
  };
  const lockTtlMs = deps.lockTtlMs != null ? deps.lockTtlMs : LOCK_TTL_MS;
  const workerId = deps.workerId || "checkout-worker";

  function isoNow() {
    return nowFn().toISOString();
  }

  async function enqueue(input) {
    const now = isoNow();
    const { data: existing } = await db
      .from("report_generation_jobs")
      .select("*")
      .eq("report_id", input.reportId)
      .maybeSingle();

    if (existing) {
      if (existing.status === "ready") return existing;
      const { data: updated, error } = await db
        .from("report_generation_jobs")
        .update({
          status: "queued",
          next_run_at: now,
          staff_retry_requested: false,
          last_error_code: null,
          updated_at: now,
          order_id: input.orderId,
          attempt_id: input.attemptId,
          user_id: input.userId
        })
        .eq("id", existing.id)
        .select("*")
        .single();
      if (error) throw error;
      return updated;
    }

    const { data: inserted, error: insErr } = await db
      .from("report_generation_jobs")
      .insert({
        report_id: input.reportId,
        order_id: input.orderId,
        attempt_id: input.attemptId,
        user_id: input.userId,
        status: "queued",
        attempt_count: 0,
        max_attempts: MAX_JOB_ATTEMPTS,
        next_run_at: now,
        created_at: now,
        updated_at: now
      })
      .select("*")
      .single();
    if (insErr) throw insErr;
    return inserted;
  }

  async function reclaimStuck() {
    const cutoff = new Date(nowFn().getTime() - lockTtlMs).toISOString();
    const now = isoNow();
    const { data: stuck, error } = await db
      .from("report_generation_jobs")
      .select("id, attempt_count, max_attempts")
      .eq("status", "running")
      .lt("locked_at", cutoff);
    if (error) throw error;
    const rows = stuck || [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const nextStatus =
        Number(row.attempt_count) >= Number(row.max_attempts || MAX_JOB_ATTEMPTS)
          ? "failed"
          : "queued";
      await db
        .from("report_generation_jobs")
        .update({
          status: nextStatus,
          locked_at: null,
          locked_by: null,
          next_run_at: now,
          last_error_code: nextStatus === "failed" ? "stuck_lock_timeout" : "reclaimed",
          updated_at: now
        })
        .eq("id", row.id)
        .eq("status", "running");
    }
    return { reclaimed: rows.length };
  }

  async function claimNext() {
    const now = isoNow();
    const { data: candidates, error } = await db
      .from("report_generation_jobs")
      .select("*")
      .eq("status", "queued")
      .lte("next_run_at", now)
      .order("next_run_at", { ascending: true })
      .limit(1);
    if (error) throw error;
    const job = candidates && candidates[0];
    if (!job) return null;

    const { data: claimed, error: claimErr } = await db
      .from("report_generation_jobs")
      .update({
        status: "running",
        locked_at: now,
        locked_by: workerId,
        started_at: now,
        attempt_count: Number(job.attempt_count || 0) + 1,
        updated_at: now
      })
      .eq("id", job.id)
      .eq("status", "queued")
      .select("*")
      .single();
    if (claimErr) return null;
    return claimed;
  }

  async function markReady(jobId) {
    const now = isoNow();
    const { data, error } = await db
      .from("report_generation_jobs")
      .update({
        status: "ready",
        locked_at: null,
        locked_by: null,
        finished_at: now,
        last_error_code: null,
        updated_at: now
      })
      .eq("id", jobId)
      .select("*")
      .single();
    if (error) throw error;
    return data;
  }

  async function markRetryOrFail(job, errorCode) {
    const now = isoNow();
    const attempts = Number(job.attempt_count || 0);
    const max = Number(job.max_attempts || MAX_JOB_ATTEMPTS);
    const failed = attempts >= max;
    const backoffMs = Math.min(30 * 60 * 1000, Math.pow(2, attempts) * 1000);
    const nextRun = new Date(nowFn().getTime() + backoffMs).toISOString();
    const { data, error } = await db
      .from("report_generation_jobs")
      .update({
        status: failed ? "failed" : "queued",
        locked_at: null,
        locked_by: null,
        finished_at: failed ? now : null,
        next_run_at: failed ? now : nextRun,
        last_error_code: String(errorCode || "generate_failed").slice(0, 80),
        updated_at: now
      })
      .eq("id", job.id)
      .select("*")
      .single();
    if (error) throw error;
    return data;
  }

  async function processOne(jobId) {
    let job = null;
    if (jobId) {
      const { data, error } = await db
        .from("report_generation_jobs")
        .select("*")
        .eq("id", jobId)
        .maybeSingle();
      if (error) throw error;
      job = data;
      if (!job) return { ok: false, error: "not_found" };
      if (job.status === "ready") return { ok: true, status: "ready", reused: true };
      if (job.status !== "running") {
        const now = isoNow();
        const { data: claimed, error: cErr } = await db
          .from("report_generation_jobs")
          .update({
            status: "running",
            locked_at: now,
            locked_by: workerId,
            started_at: now,
            attempt_count: Number(job.attempt_count || 0) + 1,
            updated_at: now
          })
          .eq("id", job.id)
          .select("*")
          .single();
        if (cErr) throw cErr;
        job = claimed;
      }
    } else {
      job = await claimNext();
      if (!job) return { ok: true, idle: true };
    }

    if (!reportService || typeof reportService.generateReport !== "function") {
      await markRetryOrFail(job, "report_service_missing");
      return { ok: false, error: "report_service_missing" };
    }

    try {
      const result = await reportService.generateReport({
        attemptId: job.attempt_id,
        userId: job.user_id,
        guestToken: null
      });
      if (!result || !result.ok) {
        await markRetryOrFail(job, (result && result.error) || "generate_failed");
        return { ok: false, error: (result && result.error) || "generate_failed" };
      }
      await markReady(job.id);
      return { ok: true, status: "ready", report_id: result.report_id };
    } catch (err) {
      const code = err && err.code ? String(err.code) : "generate_failed";
      safeLog("report_job_failed", { job_id: job.id, error_code: code });
      await markRetryOrFail(job, code);
      return { ok: false, error: code };
    }
  }

  async function processQueue(limit) {
    await reclaimStuck();
    const max = Math.max(1, Math.min(10, Number(limit) || 3));
    const results = [];
    for (let i = 0; i < max; i += 1) {
      const one = await processOne(null);
      results.push(one);
      if (one.idle) break;
    }
    return { ok: true, results: results };
  }

  return {
    enqueue,
    reclaimStuck,
    claimNext,
    processOne,
    processQueue,
    REPORT_KIND,
    lockTtlMs
  };
}

module.exports = { createReportGenerationJobs };
