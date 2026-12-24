"use strict";

/**
 * Shared wiring for /api/checkout/* handlers (service_role DB + Razorpay).
 */

const { createClient } = require("@supabase/supabase-js");
const { getRuntime } = require("./runtime");
const { getRazorpayEnv } = require("./razorpay-env");
const { createCheckoutService } = require("./checkout-service");
const { createReportGenerationJobs } = require("./report-generation-jobs");
const { createCheckinService } = require("./checkin-service");
const { createCheckinReportService } = require("./checkin-report-service");
const { createEmailSender } = require("./email-sender");
const { createNotificationService } = require("./notification-service");
const {
  REPORT_READY_EMAIL_SUBJECT,
  REPORT_READY_EMAIL_TEXT,
  REPORT_READY_INAPP_TITLE,
  REPORT_READY_INAPP_BODY
} = require("./checkout-constants");

function serviceDb(env) {
  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) return null;
  return createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

function buildCheckoutStack(overrides) {
  const runtime = (overrides && overrides.runtime) || getRuntime();
  const env = (overrides && overrides.env) || runtime.env;
  const db = (overrides && overrides.db) || serviceDb(env);
  const rzpEnv = (overrides && overrides.rzpEnv) || getRazorpayEnv(env);
  if (!db) {
    return { ok: false, error: "service_unavailable", runtime: runtime, env: env };
  }

  const checkin = createCheckinService({ db: db, env: env });
  const reportService = createCheckinReportService({
    db: db,
    env: env,
    checkin: checkin
  });
  const jobs =
    (overrides && overrides.jobs) ||
    createReportGenerationJobs({
      db: db,
      env: env,
      reportService: reportService
    });

  const sendEmail = createEmailSender(env);
  const notifications = createNotificationService({
    store: runtime.store,
    sendEmail: sendEmail,
    env: env
  });

  async function getUserEmail(userId) {
    if (!runtime.store || !runtime.store.getUserById) return null;
    try {
      const user = await runtime.store.getUserById(userId);
      if (user && user.status === "closed") return null;
      return user && user.email ? String(user.email) : null;
    } catch (_err) {
      return null;
    }
  }

  const checkout = createCheckoutService({
    db: db,
    env: env,
    rzpEnv: rzpEnv,
    jobs: jobs,
    razorpay: overrides && overrides.razorpay,
    fetch: overrides && overrides.fetch,
    notify: {
      reportReady: async function (input) {
        await notifications.createInApp(input.userId, {
          title: REPORT_READY_INAPP_TITLE,
          body: REPORT_READY_INAPP_BODY,
          purpose: "detailed_report_ready",
          related_kind: "report",
          related_id: input.attemptId || null,
          metadata: { no_scores: true, no_answers: true }
        });
        const to = await getUserEmail(input.userId);
        if (to) {
          await sendEmail({
            to: to,
            subject: REPORT_READY_EMAIL_SUBJECT,
            text: REPORT_READY_EMAIL_TEXT,
            purpose: "detailed_report_ready"
          });
        }
      }
    }
  });

  return {
    ok: true,
    runtime: runtime,
    env: env,
    db: db,
    rzpEnv: rzpEnv,
    checkout: checkout,
    jobs: jobs,
    reportService: reportService,
    checkin: checkin
  };
}

module.exports = {
  serviceDb,
  buildCheckoutStack
};
