"use strict";

/**
 * Secure practice playback (Part 6 Step 5).
 *
 * Signed-in members receive a short-lived streaming link. Storage keys,
 * bucket names and master files never leave this module. Unpublished,
 * draft, archived and unknown slugs share one 404.
 */

const crypto = require("crypto");
const { access } = require("./access");
const { buildMemberAccessContext } = require("./member-access-context");
const storage = require("./practice-media-storage");
const { createActivityService } = require("./activity-service");
const { createRateLimiter } = require("./rate-limit");
const safetyNote = require("../../js/practice-safety-note");
const { publicTemplateFields } = require("./practice-template-fields");

const DISCOMFORT_REASONS = {
  pain_physical: "Pain or physical discomfort",
  dizziness_breath: "Dizziness or breathing difficulty",
  emotional_distress: "Emotional distress",
  felt_unsuitable: "Practice felt unsuitable",
  player_technical: "Player or technical problem",
  other: "Other"
};
const URGENT_REASONS = {
  pain_physical: true,
  dizziness_breath: true,
  emotional_distress: true
};

const PLAY_EVENTS = {
  practice_open: true,
  practice_play: true,
  practice_pause: true,
  practice_complete: true
};

const NOT_FOUND = {
  ok: false,
  error: "not_found",
  message: "This practice is not available."
};

const NOT_AVAILABLE = {
  ok: false,
  error: "not_available",
  message: "This practice is not available."
};

const LINK_FAILED = {
  ok: false,
  error: "link_failed",
  message: "The listening link could not be created. Please try again."
};

const CAPTION_FAIL_STATUS = {
  not_published: 404,
  no_access: 403,
  no_caption_key: 404,
  storage_error: 502,
  not_webvtt: 404,
  too_large: 502
};

function logCaptionFailure(reasonCode) {
  console.error("[csl-captions] failed", reasonCode);
}

function captionFailure(reasonCode) {
  const code = CAPTION_FAIL_STATUS[reasonCode] ? reasonCode : "storage_error";
  return {
    ok: false,
    status: CAPTION_FAIL_STATUS[code],
    body: {
      ok: false,
      error: code,
      message: "Captions are not available."
    }
  };
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;

function createRefreshLimiters() {
  return {
    window: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 12 }),
    minute: createRateLimiter({ windowMs: 60 * 1000, max: 3 })
  };
}

const defaultRefreshLimiters = createRefreshLimiters();

function normalizeSlug(raw) {
  const slug = String(raw || "")
    .trim()
    .toLowerCase();
  if (!slug || slug.length > 80 || !SLUG_RE.test(slug)) return "";
  return slug;
}

function practiceAnonId(env, userId) {
  const secret = env && env.sessionSecret ? String(env.sessionSecret) : "";
  if (!secret || !userId) return null;
  const key = crypto.createHmac("sha256", secret).update("practice-analytics-v1").digest();
  return crypto.createHmac("sha256", key).update(String(userId)).digest("hex").slice(0, 32);
}

function isPublishedWithStream(practice, media) {
  if (!practice) return false;
  if (String(practice.publication_status || "") !== "published") return false;
  const key = media && media.streaming_file_key != null ? String(media.streaming_file_key).trim() : "";
  return !!key;
}

function publicPlayBody(fields) {
  return {
    ok: true,
    slug: fields.slug,
    title: fields.title,
    category: fields.category,
    language: fields.language,
    duration_seconds: fields.duration_seconds,
    preparation: fields.preparation,
    precautions: fields.precautions,
    template: fields.template,
    instructor: fields.instructor,
    equipment: fields.equipment,
    modifications: fields.modifications,
    evidence_note: fields.evidence_note,
    ayurveda_line: fields.ayurveda_line,
    play_url: fields.play_url,
    expires_in: fields.expires_in,
    media_kind: fields.media_kind,
    captions_url: fields.captions_url,
    resume_position_seconds: fields.resume_position_seconds,
    playback_seconds: fields.playback_seconds,
    completed: fields.completed,
    saved: fields.saved,
    completion_percent: fields.completion_percent
  };
}

function createPracticePlayService(deps) {
  const store = deps.store;
  const env = deps.env || {};
  const signStream = deps.signStream;
  const downloadCaptions = deps.downloadCaptions;
  const refreshLimiters = deps.refreshLimiters || defaultRefreshLimiters;
  const activity = createActivityService({ store: store });

  async function recordAnalytics(userId, practiceId, eventName) {
    if (!PLAY_EVENTS[eventName]) return false;
    if (!store.insertPracticeAnalyticsEvent) return false;
    const anonId = practiceAnonId(env, userId);
    if (!anonId || !practiceId) return false;
    try {
      await store.insertPracticeAnalyticsEvent({
        event_name: eventName,
        practice_id: practiceId,
        anon_id: anonId
      });
      return true;
    } catch (_err) {
      return false;
    }
  }

  async function loadPublishedPractice(slug) {
    if (!store.getPracticeBySlug) return null;
    const practice = await store.getPracticeBySlug(slug);
    if (!practice) return null;
    const media = store.getPracticeMedia ? await store.getPracticeMedia(practice.id) : null;
    if (!isPublishedWithStream(practice, media)) return null;
    return { practice: practice, media: media };
  }

  async function memberMayListen(user, practice) {
    const member = await buildMemberAccessContext(store, user);
    const decision = access(member, {
      id: practice.id,
      slug: practice.slug,
      access_level: practice.access_level || "free_member",
      product_sku:
        practice.product_sku ||
        (practice.metadata && practice.metadata.product_sku) ||
        null
    });
    return decision;
  }

  async function issueLink(user, rawSlug, opts) {
    const options = opts || {};
    const slug = normalizeSlug(rawSlug);
    if (!slug) {
      return { ok: false, status: 404, body: NOT_FOUND };
    }

    if (options.refresh) {
      const minute = refreshLimiters.minute.hit("play-refresh-min:" + user.id);
      const windowHit = refreshLimiters.window.hit("play-refresh:" + user.id);
      if (minute.limited || windowHit.limited) {
        const retry = Math.max(minute.retryAfterSeconds || 1, windowHit.retryAfterSeconds || 1);
        return {
          ok: false,
          status: 429,
          body: {
            ok: false,
            error: "rate_limited",
            message: "Please wait a moment before requesting a new listening link.",
            retry_after_seconds: retry
          }
        };
      }
    }

    const loaded = await loadPublishedPractice(slug);
    if (!loaded) {
      return { ok: false, status: 404, body: NOT_FOUND };
    }

    const decision = await memberMayListen(user, loaded.practice);
    if (!decision.allowed) {
      return { ok: false, status: 403, body: NOT_AVAILABLE };
    }

    const duration = Math.max(0, Math.floor(Number(loaded.practice.duration_seconds) || 0));
    const expiresIn = storage.playbackSignedTtl(duration);
    let signed;
    try {
      signed = await signStream(loaded.media.streaming_file_key, expiresIn);
    } catch (_err) {
      return { ok: false, status: 502, body: LINK_FAILED };
    }
    const playUrl = signed && signed.url ? String(signed.url) : "";
    if (!playUrl) {
      return { ok: false, status: 502, body: LINK_FAILED };
    }

    const mediaKind = storage.practiceContentType(loaded.practice);
    const captionKey =
      loaded.media && loaded.media.transcript_key ? String(loaded.media.transcript_key).trim() : "";
    const captionsUrl =
      storage.isVttCaptionKey(captionKey)
        ? "/api/member/practice-play?slug=" + encodeURIComponent(slug) + "&captions=1"
        : null;

    const state = await activity.getPracticeState(user.id, slug);
    if (!options.refresh) {
      await recordAnalytics(user.id, loaded.practice.id, "practice_open");
    }

    return {
      ok: true,
      status: 200,
      body: publicPlayBody({
        slug: loaded.practice.slug,
        title: loaded.practice.title || "",
        category: loaded.practice.category || "",
        language: loaded.practice.language || "hi",
        duration_seconds: duration,
        preparation: loaded.practice.preparation || "",
        precautions: loaded.practice.precautions || "",
        ...publicTemplateFields(loaded.practice),
        play_url: playUrl,
        expires_in: signed.expires_in || expiresIn,
        media_kind: mediaKind,
        captions_url: captionsUrl,
        resume_position_seconds:
          state.progress && state.progress.position_seconds
            ? Math.max(0, Math.floor(Number(state.progress.position_seconds) || 0))
            : 0,
        playback_seconds:
          state.progress && state.progress.playback_seconds
            ? Math.max(0, Math.floor(Number(state.progress.playback_seconds) || 0))
            : 0,
        completed: !!(state.progress && state.progress.completed),
        saved: !!state.saved,
        completion_percent: state.completion_percent
      })
    };
  }

  async function recordClientEvent(user, rawSlug, eventName) {
    const slug = normalizeSlug(rawSlug);
    const name = String(eventName || "").trim();
    if (!slug || !PLAY_EVENTS[name] || name === "practice_open") {
      return {
        ok: false,
        status: 422,
        body: {
          ok: false,
          error: "validation",
          fields: ["event_name"],
          allowed: ["practice_play", "practice_pause", "practice_complete"]
        }
      };
    }
    const loaded = await loadPublishedPractice(slug);
    if (!loaded) {
      return { ok: false, status: 404, body: NOT_FOUND };
    }
    const decision = await memberMayListen(user, loaded.practice);
    if (!decision.allowed) {
      return { ok: false, status: 403, body: NOT_AVAILABLE };
    }
    await recordAnalytics(user.id, loaded.practice.id, name);
    return { ok: true, status: 200, body: { ok: true } };
  }

  async function issueCaptions(user, rawSlug) {
    const slug = normalizeSlug(rawSlug);
    if (!slug) {
      return captionFailure("not_published");
    }
    const loaded = await loadPublishedPractice(slug);
    if (!loaded) {
      return captionFailure("not_published");
    }
    const decision = await memberMayListen(user, loaded.practice);
    if (!decision.allowed) {
      return captionFailure("no_access");
    }
    const captionKey =
      loaded.media && loaded.media.transcript_key ? String(loaded.media.transcript_key).trim() : "";
    if (!storage.isVttCaptionKey(captionKey)) {
      return captionFailure("no_caption_key");
    }
    if (typeof downloadCaptions !== "function") {
      return captionFailure("storage_error");
    }
    let text;
    try {
      text = await downloadCaptions(captionKey);
    } catch (err) {
      if (err && (err.code === "caption_too_large" || err.message === "caption_too_large")) {
        return captionFailure("too_large");
      }
      return captionFailure("storage_error");
    }
    if (text != null && Buffer.byteLength(String(text), "utf8") > storage.CAPTION_MAX_BYTES) {
      return captionFailure("too_large");
    }
    const trimmed = storage.normalizeWebVttText(text);
    if (!storage.isWebVttText(trimmed)) {
      return captionFailure("not_webvtt");
    }
    return { ok: true, status: 200, text: trimmed };
  }

  async function recordDiscomfort(user, rawSlug, input) {
    const slug = normalizeSlug(rawSlug);
    if (!slug) {
      return { ok: false, status: 404, body: NOT_FOUND };
    }
    const loaded = await loadPublishedPractice(slug);
    if (!loaded) {
      return { ok: false, status: 404, body: NOT_FOUND };
    }
    const decision = await memberMayListen(user, loaded.practice);
    if (!decision.allowed) {
      return { ok: false, status: 403, body: NOT_AVAILABLE };
    }

    const reason = String((input && input.reason_code) || "")
      .trim()
      .toLowerCase();
    if (!DISCOMFORT_REASONS[reason]) {
      return {
        ok: false,
        status: 422,
        body: {
          ok: false,
          error: "validation",
          fields: ["reason_code"],
          allowed: Object.keys(DISCOMFORT_REASONS)
        }
      };
    }

    let note = input && input.note != null ? String(input.note).trim() : "";
    if (note.length > 280) note = note.slice(0, 280);
    if (!note) note = null;

    const contactOk = !!(input && (input.contact_ok === true || input.contact_ok === "true"));
    const mediaVersion =
      loaded.media && loaded.media.content_version != null
        ? Math.max(1, Math.floor(Number(loaded.media.content_version) || 1))
        : 1;

    if (!store.insertPracticeDiscomfortReport) {
      return {
        ok: false,
        status: 502,
        body: { ok: false, error: "store_unavailable", message: "The report could not be saved." }
      };
    }

    await store.insertPracticeDiscomfortReport({
      practice_id: loaded.practice.id,
      content_version: mediaVersion,
      reason_code: reason,
      note: note,
      contact_ok: contactOk,
      user_id: contactOk ? user.id : null
    });

    let message = "Thank you. Your report has been received.";
    if (URGENT_REASONS[reason]) {
      message += " " + safetyNote.URGENT_HELP.en;
    }
    return {
      ok: true,
      status: 200,
      body: { ok: true, message: message }
    };
  }

  return {
    issueLink: issueLink,
    issueCaptions: issueCaptions,
    recordClientEvent: recordClientEvent,
    recordDiscomfort: recordDiscomfort,
    practiceAnonId: practiceAnonId,
    normalizeSlug: normalizeSlug
  };
}

module.exports = {
  createPracticePlayService,
  createRefreshLimiters,
  practiceAnonId,
  PLAY_EVENTS,
  NOT_FOUND,
  CAPTION_FAIL_STATUS,
  DISCOMFORT_REASONS,
  logCaptionFailure
};
