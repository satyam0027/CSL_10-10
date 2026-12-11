"use strict";

const ASSESSMENT_KEY = "life_reset";
const PRODUCT_SKU = "life-reset-detailed-report";
const PROCESSOR = "razorpay";
const REPORT_KIND = "detailed";

const LOCK_TTL_MS = 2 * 60 * 1000;
const MAX_JOB_ATTEMPTS = 5;

const REPORT_READY_EMAIL_SUBJECT = "Your Life Reset detailed report is ready";
const REPORT_READY_EMAIL_TEXT =
  "Your detailed Life Reset report is ready in your CureSoulLife account. Sign in to download it. This message never includes scores or answers.";
const REPORT_READY_INAPP_TITLE = "Detailed report ready";
const REPORT_READY_INAPP_BODY =
  "Your Life Reset detailed report is ready to download in the app.";

module.exports = {
  ASSESSMENT_KEY,
  PRODUCT_SKU,
  PROCESSOR,
  REPORT_KIND,
  LOCK_TTL_MS,
  MAX_JOB_ATTEMPTS,
  REPORT_READY_EMAIL_SUBJECT,
  REPORT_READY_EMAIL_TEXT,
  REPORT_READY_INAPP_TITLE,
  REPORT_READY_INAPP_BODY
};
