"use strict";

/**
 * Member activity + practice progress.
 * One surface for events, position saves, save/remove, history and My Progress.
 * No health score. No public leaderboard. Completion from real playback percent.
 */

const EVENT_TYPES = [
  "dashboard_view",
  "practice_start",
  "practice_resume",
  "practice_complete",
  "content_saved",
  "lesson_start",
  "lesson_complete",
  "assessment_complete",
  "consultation_booked",
  "course_enrolled",
  "member_activation",
  "membership_renewal"
];

const {
  cleanModuleSlug,
  isMemberModule,
  createLearningLibraryService
} = require("./learning-library-service");
const { createLearningAnalytics } = require("./learning-analytics-service");

const DEFAULT_COMPLETION_PERCENT = 90;
const POSITION_INTERVAL_EVENT = null; // position ticks update content_progress only

// What the browser may send. Everything else is dropped; no browser text is stored.
const SUBJECT_KINDS = ["practice", "learning_item", "lesson", "dashboard"];
const SAVE_KINDS = ["practice", "learning_item"];
const SUBJECT_KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SUBJECT_KEY = 120;
const DEDUPE_KEY = /^[A-Za-z0-9_.:-]{1,220}$/;
const POSITION_REASONS = ["position", "interval", "pause", "seek", "ended", "exit", "complete"];
/** Event metadata allow-list: whole seconds only, clamped. */
const EVENT_METADATA_LIMITS = {
  playback_delta_seconds: { min: 0, max: 3600, missing: 0 },
  position_seconds: { min: 0, max: 86400, missing: null }
};

function isEventType(value) {
  return EVENT_TYPES.indexOf(String(value || "")) !== -1;
}

function rawText(value) {
  return value == null ? "" : String(value).trim();
}

/** A slug-shaped key, or "" when it is missing or malformed. */
function cleanSubjectKey(value) {
  const key = rawText(value);
  if (!key || key.length > MAX_SUBJECT_KEY || !SUBJECT_KEY.test(key)) return "";
  return key;
}

function eventMetadata(body) {
  const nested = body && body.metadata && typeof body.metadata === "object" ? body.metadata : {};
  const out = {};
  Object.keys(EVENT_METADATA_LIMITS).forEach(function (key) {
    const limit = EVENT_METADATA_LIMITS[key];
    const value = body && body[key] != null ? body[key] : nested[key];
    out[key] = value == null || !Number.isFinite(Number(value)) ? limit.missing : clampInt(value, limit.min, limit.max);
  });
  return out;
}

function validationError(fields) {
  return { ok: false, status: 422, body: { ok: false, error: "validation", fields: fields } };
}

function clampInt(value, min, max) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function isoDateUtc(d) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
    .toISOString()
    .slice(0, 10);
}

function rangeStartIso(range, nowMs) {
  const now = nowMs == null ? Date.now() : nowMs;
  if (range === "7d") return new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
  if (range === "30d") return new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  return null; // all time
}

async function safe(fn, fallback) {
  try {
    return await fn();
  } catch (_err) {
    return fallback;
  }
}

function createActivityService(deps) {
  const store = deps.store;
  const learning = createLearningLibraryService(store);
  // Anonymous learning events; records nothing when deps.env has no usable secret.
  const learningAnalytics = createLearningAnalytics({ store: store, env: deps.env, now: deps.now });

  async function getCompletionPercent() {
    if (!store.getModuleStatus) return DEFAULT_COMPLETION_PERCENT;
    const row = await safe(function () {
      return store.getModuleStatus("practice_completion");
    }, null);
    const raw =
      row && row.metadata && row.metadata.completion_percent != null
        ? Number(row.metadata.completion_percent)
        : DEFAULT_COMPLETION_PERCENT;
    if (!Number.isFinite(raw)) return DEFAULT_COMPLETION_PERCENT;
    return clampInt(raw, 1, 100);
  }

  function buildDedupeKey(eventType, providedKey, subjectKey) {
    const provided = rawText(providedKey);
    if (DEDUPE_KEY.test(provided)) return provided;
    const subject = String(subjectKey || "none").slice(0, 80);
    const day = isoDateUtc(new Date());
    // Day-scoped fallbacks so a refresh without a client key cannot double-count.
    if (eventType === "dashboard_view") return "dashboard_view:" + day;
    if (eventType === "member_activation") return "member_activation:" + subject;
    if (eventType === "membership_renewal") {
      return "membership_renewal:" + subject + ":" + day;
    }
    if (eventType === "content_saved") return "content_saved:" + subject + ":" + day;
    return eventType + ":" + subject + ":" + day;
  }

  /** Ids come only from the store lookups below, never from the browser. */
  async function resolveSubject(body) {
    const kind = rawText(body && body.subject_kind);
    const key = cleanSubjectKey(body && (body.subject_key || body.item_key));
    let id = null;
    let durationSeconds =
      body && body.duration_seconds != null ? clampInt(body.duration_seconds, 0, 86400) : null;

    if (kind === "practice" && key && store.getPracticeBySlug) {
      const practice = await safe(function () {
        return store.getPracticeBySlug(key);
      }, null);
      if (practice) {
        id = practice.id;
        if (durationSeconds == null && practice.duration_seconds != null) {
          durationSeconds = clampInt(practice.duration_seconds, 0, 86400);
        }
      }
    }
    if (
      (kind === "learning_item" || kind === "lesson") &&
      key &&
      store.getLearningItemBySlug
    ) {
      const item = await safe(function () {
        return store.getLearningItemBySlug(key);
      }, null);
      id = item && item.is_published === true ? item.id : null;
    }
    return { kind: kind || null, key: key || null, id: id, durationSeconds: durationSeconds };
  }

  /** Members may save or mark viewed only a published learning item. */
  async function publishedLearningItem(itemId, itemKey) {
    let item = null;
    if (itemId && store.getLearningItemById) {
      item = await safe(function () {
        return store.getLearningItemById(itemId);
      }, null);
    } else if (itemKey && store.getLearningItemBySlug) {
      item = await safe(function () {
        return store.getLearningItemBySlug(itemKey);
      }, null);
    }
    return item && item.is_published === true ? item : null;
  }

  async function upsertProgress(userId, patch) {
    if (!store.upsertContentProgress) {
      return null;
    }
    return store.upsertContentProgress(userId, patch);
  }

  async function applyPlaybackProgress(userId, subject, opts) {
    const contentKind =
      subject.kind === "learning_item" || subject.kind === "lesson"
        ? "learning_item"
        : "practice";
    const contentKey = subject.key;
    if (!contentKey) return { progress: null, completedNow: false };

    const existing = store.getContentProgress
      ? await safe(function () {
          return store.getContentProgress(userId, contentKind, contentKey);
        }, null)
      : null;

    const completionPercent = await getCompletionPercent();
    const positionSeconds = clampInt(
      opts.position_seconds != null
        ? opts.position_seconds
        : existing && existing.position_seconds,
      0,
      86400
    );
    const delta = clampInt(opts.playback_delta_seconds || 0, 0, 3600);
    const prevPlayback = existing ? clampInt(existing.playback_seconds || 0, 0, 10 * 86400) : 0;
    const playbackSeconds = Math.min(10 * 86400, prevPlayback + delta);

    const duration = subject.durationSeconds || 0;
    let progressPct = existing ? Number(existing.progress_pct) || 0 : 0;
    if (duration > 0) {
      progressPct = Math.min(100, Math.round((playbackSeconds / duration) * 10000) / 100);
    } else if (opts.progress_pct != null) {
      progressPct = Math.min(100, Math.max(0, Number(opts.progress_pct) || 0));
    }

    const alreadyCompleted = !!(existing && existing.completed);
    const meetsThreshold =
      duration > 0
        ? (playbackSeconds / duration) * 100 >= completionPercent
        : progressPct >= completionPercent;
    const completed = alreadyCompleted || meetsThreshold || !!opts.force_complete;
    const completedNow = completed && !alreadyCompleted;

    const progress = await upsertProgress(userId, {
      content_kind: contentKind,
      content_key: contentKey,
      content_id: subject.id,
      position_seconds: positionSeconds,
      playback_seconds: playbackSeconds,
      progress_pct: progressPct,
      completed: completed,
      completed_on: completed
        ? (existing && existing.completed_on) || new Date().toISOString()
        : null,
      completed_at: completed
        ? (existing && existing.completed_at) || new Date().toISOString()
        : null,
      last_position: String(positionSeconds),
      metadata: Object.assign({}, (existing && existing.metadata) || {}, {
        duration_seconds: duration || null,
        completion_percent: completionPercent,
        last_playback_delta: delta
      })
    });

    return { progress: progress, completedNow: completedNow, completionPercent: completionPercent };
  }

  async function recordEvent(userId, body) {
    const eventType = String((body && body.event_type) || "").trim();
    if (!isEventType(eventType)) {
      return {
        ok: false,
        status: 422,
        body: {
          ok: false,
          error: "validation",
          fields: ["event_type"],
          allowed: EVENT_TYPES.slice()
        }
      };
    }

    const rawKind = rawText(body && body.subject_kind);
    if (rawKind && SUBJECT_KINDS.indexOf(rawKind) === -1) return validationError(["subject_kind"]);
    const rawKey = rawText(body && (body.subject_key || body.item_key));
    if (rawKey && !cleanSubjectKey(rawKey)) return validationError(["subject_key"]);

    const subject = await resolveSubject(body);
    // An unknown practice or an unpublished learning item gets no event, progress or save.
    if (
      (subject.kind === "practice" || subject.kind === "learning_item" || subject.kind === "lesson") &&
      subject.key &&
      !subject.id
    ) {
      return validationError(["subject_key"]);
    }

    // A refused save writes nothing, not even the content_saved event.
    if (eventType === "content_saved") {
      if (SAVE_KINDS.indexOf(subject.kind) === -1) return validationError(["item_kind"]);
      if (!subject.key) return validationError(["item_key"]);
      const saved = await saveItem(userId, { item_kind: subject.kind, item_key: subject.key });
      if (!saved.ok) return saved;
    }

    const insert = await store.insertActivityEvent({
      user_id: userId,
      event_type: eventType,
      subject_kind: subject.kind,
      subject_id: subject.id,
      subject_key: subject.key,
      dedupe_key: buildDedupeKey(eventType, body && body.dedupe_key, subject.key),
      metadata: eventMetadata(body),
      occurred_at: new Date().toISOString()
    });

    let progressResult = null;
    if (
      subject.key &&
      (eventType.indexOf("practice_") === 0 ||
        eventType.indexOf("lesson_") === 0 ||
        eventType === "assessment_complete")
    ) {
      progressResult = await applyPlaybackProgress(userId, subject, {
        position_seconds: body.position_seconds,
        playback_delta_seconds: body.playback_delta_seconds,
        force_complete:
          eventType === "practice_complete" ||
          eventType === "lesson_complete" ||
          eventType === "assessment_complete"
      });
    }

    // Auto-complete event if playback crossed threshold during start/resume + delta.
    let completeDuplicate = null;
    if (
      progressResult &&
      progressResult.completedNow &&
      eventType !== "practice_complete" &&
      eventType !== "lesson_complete" &&
      subject.kind === "practice"
    ) {
      completeDuplicate = await store.insertActivityEvent({
        user_id: userId,
        event_type: "practice_complete",
        subject_kind: subject.kind,
        subject_id: subject.id,
        subject_key: subject.key,
        dedupe_key: "practice_complete:" + subject.key + ":" + isoDateUtc(new Date()),
        metadata: { via: eventType, completion_percent: progressResult.completionPercent }
      });
    }

    if (
      (eventType === "practice_start" ||
        eventType === "practice_resume" ||
        eventType === "lesson_start") &&
      subject.key &&
      subject.id
    ) {
      await touchRecentlyViewed(userId, {
        item_kind: subject.kind === "learning_item" || subject.kind === "lesson"
          ? "learning_item"
          : "practice",
        item_key: subject.key,
        item_id: subject.id
      });
    }

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        duplicate: !!(insert && insert.duplicate),
        event: insert && insert.row ? insert.row : null,
        progress: progressResult ? progressResult.progress : null,
        completed_now: !!(progressResult && progressResult.completedNow),
        auto_complete_duplicate: !!(completeDuplicate && completeDuplicate.duplicate),
        completion_percent: progressResult
          ? progressResult.completionPercent
          : await getCompletionPercent()
      }
    };
  }

  async function savePosition(userId, body) {
    const subject = await resolveSubject(
      Object.assign({}, body, {
        subject_kind: body.subject_kind || body.content_kind || "practice",
        subject_key: body.subject_key || body.content_key || body.item_key
      })
    );
    if (!subject.key) {
      return {
        ok: false,
        status: 422,
        body: { ok: false, error: "validation", fields: ["subject_key"] }
      };
    }
    const delta = clampInt(body.playback_delta_seconds || 0, 0, 3600);
    const result = await applyPlaybackProgress(userId, subject, {
      position_seconds: body.position_seconds,
      playback_delta_seconds: delta
    });

    // Interval / pause / exit deltas land as deduped practice_resume ticks so
    // ranged practice minutes use real playback (refresh-safe via bucket key).
    let tick = null;
    if (delta > 0 && subject.kind === "practice") {
      const session = String(body.session_id || body.dedupe_key || "session").slice(0, 64);
      const bucket = Math.floor(Date.now() / 15000);
      tick = await store.insertActivityEvent({
        user_id: userId,
        event_type: "practice_resume",
        subject_kind: "practice",
        subject_id: subject.id,
        subject_key: subject.key,
        dedupe_key: "playback:" + subject.key + ":" + session + ":" + bucket,
        metadata: {
          via: POSITION_REASONS.indexOf(rawText(body.reason)) !== -1 ? rawText(body.reason) : "position",
          playback_delta_seconds: delta,
          position_seconds: clampInt(body.position_seconds || 0, 0, 86400)
        }
      });
    }

    let completeEvent = null;
    if (result.completedNow && subject.kind === "practice") {
      completeEvent = await store.insertActivityEvent({
        user_id: userId,
        event_type: "practice_complete",
        subject_kind: "practice",
        subject_id: subject.id,
        subject_key: subject.key,
        dedupe_key: "practice_complete:" + subject.key + ":" + isoDateUtc(new Date()),
        metadata: {
          via: "position",
          completion_percent: result.completionPercent
        }
      });
    }

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        progress: result.progress,
        completed_now: !!result.completedNow,
        tick_duplicate: !!(tick && tick.duplicate),
        complete_event_duplicate: !!(completeEvent && completeEvent.duplicate),
        completion_percent: result.completionPercent
      }
    };
  }

  /**
   * Save a published learning item (by slug or by its id) or a practice (by slug).
   * A missing, malformed or unknown key is 422 and nothing is written.
   */
  async function saveItem(userId, body) {
    const kind = rawText(body.item_kind || body.subject_kind || "practice");
    if (SAVE_KINDS.indexOf(kind) === -1) return validationError(["item_kind"]);
    const rawKey = rawText(body.item_key || body.subject_key);
    let itemKey = cleanSubjectKey(rawKey);
    if (rawKey && !itemKey) return validationError(["item_key"]);
    let itemId = null;
    let learningItem = null;
    if (kind === "learning_item") {
      learningItem = await publishedLearningItem(itemKey ? null : body.item_id || body.subject_id || null, itemKey);
      itemId = learningItem ? learningItem.id : null;
      itemKey = learningItem ? learningItem.slug : "";
    } else if (itemKey && store.getPracticeBySlug) {
      const p = await safe(function () {
        return store.getPracticeBySlug(itemKey);
      }, null);
      if (p) itemId = p.id;
    }
    if (!itemId) return validationError(["item_id", "item_key"]);
    const row = await store.upsertSavedItem({
      user_id: userId,
      item_kind: kind,
      item_id: itemId,
      item_key: itemKey || null
    });
    if (learningItem && learningItem.item_kind === "module") {
      await learningAnalytics.record(userId, itemId, "module_saved");
    }
    return { ok: true, status: 200, body: { ok: true, saved: row } };
  }

  async function removeSaved(userId, body) {
    const kind =
      String(body.item_kind || body.subject_kind || "practice") === "learning_item"
        ? "learning_item"
        : "practice";
    let itemId = body.item_id || body.subject_id || null;
    const itemKey = String(body.item_key || body.subject_key || "").trim();
    if (!itemId && itemKey && kind === "practice" && store.getPracticeBySlug) {
      const p = await safe(function () {
        return store.getPracticeBySlug(itemKey);
      }, null);
      if (p) itemId = p.id;
    }
    // Removing is allowed whatever the item's status, so a saved item that was
    // unpublished later can still be removed.
    if (!itemId && itemKey && kind === "learning_item" && store.getLearningItemBySlug) {
      const l = await safe(function () {
        return store.getLearningItemBySlug(itemKey);
      }, null);
      if (l) itemId = l.id;
    }
    if (!itemId) {
      return {
        ok: false,
        status: 422,
        body: { ok: false, error: "validation", fields: ["item_id"] }
      };
    }
    await store.deleteSavedItem(userId, kind, itemId);
    return { ok: true, status: 200, body: { ok: true, removed: true } };
  }

  async function touchRecentlyViewed(userId, body) {
    const kind =
      String(body.item_kind || body.subject_kind || "practice") === "learning_item"
        ? "learning_item"
        : "practice";
    let itemId = body.item_id || body.subject_id || null;
    let itemKey = String(body.item_key || body.subject_key || "").trim();
    if (kind === "learning_item") {
      const item = await publishedLearningItem(itemId, itemKey);
      itemId = item ? item.id : null;
      itemKey = item ? item.slug : "";
    } else {
      itemId = null;
      itemKey = cleanSubjectKey(itemKey);
    }
    if (kind === "practice" && itemKey && store.getPracticeBySlug) {
      const p = await safe(function () {
        return store.getPracticeBySlug(itemKey);
      }, null);
      if (p) itemId = p.id;
    }
    if (!itemId) {
      return {
        ok: false,
        status: 422,
        body: { ok: false, error: "validation", fields: ["item_id", "item_key"] }
      };
    }
    const row = await store.upsertRecentlyViewed({
      user_id: userId,
      item_kind: kind,
      item_id: itemId,
      item_key: itemKey || null,
      viewed_at: new Date().toISOString()
    });
    return { ok: true, status: 200, body: { ok: true, viewed: row } };
  }

  async function restartPractice(userId, body) {
    const subject = await resolveSubject(
      Object.assign({}, body, {
        subject_kind: "practice",
        subject_key: body.subject_key || body.content_key || body.item_key
      })
    );
    if (!subject.key) {
      return {
        ok: false,
        status: 422,
        body: { ok: false, error: "validation", fields: ["subject_key"] }
      };
    }
    const existing = store.getContentProgress
      ? await safe(function () {
          return store.getContentProgress(userId, "practice", subject.key);
        }, null)
      : null;
    const progress = await upsertProgress(userId, {
      content_kind: "practice",
      content_key: subject.key,
      content_id: subject.id,
      position_seconds: 0,
      playback_seconds: existing ? clampInt(existing.playback_seconds || 0, 0, 10 * 86400) : 0,
      progress_pct: existing
        ? Math.min(
            100,
            subject.durationSeconds
              ? Math.round(
                  ((existing.playback_seconds || 0) / subject.durationSeconds) * 10000
                ) / 100
              : Number(existing.progress_pct) || 0
          )
        : 0,
      completed: !!(existing && existing.completed),
      completed_on: existing ? existing.completed_on : null,
      completed_at: existing ? existing.completed_at : null,
      last_position: "0",
      metadata: Object.assign({}, (existing && existing.metadata) || {}, {
        restarted_at: new Date().toISOString()
      })
    });
    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        progress: progress,
        note: "Position reset for Restart. Accumulated playback minutes are kept."
      }
    };
  }

  /** Practice rows only; learning rows go through the learning service. */
  async function enrichItems(rows, kindField, keyField, idField) {
    const out = [];
    for (let i = 0; i < (rows || []).length; i += 1) {
      const row = rows[i];
      const kind = row[kindField];
      let title = row[keyField] || row[idField];
      let href = "/app/practices/";
      let duration = null;
      if (kind === "practice" && store.getPracticeById) {
        const p = await safe(function () {
          return store.getPracticeById(row[idField]);
        }, null);
        if (p) {
          title = p.title;
          href = "/guided-practices/" + encodeURIComponent(p.slug) + "/";
          duration = p.duration_seconds;
        }
      }
      out.push({
        item_kind: kind,
        item_id: row[idField],
        item_key: row[keyField] || null,
        title: title,
        href: href,
        duration_seconds: duration,
        saved_at: row.saved_at || null,
        viewed_at: row.viewed_at || null
      });
    }
    return out;
  }

  async function getPracticeState(userId, subjectKey) {
    const progress = store.getContentProgress
      ? await safe(function () {
          return store.getContentProgress(userId, "practice", subjectKey);
        }, null)
      : null;
    const practice = store.getPracticeBySlug
      ? await safe(function () {
          return store.getPracticeBySlug(subjectKey);
        }, null)
      : null;
    let saved = false;
    if (practice && store.listSavedItemsForUser) {
      const savedRows = await safe(function () {
        return store.listSavedItemsForUser(userId, { limit: 50 });
      }, []);
      saved = (savedRows || []).some(function (r) {
        return r.item_kind === "practice" && r.item_id === practice.id;
      });
    }
    const completionPercent = await getCompletionPercent();
    return {
      ok: true,
      completion_percent: completionPercent,
      practice: practice
        ? {
            id: practice.id,
            slug: practice.slug,
            title: practice.title,
            duration_seconds: practice.duration_seconds
          }
        : null,
      progress: progress
        ? {
            position_seconds: progress.position_seconds || 0,
            playback_seconds: progress.playback_seconds || 0,
            progress_pct: Number(progress.progress_pct) || 0,
            completed: !!progress.completed,
            completed_on: progress.completed_on || progress.completed_at || null,
            can_resume: !!(progress.position_seconds > 0 && !progress.completed)
          }
        : null,
      saved: saved
    };
  }

  function emptyRangeStats() {
    return {
      active_days: 0,
      practice_minutes: 0,
      completed_practices: 0,
      learning_modules: 0,
      check_ins: 0
    };
  }

  /**
   * learning_modules = declared completions of modules that are published now,
   * completed inside the range. For "all" it equals X in "X of N modules completed".
   */
  async function buildRangeStats(userId, range, nowMs, moduleCompletion) {
    const since = rangeStartIso(range, nowMs);
    const events = await safe(function () {
      return store.listMemberActivitySince
        ? store.listMemberActivitySince(
            userId,
            since || "1970-01-01T00:00:00.000Z",
            { limit: 2000 }
          )
        : [];
    }, []);

    const daySet = {};
    let playbackSeconds = 0;
    const completedPractices = {};
    let checkIns = 0;

    (events || []).forEach(function (ev) {
      const when = ev.occurred_at || ev.created_at;
      if (!when) return;
      if (since && String(when) < String(since)) return;
      daySet[String(when).slice(0, 10)] = true;
      const meta = ev.metadata || {};
      const delta = clampInt(meta.playback_delta_seconds || 0, 0, 3600);
      if (
        ev.event_type === "practice_start" ||
        ev.event_type === "practice_resume" ||
        ev.event_type === "practice_complete"
      ) {
        playbackSeconds += delta;
      }
      if (ev.event_type === "practice_complete" && ev.subject_key) {
        completedPractices[ev.subject_key] = true;
      }
      if (ev.event_type === "assessment_complete") checkIns += 1;
    });

    // Lifetime progress rows only fill "all" minutes / counts when event deltas are sparse.
    // Ranged windows use real playback deltas from events in that window only.
    const progressRows = await safe(function () {
      return store.listContentProgressForUser
        ? store.listContentProgressForUser(userId, { limit: 200 })
        : [];
    }, []);
    let progressPlaybackAll = 0;
    let progressCompletedInRange = 0;
    (progressRows || []).forEach(function (row) {
      if (row.content_kind === "practice") {
        progressPlaybackAll += clampInt(row.playback_seconds || 0, 0, 10 * 86400);
        const doneAt = row.completed_on || row.completed_at;
        if (row.completed && doneAt && (!since || String(doneAt) >= String(since))) {
          progressCompletedInRange += 1;
        }
      }
    });
    const modulesInRange = ((moduleCompletion && moduleCompletion.completed_at) || []).filter(function (at) {
      return !since || String(at) >= String(since);
    }).length;

    const secondsForMinutes =
      range === "all" ? Math.max(playbackSeconds, progressPlaybackAll) : playbackSeconds;

    return {
      active_days: Object.keys(daySet).length,
      practice_minutes: Math.round(secondsForMinutes / 60),
      completed_practices: Math.max(
        Object.keys(completedPractices).length,
        progressCompletedInRange
      ),
      learning_modules: modulesInRange,
      check_ins: checkIns
    };
  }

  async function getProgressSummary(userId, nowMs) {
    const completionPercent = await getCompletionPercent();
    const moduleCompletion = await safe(function () {
      return learning.moduleCompletionForMember(userId);
    }, null);
    const ranges = {
      "7d": await buildRangeStats(userId, "7d", nowMs, moduleCompletion),
      "30d": await buildRangeStats(userId, "30d", nowMs, moduleCompletion),
      all: await buildRangeStats(userId, "all", nowMs, moduleCompletion)
    };
    return {
      ok: true,
      completion_percent: completionPercent,
      ranges: ranges,
      // null when the learning tables could not be read; the page then hides the block.
      modules: moduleCompletion
        ? { completed: moduleCompletion.completed, published: moduleCompletion.published }
        : null,
      note: "Private to you. No health score and no public leaderboard.",
      metrics: [
        "active_days",
        "practice_minutes",
        "completed_practices",
        "learning_modules",
        "check_ins"
      ]
    };
  }

  async function getHistory(userId, limit) {
    const events = await safe(function () {
      return store.listMemberActivitySince
        ? store.listMemberActivitySince(userId, "1970-01-01T00:00:00.000Z", {
            limit: limit || 40
          })
        : [];
    }, []);
    const practiceEvents = (events || []).filter(function (ev) {
      return (
        ev.event_type === "practice_start" ||
        ev.event_type === "practice_resume" ||
        ev.event_type === "practice_complete"
      );
    });
    // Module Opened / Completed entries, published modules only; null when unreadable.
    const learningHistory = await safe(function () {
      return learning.learningHistoryForMember(userId);
    }, null);
    return {
      ok: true,
      history: practiceEvents.map(function (ev) {
        return {
          event_type: ev.event_type,
          subject_kind: ev.subject_kind,
          subject_key: ev.subject_key,
          occurred_at: ev.occurred_at,
          playback_delta_seconds: (ev.metadata && ev.metadata.playback_delta_seconds) || 0
        };
      }),
      learning: learningHistory
    };
  }

  function splitByKind(rows) {
    const practices = [];
    const modules = [];
    (rows || []).forEach(function (row) {
      if (!row) return;
      if (row.item_kind === "learning_item") modules.push(row);
      else practices.push(row);
    });
    return { practices: practices, modules: modules };
  }

  /** Practices as before; saved modules via the learning service, same order (newest first). */
  async function getSaved(userId) {
    const rows = await safe(function () {
      return store.listSavedItemsForUser ? store.listSavedItemsForUser(userId, { limit: 40 }) : [];
    }, []);
    const own = (rows || []).filter(function (row) {
      return !row.user_id || row.user_id === userId;
    });
    const split = splitByKind(own);
    const results = await Promise.all([
      enrichItems(split.practices, "item_kind", "item_key", "item_id"),
      // If the learning tables cannot be read, saved modules are left out rather
      // than all shown as "No longer available".
      safe(function () {
        return learning.savedModulesForMember(userId, split.modules);
      }, [])
    ]);
    const practiceOut = results[0];
    const moduleOut = results[1];
    let p = 0;
    let m = 0;
    const saved = [];
    own.forEach(function (row) {
      if (row.item_kind === "learning_item") {
        if (moduleOut[m]) saved.push(moduleOut[m]);
        m += 1;
      } else {
        saved.push(practiceOut[p]);
        p += 1;
      }
    });
    return { ok: true, saved: saved };
  }

  /** Practices as before; a module appears only while it is published, linked to its page. */
  async function getRecent(userId) {
    const rows = await safe(function () {
      return store.listRecentlyViewedForUser
        ? store.listRecentlyViewedForUser(userId, { limit: 20 })
        : [];
    }, []);
    const own = (rows || []).filter(function (row) {
      return !row.user_id || row.user_id === userId;
    });
    const split = splitByKind(own);
    const results = await Promise.all([
      enrichItems(split.practices, "item_kind", "item_key", "item_id"),
      split.modules.length
        ? safe(function () {
            return learning.publishedModuleLinks();
          }, new Map())
        : new Map()
    ]);
    const practiceOut = results[0];
    const links = results[1];
    let p = 0;
    const recent = [];
    own.forEach(function (row) {
      if (row.item_kind !== "learning_item") {
        recent.push(practiceOut[p]);
        p += 1;
        return;
      }
      const link = links.get(String(row.item_id));
      if (!link) return;
      recent.push({
        item_kind: "learning_item",
        item_id: row.item_id,
        item_key: link.slug,
        title: link.title,
        language: link.language,
        href: link.href,
        duration_seconds: null,
        saved_at: null,
        viewed_at: row.viewed_at || null
      });
    });
    return { ok: true, recent: recent };
  }

  // ---- module page actions (Part 7 Step 5) ---------------------------------

  /** A published free_member module for this slug, or null. */
  async function memberModule(body) {
    const slug = cleanModuleSlug(body && (body.item_key || body.subject_key || body.slug));
    if (!slug || !store.getPublishedModuleForMember) return null;
    const row = await store.getPublishedModuleForMember(slug);
    return isMemberModule(row) && row.slug === slug ? row : null;
  }

  function moduleNotFound() {
    return { ok: false, status: 404, body: { ok: false, error: "not_found" } };
  }

  /**
   * "Opened": one lesson_start event per member and module (the dedupe key has
   * no date, so reloads never add events) and a recently_viewed upsert.
   * Anonymous analytics: module_start only when that lesson_start row is new
   * (first ever open); a later open of a module not marked completed is a
   * learning_resume (at most one per module, learner and day).
   */
  async function openModule(userId, body) {
    const item = await memberModule(body);
    if (!item) return moduleNotFound();
    const insert = await store.insertActivityEvent({
      user_id: userId,
      event_type: "lesson_start",
      subject_kind: "learning_item",
      subject_id: item.id,
      subject_key: item.slug,
      dedupe_key: "lesson_start:module:" + item.slug,
      metadata: {}
    });
    const firstOpen = !(insert && insert.duplicate);
    if (firstOpen) {
      await learningAnalytics.record(userId, item.id, "module_start");
    } else {
      const progress = store.getContentProgress
        ? await safe(function () {
            return store.getContentProgress(userId, "learning_item", item.slug);
          }, null)
        : null;
      if (!(progress && progress.declared_completed_at)) {
        await learningAnalytics.record(userId, item.id, "learning_resume");
      }
    }
    const viewed = await store.upsertRecentlyViewed({
      user_id: userId,
      item_kind: "learning_item",
      item_id: item.id,
      item_key: item.slug,
      viewed_at: new Date().toISOString()
    });
    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        first_open: firstOpen,
        last_viewed_at: (viewed && viewed.viewed_at) || null
      }
    };
  }

  /**
   * Mark completed / not completed. Only content_progress.declared_completed_at
   * changes, for this member only. Repeating either action changes nothing.
   * lesson_complete is written once per member and module (first completion).
   */
  async function setModuleCompletion(userId, body, completed) {
    const item = await memberModule(body);
    if (!item) return moduleNotFound();
    const existing = store.getContentProgress
      ? await store.getContentProgress(userId, "learning_item", item.slug)
      : null;
    const already = !!(existing && existing.declared_completed_at);
    let declaredAt = already ? existing.declared_completed_at : null;
    let changed = false;

    if (completed && !already) {
      const row = await store.setLearningDeclaredCompletion(userId, {
        content_key: item.slug,
        content_id: item.id,
        declared_completed_at: new Date().toISOString()
      });
      declaredAt = row && row.declared_completed_at ? row.declared_completed_at : null;
      changed = true;
      await store.insertActivityEvent({
        user_id: userId,
        event_type: "lesson_complete",
        subject_kind: "learning_item",
        subject_id: item.id,
        subject_key: item.slug,
        dedupe_key: "lesson_complete:module:" + item.slug,
        metadata: { via: "declared" }
      });
      // Every move to "completed" counts, at most once per module, learner and day.
      await learningAnalytics.record(userId, item.id, "module_complete");
    } else if (!completed && already) {
      await store.setLearningDeclaredCompletion(userId, {
        content_key: item.slug,
        content_id: item.id,
        declared_completed_at: null
      });
      declaredAt = null;
      changed = true;
    }

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        progress: completed ? "completed" : "in_progress",
        declared_completed_at: completed ? declaredAt : null,
        changed: changed
      }
    };
  }

  /**
   * A member clicked a related practice on a module page. Only a published
   * practice linked to this published module counts; the practice is checked
   * but not stored. Nothing is written to the member's own activity.
   */
  async function relatedPracticeOpen(userId, body) {
    const item = await memberModule(body);
    if (!item) return moduleNotFound();
    const practiceSlug = cleanModuleSlug(body && body.practice_key);
    if (!practiceSlug || !store.listModuleLinks || !store.listPublishedPracticesByIds) return moduleNotFound();
    const links = (await store.listModuleLinks(item.id)) || {};
    const ids = Array.isArray(links.practice_ids) ? links.practice_ids : [];
    const practices = ids.length ? (await store.listPublishedPracticesByIds(ids)) || [] : [];
    const linked = practices.some(function (p) {
      return p && p.slug === practiceSlug;
    });
    if (!linked) return moduleNotFound();
    await learningAnalytics.record(userId, item.id, "related_practice_open");
    return { ok: true, status: 200, body: { ok: true } };
  }

  return {
    EVENT_TYPES: EVENT_TYPES,
    DEFAULT_COMPLETION_PERCENT: DEFAULT_COMPLETION_PERCENT,
    getCompletionPercent: getCompletionPercent,
    openModule: openModule,
    setModuleCompletion: setModuleCompletion,
    relatedPracticeOpen: relatedPracticeOpen,
    recordEvent: recordEvent,
    savePosition: savePosition,
    saveItem: saveItem,
    removeSaved: removeSaved,
    touchRecentlyViewed: touchRecentlyViewed,
    restartPractice: restartPractice,
    getPracticeState: getPracticeState,
    getProgressSummary: getProgressSummary,
    getHistory: getHistory,
    getSaved: getSaved,
    getRecent: getRecent,
    emptyRangeStats: emptyRangeStats,
    POSITION_INTERVAL_EVENT: POSITION_INTERVAL_EVENT
  };
}

module.exports = {
  createActivityService,
  EVENT_TYPES,
  DEFAULT_COMPLETION_PERCENT
};
