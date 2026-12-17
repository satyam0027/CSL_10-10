"use strict";

/**
 * Admin practices CMS (Part 6 Step 4).
 * Manages public.practices + public.practice_media only. No member player.
 */

const storage = require("./practice-media-storage");
const { writeAudit } = require("./audit");
const { hasPermission } = require("./roles");
const { DISCOMFORT_REASONS } = require("./practice-play-service");
const templates = require("./practice-template-fields");

const REVIEW_MARKER = "[REVIEW NEEDED]";
const ACCESS_LEVELS = { open: true, free_member: true };
const DIFFICULTIES = { beginner: true, intermediate: true, advanced: true };
const STATUSES = {
  draft: true,
  review: true,
  published: true,
  unpublished: true,
  archived: true
};

function deny(status, error, message, extra) {
  return {
    ok: false,
    status: status,
    body: Object.assign({ ok: false, error: error, message: message || undefined }, extra || {})
  };
}

function ok(body, status) {
  return { ok: true, status: status || 200, body: body };
}

function slugify(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function textHasReviewMarker(value) {
  return String(value || "").indexOf(REVIEW_MARKER) !== -1;
}

function findReviewMarkers(practice) {
  const missing = [];
  const fields = [
    ["title", practice.title],
    ["summary", practice.summary],
    ["preparation", practice.preparation],
    ["precautions", practice.precautions]
  ];
  const description =
    practice.description != null
      ? practice.description
      : practice.metadata && practice.metadata.description;
  fields.push(["description", description]);
  for (let i = 0; i < fields.length; i += 1) {
    if (textHasReviewMarker(fields[i][1])) missing.push(fields[i][0]);
  }
  return missing;
}

function mediaSummary(media, practice) {
  const row = media || null;
  const streaming = !!(row && row.streaming_file_key && String(row.streaming_file_key).trim());
  const transcriptKey = row && row.transcript_key ? String(row.transcript_key).trim() : "";
  return {
    has_streaming: streaming,
    has_cover: !!(row && row.cover_image_key && String(row.cover_image_key).trim()),
    has_transcript: !!transcriptKey,
    has_captions: storage.isVttCaptionKey(transcriptKey),
    rights_confirmed: !!(row && row.rights_confirmed),
    rights_note: row && row.rights_note ? String(row.rights_note) : null,
    reviewer: row && row.reviewer ? row.reviewer : null,
    reviewed_at: row && row.reviewed_at ? row.reviewed_at : null,
    approved_by: row && row.approved_by ? row.approved_by : null,
    content_version: row && row.content_version ? Number(row.content_version) : 1,
    streaming_file_bytes:
      row && row.streaming_file_bytes != null ? Number(row.streaming_file_bytes) : null,
    media_ready: storage.isPracticeReadyToPublish(practice, row)
  };
}

function contentTypeLocked(practice, media) {
  const streaming = !!(media && media.streaming_file_key && String(media.streaming_file_key).trim());
  const published =
    !!(practice && (practice.is_published || String(practice.publication_status || "") === "published"));
  return streaming || published;
}

function publishMediaGaps(practice, media) {
  const missing = [];
  const type = storage.practiceContentType(practice);
  const streaming = media && media.streaming_file_key && String(media.streaming_file_key).trim();
  if (!streaming) {
    missing.push(type === "video" ? "streaming MP4 file" : "streaming audio file");
    return missing;
  }
  if (type === "video") {
    if (!storage.isMp4VideoKey(media.streaming_file_key)) {
      missing.push("streaming MP4 file");
    }
    if (!storage.hasRequiredCaptions(practice, media)) {
      missing.push("caption file (.vtt)");
    }
  } else if (storage.isMp4VideoKey(media.streaming_file_key)) {
    missing.push("streaming audio file");
  }
  return missing;
}

function publicPracticeRow(practice, media, includeKeys) {
  const meta = practice.metadata && typeof practice.metadata === "object" ? practice.metadata : {};
  const summary = mediaSummary(media, practice);
  const row = {
    id: practice.id,
    slug: practice.slug,
    title: practice.title,
    summary: practice.summary || null,
    category: practice.category || null,
    language: practice.language || "en",
    difficulty: practice.difficulty || null,
    access_level: practice.access_level || "open",
    duration_seconds:
      practice.duration_seconds != null ? Number(practice.duration_seconds) : null,
    preparation: practice.preparation || null,
    precautions: practice.precautions || null,
    tags: Array.isArray(meta.tags) ? meta.tags.slice() : [],
    template: templates.normalizeTemplate(meta.template),
    instructor: templates.pickTemplateExtras(practice).instructor,
    equipment: templates.pickTemplateExtras(practice).equipment,
    modifications: templates.pickTemplateExtras(practice).modifications,
    evidence_note: templates.pickTemplateExtras(practice).evidence_note,
    content_type: storage.practiceContentType(practice),
    content_type_locked: contentTypeLocked(practice, media),
    publication_status: practice.publication_status || (practice.is_published ? "published" : "draft"),
    is_published: !!practice.is_published,
    publish_date: practice.publish_date || null,
    sort_order: practice.sort_order != null ? Number(practice.sort_order) : 0,
    updated_at: practice.updated_at || null,
    review_markers: findReviewMarkers(practice),
    media: summary
  };
  if (includeKeys && media) {
    row.media.streaming_file_key = media.streaming_file_key || null;
    row.media.cover_image_key = media.cover_image_key || null;
    row.media.transcript_key = media.transcript_key || null;
  }
  return row;
}

function parseTags(input) {
  if (Array.isArray(input)) {
    return input
      .map(function (t) {
        return String(t || "")
          .trim()
          .toLowerCase()
          .slice(0, 40);
      })
      .filter(Boolean)
      .slice(0, 24);
  }
  if (typeof input === "string") {
    return parseTags(
      input.split(/[,]+/).map(function (t) {
        return t.trim();
      })
    );
  }
  return [];
}

function sanitizePracticeFields(input, existing) {
  const title = String((input && input.title) || (existing && existing.title) || "")
    .trim()
    .slice(0, 160);
  if (!title) return { error: deny(400, "title_required", "Please enter a title.") };

  let slug = slugify((input && input.slug) || (existing && existing.slug) || title);
  if (!slug) return { error: deny(400, "slug_required", "Please enter a URL slug.") };

  const access = String(
    (input && input.access_level) || (existing && existing.access_level) || "free_member"
  ).trim();
  if (!ACCESS_LEVELS[access]) {
    return { error: deny(400, "invalid_access_level", "Access level must be open or free member.") };
  }

  let difficulty = input && input.difficulty != null ? String(input.difficulty).trim() : existing && existing.difficulty;
  if (difficulty === "") difficulty = null;
  if (difficulty && !DIFFICULTIES[difficulty]) {
    return { error: deny(400, "invalid_difficulty", "Difficulty must be beginner, intermediate or advanced.") };
  }

  const language = String((input && input.language) || (existing && existing.language) || "hi")
    .trim()
    .slice(0, 12);
  if (!language) return { error: deny(400, "language_required", "Please set a language code.") };

  let duration =
    input && input.duration_seconds != null
      ? Number(input.duration_seconds)
      : existing && existing.duration_seconds != null
        ? Number(existing.duration_seconds)
        : null;
  if (duration != null && (!Number.isFinite(duration) || duration < 0)) {
    return { error: deny(400, "invalid_duration", "Duration must be zero or a positive number of seconds.") };
  }

  const existingMeta =
    existing && existing.metadata && typeof existing.metadata === "object" ? existing.metadata : {};
  const tags =
    input && Object.prototype.hasOwnProperty.call(input, "tags")
      ? parseTags(input.tags)
      : Array.isArray(existingMeta.tags)
        ? existingMeta.tags
        : [];

  let rawType = String(existingMeta.content_type || "audio")
    .trim()
    .toLowerCase();
  if (input && input.media_kind != null) {
    rawType = String(input.media_kind).trim().toLowerCase();
  } else if (input && (input.content_type === "audio" || input.content_type === "video")) {
    rawType = String(input.content_type).trim().toLowerCase();
  }
  if (rawType !== "audio" && rawType !== "video") {
    return { error: deny(400, "invalid_content_type", "Content type must be audio or video.") };
  }

  const fields = {
    title: title,
    slug: slug,
    summary:
      input && Object.prototype.hasOwnProperty.call(input, "summary")
        ? String(input.summary || "").trim().slice(0, 2000) || null
        : existing
          ? existing.summary
          : null,
    category:
      input && Object.prototype.hasOwnProperty.call(input, "category")
        ? String(input.category || "").trim().slice(0, 80) || null
        : existing
          ? existing.category
          : null,
    language: language,
    difficulty: difficulty || null,
    access_level: access,
    duration_seconds: duration,
    preparation:
      input && Object.prototype.hasOwnProperty.call(input, "preparation")
        ? String(input.preparation || "").trim().slice(0, 4000) || null
        : existing
          ? existing.preparation
          : null,
    precautions:
      input && Object.prototype.hasOwnProperty.call(input, "precautions")
        ? String(input.precautions || "").trim().slice(0, 4000) || null
        : existing
          ? existing.precautions
          : null,
    metadata: templates.mergeTemplateMetadata(
      Object.assign({}, existingMeta, { tags: tags, content_type: rawType }),
      input || {}
    )
  };
  if (!templates.categoryAllowed(fields.metadata.template, fields.category)) {
    return {
      error: deny(
        400,
        "invalid_category",
        "Choose an Ayurveda category from the list."
      )
    };
  }
  return { fields: fields };
}

function createAdminPracticesService(deps) {
  const store = deps.store;
  const storageDb = deps.storageDb || null;
  const storageApi = deps.storage || storage;
  const audit = deps.writeAudit || writeAudit;
  const nowFn = deps.now || function () {
    return new Date();
  };

  async function auditAction(actor, action, practiceId, details) {
    await audit(store, {
      actor_user_id: actor && actor.user && actor.user.id,
      action: action,
      resource_type: "practice",
      resource_id: practiceId || null,
      details: details || {}
    });
  }

  async function listDiscomfortReports() {
    const rows = store.listPracticeDiscomfortReports
      ? await store.listPracticeDiscomfortReports({ limit: 100 })
      : [];
    const newCount = store.countNewPracticeDiscomfortReports
      ? await store.countNewPracticeDiscomfortReports()
      : rows.filter(function (row) {
          return row.status === "new";
        }).length;
    const reports = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const practice = store.getPracticeById ? await store.getPracticeById(row.practice_id) : null;
      const item = {
        id: row.id,
        practice_title: (practice && practice.title) || "",
        practice_slug: (practice && practice.slug) || "",
        reason_code: row.reason_code,
        reason_label: DISCOMFORT_REASONS[row.reason_code] || row.reason_code,
        note: row.note || null,
        contact_ok: !!row.contact_ok,
        status: row.status,
        created_at: row.created_at,
        reviewed_at: row.reviewed_at || null
      };
      if (row.contact_ok && row.user_id && store.findUserById) {
        const member = await store.findUserById(row.user_id);
        item.member = member
          ? { display_id: member.display_id || null }
          : { display_id: null };
      }
      reports.push(item);
    }
    return ok({
      ok: true,
      new_count: newCount,
      reports: reports
    });
  }

  async function markDiscomfortReviewed(actor, reportId) {
    const id = String(reportId || "").trim();
    if (!id) return deny(400, "validation", "Choose a report to mark reviewed.");
    if (!store.getPracticeDiscomfortReport || !store.markPracticeDiscomfortReviewed) {
      return deny(502, "store_unavailable", "Reports are not available.");
    }
    const existing = await store.getPracticeDiscomfortReport(id);
    if (!existing) return deny(404, "not_found", "That report is not available.");
    const reviewedAt = nowFn().toISOString();
    const reviewerId = actor && actor.user && actor.user.id;
    const saved = await store.markPracticeDiscomfortReviewed(id, reviewerId, reviewedAt);
    await audit(store, {
      actor_user_id: reviewerId || null,
      action: "discomfort_reviewed",
      resource_type: "practice_discomfort_report",
      resource_id: id,
      details: { practice_id: existing.practice_id, status: "reviewed" }
    });
    return ok({
      ok: true,
      report: {
        id: saved.id,
        status: saved.status,
        reviewed_at: saved.reviewed_at
      }
    });
  }

  async function listPractices() {
    const practices = store.listPracticesAdmin
      ? await store.listPracticesAdmin({ limit: 200 })
      : store.listPublishedPractices
        ? await store.listPublishedPractices(200)
        : [];
    const out = [];
    for (let i = 0; i < practices.length; i += 1) {
      const p = practices[i];
      const media = store.getPracticeMedia ? await store.getPracticeMedia(p.id) : null;
      out.push(publicPracticeRow(p, media, false));
    }
    return ok({ ok: true, practices: out });
  }

  async function getPractice(practiceId) {
    const id = String(practiceId || "").trim();
    if (!id) return deny(400, "practice_required", "Practice id is required.");
    const practice = await store.getPracticeById(id);
    if (!practice) return deny(404, "not_found", "That practice was not found.");
    const media = store.getPracticeMedia ? await store.getPracticeMedia(id) : null;
    return ok({ ok: true, practice: publicPracticeRow(practice, media, true) });
  }

  async function createPractice(actor, input) {
    const parsed = sanitizePracticeFields(input, null);
    if (parsed.error) return parsed.error;
    const existing = await store.getPracticeBySlug(parsed.fields.slug);
    if (existing) {
      return deny(409, "slug_taken", "That slug is already in use. Choose another.");
    }
    const row = await store.createPractice(
      Object.assign({}, parsed.fields, {
        publication_status: "draft",
        is_published: false,
        publish_date: null,
        sort_order: Number.isFinite(Number(input && input.sort_order))
          ? Number(input.sort_order)
          : 0
      })
    );
    await auditAction(actor, "practice_create", row.id, { slug: row.slug });
    const media = store.getPracticeMedia ? await store.getPracticeMedia(row.id) : null;
    return ok({ ok: true, practice: publicPracticeRow(row, media, true) }, 201);
  }

  async function updatePractice(actor, practiceId, input) {
    const id = String(practiceId || "").trim();
    const existing = await store.getPracticeById(id);
    if (!existing) return deny(404, "not_found", "That practice was not found.");
    const status = existing.publication_status || (existing.is_published ? "published" : "draft");
    if (status === "archived") {
      return deny(400, "archived", "Archived practices cannot be edited. Unarchive is not available in this step.");
    }
    const parsed = sanitizePracticeFields(input, existing);
    if (parsed.error) return parsed.error;
    if (parsed.fields.slug !== existing.slug) {
      const clash = await store.getPracticeBySlug(parsed.fields.slug);
      if (clash && clash.id !== existing.id) {
        return deny(409, "slug_taken", "That slug is already in use. Choose another.");
      }
    }
    const media = store.getPracticeMedia ? await store.getPracticeMedia(id) : null;
    const nextType = storage.practiceContentType({ metadata: parsed.fields.metadata });
    const prevType = storage.practiceContentType(existing);
    if (contentTypeLocked(existing, media) && nextType !== prevType) {
      return deny(
        400,
        "content_type_locked",
        "Content type cannot be changed after a file is uploaded. Create a new practice instead."
      );
    }
    const row = await store.updatePractice(id, parsed.fields);
    await auditAction(actor, "practice_edit", id, { slug: row.slug });
    const refreshedMedia = store.getPracticeMedia ? await store.getPracticeMedia(id) : media;
    return ok({ ok: true, practice: publicPracticeRow(row, refreshedMedia, true) });
  }

  function filenameForKind(kind, filename) {
    const raw = String(filename || "file").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80);
    if (kind === "audio") return raw || "audio.mp3";
    if (kind === "video") return raw || "video.mp4";
    if (kind === "cover") return raw || "cover.jpg";
    return raw || "transcript.vtt";
  }

  function isStreamingKind(kind) {
    return kind === "audio" || kind === "video";
  }

  function uploadKindAllowed(practice, kind, filename) {
    const type = storage.practiceContentType(practice);
    if (kind === "audio" && type !== "audio") {
      return deny(
        400,
        "content_type_mismatch",
        "This practice is set to video. Upload an MP4 streaming file."
      );
    }
    if (kind === "video" && type !== "video") {
      return deny(
        400,
        "content_type_mismatch",
        "This practice is set to audio. Upload an audio streaming file."
      );
    }
    if (kind === "transcript" && type === "video") {
      const name = String(filename || "").toLowerCase();
      if (name && !name.endsWith(".vtt")) {
        return deny(400, "captions_required", "Video practices need a .vtt caption file.");
      }
    }
    return null;
  }

  async function createUploadUrl(actor, input) {
    if (!storageDb && !deps.createUploadUrl) {
      return deny(503, "storage_unavailable", "Storage is not configured on this environment.");
    }
    const practiceId = String((input && input.practice_id) || "").trim();
    const practice = await store.getPracticeById(practiceId);
    if (!practice) return deny(404, "not_found", "That practice was not found.");

    let checked;
    try {
      checked = storageApi.assertAllowedStreamUpload(
        input && input.kind,
        input && input.content_type,
        input && input.size_bytes
      );
    } catch (err) {
      return deny(400, err.code || "invalid_upload", err.message || "Upload request is not valid.");
    }

    const kindDenied = uploadKindAllowed(practice, checked.kind, input && input.filename);
    if (kindDenied) return kindDenied;

    const media = (store.getPracticeMedia && (await store.getPracticeMedia(practiceId))) || {
      content_version: 1
    };
    let version = Number(media.content_version) || 1;
    const replacingStream =
      isStreamingKind(checked.kind) &&
      media.streaming_file_key &&
      String(media.streaming_file_key).trim();
    if (replacingStream) version += 1;

    const key = storageApi.streamingKeyFor(
      practiceId,
      version,
      filenameForKind(checked.kind, input && input.filename)
    );

    let signed;
    if (deps.createUploadUrl) {
      signed = await deps.createUploadUrl(key, checked);
    } else {
      signed = await storageApi.createStreamingSignedUploadUrl(storageDb, key, {});
    }
    if (!signed || !signed.upload_url) {
      return deny(502, "upload_url_failed", "Could not create an upload link. Try again.");
    }

    await auditAction(actor, "practice_upload_url", practiceId, {
      kind: checked.kind,
      content_version: version,
      replace: !!replacingStream
    });

    return ok({
      ok: true,
      kind: checked.kind,
      practice_id: practiceId,
      storage_key: signed.key || key,
      upload_url: signed.upload_url,
      token: signed.token || null,
      expires_in: signed.expires_in || storageApi.SIGNED_URL_SECONDS,
      content_version: version,
      replace: !!replacingStream
    });
  }

  async function confirmUpload(actor, input) {
    const practiceId = String((input && input.practice_id) || "").trim();
    const storageKey = String((input && input.storage_key) || "").trim();
    const practice = await store.getPracticeById(practiceId);
    if (!practice) return deny(404, "not_found", "That practice was not found.");

    let checked;
    try {
      checked = storageApi.assertAllowedStreamUpload(
        input && input.kind,
        input && input.content_type,
        input && input.size_bytes
      );
    } catch (err) {
      return deny(400, err.code || "invalid_upload", err.message || "Upload confirmation is not valid.");
    }

    const kindDenied = uploadKindAllowed(practice, checked.kind, storageKey);
    if (kindDenied) return kindDenied;
    if (
      checked.kind === "transcript" &&
      storage.practiceContentType(practice) === "video" &&
      checked.contentType !== "text/vtt"
    ) {
      return deny(400, "captions_required", "Video practices need a .vtt caption file.");
    }
    if (checked.kind === "video" && !storage.isMp4VideoKey(storageKey)) {
      return deny(400, "file_type_not_allowed", "Video practices need an MP4 file.");
    }

    let info = null;
    if (deps.getObjectInfo) {
      info = await deps.getObjectInfo(storageKey);
    } else if (storageDb) {
      info = await storageApi.getStreamObjectInfo(storageDb, storageKey);
    } else {
      return deny(503, "storage_unavailable", "Storage is not configured on this environment.");
    }

    if (!info) {
      return deny(400, "object_missing", "The uploaded file was not found in storage. Upload again.");
    }
    if (info.size != null && info.size > storageApi.STREAM_MAX_BYTES) {
      return deny(400, "file_too_large", "Files must be 50 MB or smaller.");
    }
    if (info.size != null && Number(input.size_bytes) && info.size > Number(input.size_bytes) + 1024) {
      return deny(400, "file_size_mismatch", "The stored file is larger than expected.");
    }
    if (info.contentType && KIND_MISMATCH(checked.contentType, info.contentType)) {
      return deny(400, "file_type_not_allowed", "The stored file type is not allowed.");
    }

    const existing = (store.getPracticeMedia && (await store.getPracticeMedia(practiceId))) || null;
    const prevKey = existing && existing.streaming_file_key;
    const replacingStream =
      isStreamingKind(checked.kind) && prevKey && String(prevKey).trim() && prevKey !== storageKey;

    const patch = {
      practice_id: practiceId,
      content_version: replacingStream
        ? (Number(existing.content_version) || 1) + 1
        : Number((existing && existing.content_version) || (input && input.content_version) || 1)
    };
    if (isStreamingKind(checked.kind)) {
      patch.streaming_file_key = storageKey;
      const storedBytes =
        info.size != null && Number.isFinite(Number(info.size))
          ? Math.round(Number(info.size))
          : Math.round(Number(checked.sizeBytes));
      patch.streaming_file_bytes = storedBytes >= 0 ? storedBytes : null;
      if (input && input.duration_seconds != null) {
        const dur = Number(input.duration_seconds);
        if (Number.isFinite(dur) && dur >= 0) {
          await store.updatePractice(practiceId, { duration_seconds: Math.round(dur) });
        }
      }
      // Replacing the streaming file clears prior approval — staff must review again.
      if (replacingStream) {
        patch.approved_by = null;
        patch.rights_confirmed = false;
      }
    } else if (checked.kind === "cover") {
      patch.cover_image_key = storageKey;
    } else if (checked.kind === "transcript") {
      patch.transcript_key = storageKey;
    }

    const media = await store.upsertPracticeMedia(Object.assign({}, existing || {}, patch));
    await auditAction(
      actor,
      replacingStream ? "practice_audio_replace" : "practice_upload_confirm",
      practiceId,
      {
        kind: checked.kind,
        content_version: media.content_version,
        replaced: !!replacingStream
      }
    );

    const refreshed = await store.getPracticeById(practiceId);
    return ok({
      ok: true,
      practice: publicPracticeRow(refreshed, media, true),
      replaced: !!replacingStream
    });
  }

  function KIND_MISMATCH(expected, actual) {
    const a = storageApi.normalizeMime(actual);
    const e = storageApi.normalizeMime(expected);
    if (!a || !e) return false;
    return a !== e;
  }

  async function submitForReview(actor, practiceId) {
    const id = String(practiceId || "").trim();
    const practice = await store.getPracticeById(id);
    if (!practice) return deny(404, "not_found", "That practice was not found.");
    const status = practice.publication_status || "draft";
    if (status !== "draft" && status !== "unpublished") {
      return deny(
        400,
        "invalid_status",
        "Only draft or unpublished practices can be submitted for review."
      );
    }
    const media = store.getPracticeMedia ? await store.getPracticeMedia(id) : null;
    const gaps = publishMediaGaps(practice, media);
    if (gaps.length) {
      return deny(400, "streaming_required", "Upload the required media before submitting for review: " + gaps.join("; ") + ".");
    }
    if (templates.precautionsMissing(practice)) {
      return deny(
        400,
        "precautions_required",
        "Yoga and Ayurveda practices need precautions before they can be submitted for review."
      );
    }
    const row = await store.updatePractice(id, { publication_status: "review" });
    await auditAction(actor, "practice_submit_review", id, {});
    return ok({ ok: true, practice: publicPracticeRow(row, media, true) });
  }

  async function recordReview(actor, practiceId, input) {
    const id = String(practiceId || "").trim();
    const practice = await store.getPracticeById(id);
    if (!practice) return deny(404, "not_found", "That practice was not found.");
    const media = store.getPracticeMedia ? await store.getPracticeMedia(id) : null;
    if (!media) {
      return deny(400, "media_required", "Upload media before recording a review.");
    }
    const rightsConfirmed = !!(input && (input.rights_confirmed === true || input.rights_confirmed === "true"));
    const rightsNote =
      input && input.rights_note != null
        ? String(input.rights_note).trim().slice(0, 2000) || null
        : media.rights_note || null;
    const stamp = nowFn().toISOString();
    const updated = await store.upsertPracticeMedia(
      Object.assign({}, media, {
        practice_id: id,
        reviewer: actor.user.id,
        reviewed_at: stamp,
        rights_confirmed: rightsConfirmed,
        rights_note: rightsNote,
        // Review without approval clears approved_by if rights are not confirmed.
        approved_by: rightsConfirmed ? media.approved_by : null
      })
    );
    await auditAction(actor, "practice_review", id, {
      rights_confirmed: rightsConfirmed
    });
    return ok({ ok: true, practice: publicPracticeRow(practice, updated, true) });
  }

  async function publish(actor, practiceId) {
    const id = String(practiceId || "").trim();
    const practice = await store.getPracticeById(id);
    if (!practice) return deny(404, "not_found", "That practice was not found.");
    let media = store.getPracticeMedia ? await store.getPracticeMedia(id) : null;

    const missing = publishMediaGaps(practice, media);
    if (!media || media.rights_confirmed !== true) {
      missing.push("rights confirmation");
    }
    if (!media || !media.approved_by) {
      // Set approved_by now if rights are confirmed, media gaps are clear, and publish is allowed.
      if (media && media.rights_confirmed === true && publishMediaGaps(practice, media).length === 0) {
        media = await store.upsertPracticeMedia(
          Object.assign({}, media, {
            practice_id: id,
            approved_by: actor.user.id,
            reviewer: media.reviewer || actor.user.id,
            reviewed_at: media.reviewed_at || nowFn().toISOString()
          })
        );
      } else {
        missing.push("approval");
      }
    }
    const markers = findReviewMarkers(practice);
    if (markers.length) {
      missing.push(
        "review text still marked [REVIEW NEEDED] in: " + markers.join(", ")
      );
    }
    if (templates.precautionsMissing(practice)) {
      missing.push("precautions");
    }
    if (missing.length) {
      return deny(
        400,
        "publish_blocked",
        "Cannot publish yet. Missing: " + missing.join("; ") + ".",
        { missing: missing, review_markers: markers }
      );
    }

    if (!storageApi.isPracticeReadyToPublish(practice, media)) {
      return deny(
        400,
        "publish_blocked",
        "Cannot publish yet. The streaming file, required captions, rights confirmation and approval are all required."
      );
    }

    let row;
    try {
      row = await store.updatePractice(id, {
        publication_status: "published",
        is_published: true,
        publish_date: practice.publish_date || nowFn().toISOString()
      });
    } catch (err) {
      return deny(
        400,
        "publish_blocked",
        err && err.message
          ? String(err.message)
          : "The database blocked publish. Check media readiness."
      );
    }
    await auditAction(actor, "practice_publish", id, {});
    return ok({ ok: true, practice: publicPracticeRow(row, media, true) });
  }

  async function unpublish(actor, practiceId) {
    const id = String(practiceId || "").trim();
    const practice = await store.getPracticeById(id);
    if (!practice) return deny(404, "not_found", "That practice was not found.");
    const status = practice.publication_status || (practice.is_published ? "published" : "draft");
    if (status !== "published") {
      return deny(400, "not_published", "Only a published practice can be unpublished.");
    }
    const row = await store.updatePractice(id, {
      publication_status: "unpublished",
      is_published: false
    });
    await auditAction(actor, "practice_unpublish", id, {});
    const media = store.getPracticeMedia ? await store.getPracticeMedia(id) : null;
    return ok({ ok: true, practice: publicPracticeRow(row, media, true) });
  }

  async function archive(actor, practiceId) {
    const id = String(practiceId || "").trim();
    const practice = await store.getPracticeById(id);
    if (!practice) return deny(404, "not_found", "That practice was not found.");
    // Never delete; archive from any non-archived status including published.
    const row = await store.updatePractice(id, {
      publication_status: "archived",
      is_published: false
    });
    await auditAction(actor, "practice_archive", id, {});
    const media = store.getPracticeMedia ? await store.getPracticeMedia(id) : null;
    return ok({ ok: true, practice: publicPracticeRow(row, media, true) });
  }

  async function setFeaturedDay(actor, input) {
    const scheduleDate = String((input && input.schedule_date) || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduleDate)) {
      return deny(400, "invalid_date", "Use a calendar date like 2026-12-15.");
    }
    const practiceId = String((input && input.practice_id) || "").trim();
    const practice = await store.getPracticeById(practiceId);
    if (!practice) return deny(404, "not_found", "That practice was not found.");
    const status = practice.publication_status || (practice.is_published ? "published" : "draft");
    if (status !== "published" && !practice.is_published) {
      return deny(
        400,
        "not_published",
        "Today’s Practice can only use a published practice."
      );
    }
    const row = await store.upsertFeaturedSchedule({
      schedule_date: scheduleDate,
      practice_id: practiceId,
      learning_item_id: input.learning_item_id || null,
      headline: input.headline ? String(input.headline).trim().slice(0, 200) : null,
      sort_order: Number.isFinite(Number(input.sort_order)) ? Number(input.sort_order) : 0,
      is_published: true,
      metadata: Object.assign({}, input.metadata || {}, { admin_practices: true })
    });
    await auditAction(actor, "practice_featured_schedule", practiceId, {
      schedule_date: scheduleDate
    });
    return ok({ ok: true, featured: row });
  }

  async function listFeatured() {
    const rows = store.listFeaturedSchedule
      ? await store.listFeaturedSchedule({
          from_date: nowFn().toISOString().slice(0, 10),
          limit: 21
        })
      : [];
    return ok({ ok: true, featured: rows || [] });
  }

  return {
    listPractices,
    getPractice,
    createPractice,
    updatePractice,
    createUploadUrl,
    confirmUpload,
    submitForReview,
    recordReview,
    publish,
    unpublish,
    archive,
    setFeaturedDay,
    listFeatured,
    listDiscomfortReports,
    markDiscomfortReviewed,
    findReviewMarkers,
    mediaSummary,
    publishMediaGaps,
    REVIEW_MARKER,
    STATUSES,
    hasPermission
  };
}

module.exports = {
  createAdminPracticesService,
  findReviewMarkers: function (practice) {
    return findReviewMarkers(practice);
  },
  REVIEW_MARKER
};
