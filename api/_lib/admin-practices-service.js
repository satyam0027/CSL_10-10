"use strict";

/**
 * Admin practices CMS (Part 6 Step 4).
 * Manages public.practices + public.practice_media only. No member player.
 */

const storage = require("./practice-media-storage");
const { writeAudit } = require("./audit");
const { hasPermission } = require("./roles");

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

function mediaSummary(media) {
  const row = media || null;
  const streaming = !!(row && row.streaming_file_key && String(row.streaming_file_key).trim());
  return {
    has_streaming: streaming,
    has_cover: !!(row && row.cover_image_key && String(row.cover_image_key).trim()),
    has_transcript: !!(row && row.transcript_key && String(row.transcript_key).trim()),
    rights_confirmed: !!(row && row.rights_confirmed),
    rights_note: row && row.rights_note ? String(row.rights_note) : null,
    reviewer: row && row.reviewer ? row.reviewer : null,
    reviewed_at: row && row.reviewed_at ? row.reviewed_at : null,
    approved_by: row && row.approved_by ? row.approved_by : null,
    content_version: row && row.content_version ? Number(row.content_version) : 1,
    media_ready: storage.isMediaReadyToPublish(row)
  };
}

function publicPracticeRow(practice, media, includeKeys) {
  const meta = practice.metadata && typeof practice.metadata === "object" ? practice.metadata : {};
  const summary = mediaSummary(media);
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
    metadata: Object.assign({}, existingMeta, { tags: tags })
  };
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
    const row = await store.updatePractice(id, parsed.fields);
    await auditAction(actor, "practice_edit", id, { slug: row.slug });
    const media = store.getPracticeMedia ? await store.getPracticeMedia(id) : null;
    return ok({ ok: true, practice: publicPracticeRow(row, media, true) });
  }

  function filenameForKind(kind, filename) {
    const raw = String(filename || "file").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80);
    if (kind === "audio") return raw || "audio.mp3";
    if (kind === "cover") return raw || "cover.jpg";
    return raw || "transcript.vtt";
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

    const media = (store.getPracticeMedia && (await store.getPracticeMedia(practiceId))) || {
      content_version: 1
    };
    let version = Number(media.content_version) || 1;
    const replacingAudio =
      checked.kind === "audio" && media.streaming_file_key && String(media.streaming_file_key).trim();
    if (replacingAudio) version += 1;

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
      replace: !!replacingAudio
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
      replace: !!replacingAudio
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
    const replacingAudio =
      checked.kind === "audio" && prevKey && String(prevKey).trim() && prevKey !== storageKey;

    const patch = {
      practice_id: practiceId,
      content_version: replacingAudio
        ? (Number(existing.content_version) || 1) + 1
        : Number((existing && existing.content_version) || (input && input.content_version) || 1)
    };
    if (checked.kind === "audio") {
      patch.streaming_file_key = storageKey;
      if (input && input.duration_seconds != null) {
        const dur = Number(input.duration_seconds);
        if (Number.isFinite(dur) && dur >= 0) {
          await store.updatePractice(practiceId, { duration_seconds: Math.round(dur) });
        }
      }
      // Replacing audio clears prior approval — staff must review again.
      if (replacingAudio) {
        patch.approved_by = null;
        patch.rights_confirmed = false;
      }
    } else if (checked.kind === "cover") {
      patch.cover_image_key = storageKey;
    } else if (checked.kind === "transcript") {
      patch.transcript_key = storageKey;
    }

    const media = await store.upsertPracticeMedia(Object.assign({}, existing || {}, patch));
    await auditAction(actor, replacingAudio ? "practice_audio_replace" : "practice_upload_confirm", practiceId, {
      kind: checked.kind,
      content_version: media.content_version,
      replaced: !!replacingAudio
    });

    const refreshed = await store.getPracticeById(practiceId);
    return ok({
      ok: true,
      practice: publicPracticeRow(refreshed, media, true),
      replaced: !!replacingAudio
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
    if (!media || !media.streaming_file_key || !String(media.streaming_file_key).trim()) {
      return deny(
        400,
        "streaming_required",
        "Upload the streaming audio before submitting for review."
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

    const missing = [];
    if (!media || !media.streaming_file_key || !String(media.streaming_file_key).trim()) {
      missing.push("streaming audio file");
    }
    if (!media || media.rights_confirmed !== true) {
      missing.push("rights confirmation");
    }
    if (!media || !media.approved_by) {
      // Set approved_by now if rights are confirmed and reviewer path allows publish perm.
      if (media && media.rights_confirmed === true) {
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
    if (missing.length) {
      return deny(
        400,
        "publish_blocked",
        "Cannot publish yet. Missing: " + missing.join("; ") + ".",
        { missing: missing, review_markers: markers }
      );
    }

    if (!storageApi.isMediaReadyToPublish(media)) {
      return deny(
        400,
        "publish_blocked",
        "Cannot publish yet. Streaming audio, rights confirmation and approval are all required."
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
    findReviewMarkers,
    mediaSummary,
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
