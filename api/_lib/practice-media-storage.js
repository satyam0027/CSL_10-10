"use strict";

/**
 * Practice media storage adapter (Part 6).
 *
 * All practice file access goes through this module so the provider can change
 * later without touching routes. Today the provider is private Supabase Storage.
 * Buckets are never public. Members never talk to storage directly; the server
 * alone creates short-lived signed links.
 *
 * Buckets (created by proposed migration part06_practice_storage_buckets):
 *   practice-audio-stream  — streaming audio, covers, transcripts
 *   practice-audio-masters — master files only (never for browser play)
 */

const STREAM_BUCKET = "practice-audio-stream";
const MASTER_BUCKET = "practice-audio-masters";
const SIGNED_URL_SECONDS = 120;
const STREAM_MAX_BYTES = 50 * 1024 * 1024;
const MASTER_MAX_BYTES = 500 * 1024 * 1024;

const STREAM_MIME = [
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/vtt",
  "text/plain"
];

const MASTER_MIME = [
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/flac",
  "application/octet-stream"
];

function assertKey(storageKey) {
  const key = String(storageKey || "").trim();
  if (!key || key.indexOf("..") !== -1 || key.charAt(0) === "/") {
    const err = new Error("invalid_storage_key");
    err.code = "invalid_storage_key";
    throw err;
  }
  return key;
}

async function ensureBucket(db, bucketId, options) {
  const { data: existing } = await db.storage.getBucket(bucketId);
  if (existing && existing.id) {
    if (existing.public === true) {
      await db.storage.updateBucket(bucketId, {
        public: false,
        fileSizeLimit: options.fileSizeLimit,
        allowedMimeTypes: options.allowedMimeTypes
      });
    }
    return bucketId;
  }
  const { error } = await db.storage.createBucket(bucketId, {
    public: false,
    fileSizeLimit: options.fileSizeLimit,
    allowedMimeTypes: options.allowedMimeTypes
  });
  if (error) {
    const msg = String(error.message || error).toLowerCase();
    if (msg.indexOf("already exists") === -1) throw error;
  }
  return bucketId;
}

async function ensurePracticeBuckets(db) {
  await ensureBucket(db, STREAM_BUCKET, {
    fileSizeLimit: STREAM_MAX_BYTES,
    allowedMimeTypes: STREAM_MIME
  });
  await ensureBucket(db, MASTER_BUCKET, {
    fileSizeLimit: MASTER_MAX_BYTES,
    allowedMimeTypes: MASTER_MIME
  });
  return { stream: STREAM_BUCKET, masters: MASTER_BUCKET };
}

function streamingKeyFor(practiceId, version, filename) {
  return (
    "practices/" +
    String(practiceId) +
    "/v" +
    String(version || 1) +
    "/" +
    String(filename || "audio.mp3")
  );
}

function masterKeyFor(practiceId, version, filename) {
  return (
    "masters/" +
    String(practiceId) +
    "/v" +
    String(version || 1) +
    "/" +
    String(filename || "master.bin")
  );
}

async function uploadStreamObject(db, storageKey, body, contentType) {
  await ensurePracticeBuckets(db);
  const key = assertKey(storageKey);
  const { error } = await db.storage.from(STREAM_BUCKET).upload(key, body, {
    contentType: contentType || "application/octet-stream",
    upsert: false,
    cacheControl: "no-store"
  });
  if (error) {
    const msg = String(error.message || error).toLowerCase();
    if (msg.indexOf("already exists") !== -1 || msg.indexOf("duplicate") !== -1) {
      return { ok: true, bucket: STREAM_BUCKET, key: key, reused: true };
    }
    throw error;
  }
  return { ok: true, bucket: STREAM_BUCKET, key: key, reused: false };
}

async function uploadMasterObject(db, storageKey, body, contentType) {
  await ensurePracticeBuckets(db);
  const key = assertKey(storageKey);
  const { error } = await db.storage.from(MASTER_BUCKET).upload(key, body, {
    contentType: contentType || "application/octet-stream",
    upsert: false,
    cacheControl: "no-store"
  });
  if (error) {
    const msg = String(error.message || error).toLowerCase();
    if (msg.indexOf("already exists") !== -1 || msg.indexOf("duplicate") !== -1) {
      return { ok: true, bucket: MASTER_BUCKET, key: key, reused: true };
    }
    throw error;
  }
  return { ok: true, bucket: MASTER_BUCKET, key: key, reused: false };
}

/** Short-lived signed URL for streaming (or cover/transcript) objects only. */
async function createStreamingSignedUrl(db, storageKey, expiresIn) {
  const key = assertKey(storageKey);
  const seconds = expiresIn || SIGNED_URL_SECONDS;
  const { data, error } = await db.storage.from(STREAM_BUCKET).createSignedUrl(key, seconds);
  if (error) throw error;
  return {
    url: data && data.signedUrl ? data.signedUrl : null,
    expires_in: seconds,
    bucket: STREAM_BUCKET
  };
}

/**
 * Signed URL for a master file — staff/server only.
 * Never call this from a member play route.
 */
async function createMasterSignedUrl(db, storageKey, expiresIn) {
  const key = assertKey(storageKey);
  const seconds = expiresIn || SIGNED_URL_SECONDS;
  const { data, error } = await db.storage.from(MASTER_BUCKET).createSignedUrl(key, seconds);
  if (error) throw error;
  return {
    url: data && data.signedUrl ? data.signedUrl : null,
    expires_in: seconds,
    bucket: MASTER_BUCKET
  };
}

async function removeStreamObjects(db, keys) {
  const list = (keys || []).map(assertKey);
  if (!list.length) return { ok: true, removed: 0 };
  const { error } = await db.storage.from(STREAM_BUCKET).remove(list);
  if (error) throw error;
  return { ok: true, removed: list.length };
}

async function removeMasterObjects(db, keys) {
  const list = (keys || []).map(assertKey);
  if (!list.length) return { ok: true, removed: 0 };
  const { error } = await db.storage.from(MASTER_BUCKET).remove(list);
  if (error) throw error;
  return { ok: true, removed: list.length };
}

/** Pure helper: publish rules mirrored from the database gate. */
function isMediaReadyToPublish(media) {
  if (!media) return false;
  const key = media.streaming_file_key != null ? String(media.streaming_file_key).trim() : "";
  return !!(key && media.rights_confirmed === true && media.approved_by);
}

module.exports = {
  STREAM_BUCKET,
  MASTER_BUCKET,
  SIGNED_URL_SECONDS,
  ensurePracticeBuckets,
  streamingKeyFor,
  masterKeyFor,
  uploadStreamObject,
  uploadMasterObject,
  createStreamingSignedUrl,
  createMasterSignedUrl,
  removeStreamObjects,
  removeMasterObjects,
  isMediaReadyToPublish
};
