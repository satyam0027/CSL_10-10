"use strict";

/**
 * Private Supabase Storage for Life Reset detailed PDFs.
 * Bucket is never public. Downloads use short-lived signed URLs only.
 */

const REPORT_BUCKET = "checkin-reports";
const SIGNED_URL_SECONDS = 120;
const MAX_BYTES = 10 * 1024 * 1024;

async function ensurePrivateReportBucket(db) {
  const { data: existing, error: listErr } = await db.storage.getBucket(REPORT_BUCKET);
  if (listErr && String(listErr.message || "").toLowerCase().indexOf("not found") === -1) {
    // getBucket may 404 when missing — continue to create
  }
  if (existing && existing.id) {
    if (existing.public === true) {
      await db.storage.updateBucket(REPORT_BUCKET, {
        public: false,
        fileSizeLimit: MAX_BYTES,
        allowedMimeTypes: ["application/pdf"]
      });
    }
    return REPORT_BUCKET;
  }
  const { error: createErr } = await db.storage.createBucket(REPORT_BUCKET, {
    public: false,
    fileSizeLimit: MAX_BYTES,
    allowedMimeTypes: ["application/pdf"]
  });
  if (createErr) {
    const msg = String(createErr.message || createErr);
    // Race: another instance created it
    if (msg.toLowerCase().indexOf("already exists") === -1) {
      throw createErr;
    }
  }
  return REPORT_BUCKET;
}

function storageKeyForReport(attemptId, reportId) {
  return "life-reset/" + String(attemptId) + "/" + String(reportId) + ".pdf";
}

async function uploadReportPdf(db, storageKey, buffer) {
  await ensurePrivateReportBucket(db);
  const { error } = await db.storage.from(REPORT_BUCKET).upload(storageKey, buffer, {
    contentType: "application/pdf",
    upsert: false,
    cacheControl: "no-store"
  });
  if (error) {
    // If object already exists, treat as success (never regenerate content path)
    const msg = String(error.message || error).toLowerCase();
    if (msg.indexOf("already exists") !== -1 || msg.indexOf("duplicate") !== -1) {
      return { ok: true, reused: true };
    }
    throw error;
  }
  return { ok: true, reused: false };
}

async function createSignedReportUrl(db, storageKey, expiresIn) {
  const seconds = expiresIn || SIGNED_URL_SECONDS;
  const { data, error } = await db.storage
    .from(REPORT_BUCKET)
    .createSignedUrl(storageKey, seconds);
  if (error) throw error;
  return {
    url: data && data.signedUrl ? data.signedUrl : null,
    expires_in: seconds
  };
}

module.exports = {
  REPORT_BUCKET,
  SIGNED_URL_SECONDS,
  ensurePrivateReportBucket,
  storageKeyForReport,
  uploadReportPdf,
  createSignedReportUrl
};
