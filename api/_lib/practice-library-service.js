"use strict";

const { access } = require("./access");
const { buildMemberAccessContext } = require("./member-access-context");

const LIST_LIMIT = 200;
const PUBLIC_KEYS = [
  "id",
  "slug",
  "title",
  "description",
  "duration_seconds",
  "category",
  "difficulty",
  "language",
  "access_level",
  "saved",
  "progress_percent"
];

function publicCard(row) {
  const out = {};
  for (let i = 0; i < PUBLIC_KEYS.length; i += 1) {
    const key = PUBLIC_KEYS[i];
    out[key] = row[key];
  }
  return out;
}

function progressPercent(progress, durationSeconds) {
  if (progress && progress.progress_pct != null && Number.isFinite(Number(progress.progress_pct))) {
    return Math.max(0, Math.min(100, Math.round(Number(progress.progress_pct))));
  }
  const duration = Number(durationSeconds) || 0;
  const listened = Math.max(
    Number(progress && progress.playback_seconds) || 0,
    Number(progress && progress.position_seconds) || 0
  );
  if (duration <= 0) return listened > 0 ? 1 : 0;
  return Math.max(0, Math.min(100, Math.round((listened / duration) * 100)));
}

function findProgress(rows, practice) {
  for (let i = 0; i < (rows || []).length; i += 1) {
    const row = rows[i];
    if (String(row.content_kind || "practice") !== "practice") continue;
    if (row.content_key && row.content_key === practice.slug) return row;
    if (row.content_id && practice.id && row.content_id === practice.id) return row;
  }
  return null;
}

function isSaved(rows, practice) {
  for (let i = 0; i < (rows || []).length; i += 1) {
    const row = rows[i];
    if (String(row.item_kind || "practice") !== "practice") continue;
    if (row.item_key && row.item_key === practice.slug) return true;
    if (row.item_id && practice.id && row.item_id === practice.id) return true;
  }
  return false;
}

function createPracticeLibraryService(store) {
  async function listPublishedRows() {
    if (!store.listPublishedLibraryPractices) return [];
    return store.listPublishedLibraryPractices(LIST_LIMIT);
  }

  async function listForMember(user) {
    if (!user || !user.id) {
      return { ok: false, status: 401, body: { ok: false, error: "unauthorized" } };
    }
    const member = await buildMemberAccessContext(store, user);
    const rows = await listPublishedRows();
    const progressRows = store.listContentProgressForUser
      ? await store.listContentProgressForUser(user.id, { limit: LIST_LIMIT })
      : [];
    const savedRows = store.listSavedItemsForUser
      ? await store.listSavedItemsForUser(user.id, { limit: LIST_LIMIT })
      : [];

    const practices = [];
    for (let i = 0; i < (rows || []).length; i += 1) {
      const row = rows[i];
      if (!row || row.publication_status !== "published") continue;
      const decision = access(member, {
        id: row.id,
        slug: row.slug,
        access_level: row.access_level || "open"
      });
      if (!decision.allowed) continue;

      const progress = findProgress(progressRows, row);
      practices.push(
        publicCard({
          id: row.id,
          slug: row.slug,
          title: row.title || "",
          description: row.summary || "",
          duration_seconds: row.duration_seconds != null ? Number(row.duration_seconds) : null,
          category: row.category || "",
          difficulty: row.difficulty || "",
          language: row.language || "en",
          access_level: row.access_level || "open",
          saved: isSaved(savedRows, row),
          progress_percent: progress ? progressPercent(progress, row.duration_seconds) : null
        })
      );
    }

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        practices: practices
      }
    };
  }

  return {
    listForMember: listForMember,
    publicCard: publicCard
  };
}

module.exports = {
  createPracticeLibraryService,
  PUBLIC_KEYS,
  LIST_LIMIT
};
