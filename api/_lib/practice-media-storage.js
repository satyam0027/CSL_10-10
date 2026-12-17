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
 *   practice-audio-stream  — streaming audio, video, covers, transcripts/captions
 *   practice-audio-masters — master files only (never for browser play)
 */

const STREAM_BUCKET = "practice-audio-stream";
const MASTER_BUCKET = "practice-audio-masters";
const SIGNED_URL_SECONDS = 120;
const PLAYBACK_MIN_SECONDS = 2 * 60 * 60;
const PLAYBACK_MAX_SECONDS = 6 * 60 * 60;
const PLAYBACK_MARGIN_SECONDS = 30 * 60;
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
  "text/plain",
  "video/mp4"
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

/**
 * Playback link lifetime: practice duration plus a 30-minute margin,
 * never shorter than 2 hours and never longer than 6 hours.
 */
function playbackSignedTtl(durationSeconds) {
  const duration = Math.max(0, Math.floor(Number(durationSeconds) || 0));
  const withMargin = duration + PLAYBACK_MARGIN_SECONDS;
  return Math.min(PLAYBACK_MAX_SECONDS, Math.max(PLAYBACK_MIN_SECONDS, withMargin));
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

function keyExtension(storageKey) {
  const name = String(storageKey || "")
    .trim()
    .toLowerCase()
    .split("/")
    .pop();
  const dot = name.lastIndexOf(".");
  if (dot < 0 || dot === name.length - 1) return "";
  return name.slice(dot + 1);
}

function practiceContentType(practice) {
  const meta = practice && practice.metadata && typeof practice.metadata === "object" ? practice.metadata : {};
  return String(meta.content_type || "").toLowerCase() === "video" ? "video" : "audio";
}

function isVttCaptionKey(storageKey) {
  return keyExtension(storageKey) === "vtt";
}

function isMp4VideoKey(storageKey) {
  return keyExtension(storageKey) === "mp4";
}

function streamingFileMatchesType(practice, media) {
  const key = media && media.streaming_file_key != null ? String(media.streaming_file_key).trim() : "";
  if (!key) return false;
  if (practiceContentType(practice) === "video") return isMp4VideoKey(key);
  return !isMp4VideoKey(key);
}

function hasRequiredCaptions(practice, media) {
  if (practiceContentType(practice) !== "video") return true;
  const key = media && media.transcript_key != null ? String(media.transcript_key).trim() : "";
  return isVttCaptionKey(key);
}

/** Type-specific publish gate used by the CMS. Database still checks streaming + rights + approval. */
function isPracticeReadyToPublish(practice, media) {
  if (!isMediaReadyToPublish(media)) return false;
  return streamingFileMatchesType(practice, media) && hasRequiredCaptions(practice, media);
}

function normalizeWebVttText(text) {
  let value = String(text || "");
  value = value.replace(/^\s+/, "");
  if (value.charCodeAt(0) === 0xfeff) value = value.slice(1);
  return value.replace(/^\s+/, "");
}

function isWebVttText(text) {
  return /^WEBVTT(\s|$)/.test(normalizeWebVttText(text));
}

const KIND_MIME = {
  audio: ["audio/mpeg", "audio/mp4", "audio/aac", "audio/wav", "audio/x-wav", "audio/ogg"],
  video: ["video/mp4"],
  cover: ["image/jpeg", "image/png", "image/webp"],
  transcript: ["text/vtt", "text/plain"]
};

function normalizeMime(contentType) {
  return String(contentType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
}

function assertAllowedStreamUpload(kind, contentType, sizeBytes) {
  const k = String(kind || "").trim();
  const allowed = KIND_MIME[k];
  if (!allowed) {
    const err = new Error("invalid_upload_kind");
    err.code = "invalid_upload_kind";
    throw err;
  }
  const mime = normalizeMime(contentType);
  if (allowed.indexOf(mime) === -1) {
    const err = new Error("file_type_not_allowed");
    err.code = "file_type_not_allowed";
    err.message =
      k === "video"
        ? "Video practices need an MP4 file."
        : "That file type is not allowed for " +
          k +
          ". Use an allowed " +
          k +
          " format.";
    throw err;
  }
  const size = Number(sizeBytes);
  if (!Number.isFinite(size) || size <= 0) {
    const err = new Error("invalid_file_size");
    err.code = "invalid_file_size";
    throw err;
  }
  if (size > STREAM_MAX_BYTES) {
    const err = new Error("file_too_large");
    err.code = "file_too_large";
    err.message = "Files must be 50 MB or smaller.";
    throw err;
  }
  return { kind: k, contentType: mime, sizeBytes: size };
}

/**
 * Short-lived signed upload URL so the browser can PUT directly to the
 * private stream bucket (avoids Vercel request size limits).
 */
async function createStreamingSignedUploadUrl(db, storageKey, options) {
  await ensurePracticeBuckets(db);
  const key = assertKey(storageKey);
  const seconds = (options && options.expiresIn) || SIGNED_URL_SECONDS;
  const { data, error } = await db.storage.from(STREAM_BUCKET).createSignedUploadUrl(key);
  if (error) throw error;
  return {
    bucket: STREAM_BUCKET,
    key: key,
    path: data && data.path ? data.path : key,
    token: data && data.token ? data.token : null,
    upload_url: data && (data.signedUrl || data.signedURL) ? data.signedUrl || data.signedURL : null,
    expires_in: seconds
  };
}

/** Confirm an object exists in the stream bucket and return size/type when available. */
async function getStreamObjectInfo(db, storageKey) {
  const key = assertKey(storageKey);
  const parts = key.split("/");
  const filename = parts.pop();
  const folder = parts.join("/");
  const { data, error } = await db.storage.from(STREAM_BUCKET).list(folder || "", {
    search: filename,
    limit: 100
  });
  if (error) throw error;
  const row = (data || []).find(function (item) {
    return item && item.name === filename;
  });
  if (!row) return null;
  const meta = row.metadata || {};
  return {
    key: key,
    size: Number(meta.size != null ? meta.size : row.size) || null,
    contentType: normalizeMime(meta.mimetype || meta.contentType || "")
  };
}

const CAPTION_MAX_BYTES = 1024 * 1024;

/** Download a private stream object as UTF-8 text. Used for caption files only. */
async function downloadStreamText(db, storageKey) {
  const key = assertKey(storageKey);
  const { data, error } = await db.storage.from(STREAM_BUCKET).download(key);
  if (error) throw error;
  if (!data) return null;
  let text = "";
  if (typeof data.text === "function") {
    text = await data.text();
  } else if (Buffer.isBuffer(data)) {
    text = data.toString("utf8");
  } else {
    text = String(data);
  }
  if (Buffer.byteLength(text, "utf8") > CAPTION_MAX_BYTES) {
    const err = new Error("caption_too_large");
    err.code = "caption_too_large";
    throw err;
  }
  return text;
}

module.exports = {
  STREAM_BUCKET,
  MASTER_BUCKET,
  SIGNED_URL_SECONDS,
  PLAYBACK_MIN_SECONDS,
  PLAYBACK_MAX_SECONDS,
  PLAYBACK_MARGIN_SECONDS,
  playbackSignedTtl,
  STREAM_MAX_BYTES,
  STREAM_MIME,
  KIND_MIME,
  ensurePracticeBuckets,
  streamingKeyFor,
  masterKeyFor,
  uploadStreamObject,
  uploadMasterObject,
  createStreamingSignedUrl,
  createMasterSignedUrl,
  createStreamingSignedUploadUrl,
  getStreamObjectInfo,
  downloadStreamText,
  CAPTION_MAX_BYTES,
  assertAllowedStreamUpload,
  normalizeMime,
  removeStreamObjects,
  removeMasterObjects,
  isMediaReadyToPublish,
  isPracticeReadyToPublish,
  practiceContentType,
  isVttCaptionKey,
  isMp4VideoKey,
  streamingFileMatchesType,
  hasRequiredCaptions,
  isWebVttText,
  normalizeWebVttText,
  keyExtension
};
