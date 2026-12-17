"use strict";

/**
 * Member practice history from content_progress and saved_items.
 * Identity always comes from the session user. Output is allow-listed.
 */

const { buildMemberAccessContext } = require("./member-access-context");
const {
  isPublishedPractice,
  memberMayOpenPractice,
  playerHref
} = require("./practice-visibility");

const LIST_LIMIT = 200;
const PUBLIC_KEYS = [
  "title",
  "duration_seconds",
  "duration_label",
  "progress_percent",
  "completed",
  "completed_at",
  "last_listened_at",
  "saved",
  "available",
  "continue_href"
];
const UNAVAILABLE_TITLE = "No longer available";

function durationLabel(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return null;
  const mins = Math.round(n / 60);
  if (mins < 1) return "< 1 min";
  return mins + " min";
}

function progressPercent(progress, durationSeconds) {
  if (progress && progress.progress_pct != null && Number.isFinite(Number(progress.progress_pct))) {
    return Math.max(0, Math.min(100, Math.round(Number(progress.progress_pct))));
  }
  const duration = Number(durationSeconds) || 0;
  const listened = Math.max(0, Number(progress && progress.playback_seconds) || 0);
  if (duration <= 0) return listened > 0 ? 1 : 0;
  return Math.max(0, Math.min(100, Math.round((listened / duration) * 100)));
}

function publicItem(row) {
  const out = {};
  for (let i = 0; i < PUBLIC_KEYS.length; i += 1) {
    out[PUBLIC_KEYS[i]] = row[PUBLIC_KEYS[i]];
  }
  if (row.available && row.slug) {
    out.slug = row.slug;
  }
  return out;
}

function practiceKey(kind, key, id) {
  if (String(kind || "practice") !== "practice") return "";
  return String(key || id || "").trim();
}

function recencyStamp(item) {
  return String(item.last_listened_at || item.saved_at || item.completed_at || "");
}

function createPracticeHistoryService(store) {
  async function loadPractices(entries) {
    const ids = [];
    const slugs = [];
    (entries || []).forEach(function (entry) {
      if (entry.id && ids.indexOf(entry.id) === -1) ids.push(entry.id);
      if (entry.slug && slugs.indexOf(entry.slug) === -1) slugs.push(entry.slug);
    });
    if (!ids.length && !slugs.length) return [];
    if (!store.listPracticesByIdsOrSlugs) return [];
    return store.listPracticesByIdsOrSlugs({
      ids: ids,
      slugs: slugs,
      limit: LIST_LIMIT
    });
  }

  function findPractice(rows, entry) {
    for (let i = 0; i < (rows || []).length; i += 1) {
      const row = rows[i];
      if (entry.id && row.id === entry.id) return row;
      if (entry.slug && row.slug === entry.slug) return row;
    }
    return null;
  }

  async function listForMember(user) {
    if (!user || !user.id) {
      return { ok: false, status: 401, body: { ok: false, error: "unauthorized" } };
    }

    const member = await buildMemberAccessContext(store, user);
    const progressRows = store.listContentProgressForUser
      ? await store.listContentProgressForUser(user.id, { limit: LIST_LIMIT })
      : [];
    const savedRows = store.listSavedItemsForUser
      ? await store.listSavedItemsForUser(user.id, { limit: LIST_LIMIT })
      : [];

    const byKey = {};

    (progressRows || []).forEach(function (row) {
      if (row.user_id && row.user_id !== user.id) return;
      const key = practiceKey(row.content_kind, row.content_key, row.content_id);
      if (!key) return;
      byKey[key] = {
        slug: row.content_key || null,
        id: row.content_id || null,
        progress: row,
        saved: false,
        saved_at: null,
        last_listened_at: row.updated_at || row.completed_at || null
      };
    });

    (savedRows || []).forEach(function (row) {
      if (row.user_id && row.user_id !== user.id) return;
      const key = practiceKey(row.item_kind, row.item_key, row.item_id);
      if (!key) return;
      if (!byKey[key]) {
        byKey[key] = {
          slug: row.item_key || null,
          id: row.item_id || null,
          progress: null,
          saved: true,
          saved_at: row.saved_at || null,
          last_listened_at: null
        };
      } else {
        byKey[key].saved = true;
        byKey[key].saved_at = row.saved_at || byKey[key].saved_at;
        if (!byKey[key].slug && row.item_key) byKey[key].slug = row.item_key;
        if (!byKey[key].id && row.item_id) byKey[key].id = row.item_id;
      }
    });

    const entries = Object.keys(byKey).map(function (key) {
      return byKey[key];
    });
    const practices = await loadPractices(entries);

    const items = [];
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const practice = findPractice(practices, entry);
      const published = isPublishedPractice(practice);
      const accessible = published && memberMayOpenPractice(member, practice);
      const duration =
        practice && practice.duration_seconds != null
          ? Number(practice.duration_seconds)
          : entry.progress && entry.progress.metadata && entry.progress.metadata.duration_seconds != null
            ? Number(entry.progress.metadata.duration_seconds)
            : null;
      const completed = !!(entry.progress && entry.progress.completed);
      const available = !!accessible;
      items.push(
        publicItem({
          slug: available ? practice.slug : null,
          title: available ? practice.title || "" : UNAVAILABLE_TITLE,
          duration_seconds: Number.isFinite(duration) ? duration : null,
          duration_label: durationLabel(duration),
          progress_percent: progressPercent(entry.progress, duration),
          completed: completed,
          completed_at: completed
            ? (entry.progress && (entry.progress.completed_at || entry.progress.completed_on)) || null
            : null,
          last_listened_at: entry.last_listened_at,
          saved: !!entry.saved,
          available: available,
          continue_href: available ? playerHref(practice.slug) : null,
          saved_at: entry.saved_at
        })
      );
      items[items.length - 1]._sort = recencyStamp({
        last_listened_at: entry.last_listened_at,
        saved_at: entry.saved_at,
        completed_at: completed
          ? (entry.progress && (entry.progress.completed_at || entry.progress.completed_on)) || null
          : null
      });
      items[items.length - 1]._tie = available ? practice.slug : "";
    }

    items.sort(function (a, b) {
      const byDate = String(b._sort || "").localeCompare(String(a._sort || ""));
      if (byDate) return byDate;
      return String(a._tie || "").localeCompare(String(b._tie || ""));
    });

    const limited = items.slice(0, LIST_LIMIT).map(function (row) {
      const out = publicItem(row);
      return out;
    });

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        items: limited
      }
    };
  }

  return {
    LIST_LIMIT: LIST_LIMIT,
    PUBLIC_KEYS: PUBLIC_KEYS,
    listForMember: listForMember
  };
}

module.exports = {
  createPracticeHistoryService,
  PUBLIC_KEYS,
  LIST_LIMIT,
  UNAVAILABLE_TITLE
};
