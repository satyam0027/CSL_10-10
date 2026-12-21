"use strict";

/**
 * Member learning library (Part 7 Step 4). Read-only.
 * Published modules only, allow-listed card fields only, and the signed-in
 * member's own saved / progress / last-viewed state. Never module bodies,
 * reviewer or approver data, rights or revisions.
 */

const LIBRARY_LIMIT = 500;
const MEMBER_ROWS_LIMIT = 1000;

const CARD_KEYS = [
  "slug",
  "module_code",
  "title",
  "summary",
  "language",
  "estimated_minutes",
  "knowledge_domain",
  "hos_dimensions",
  "main_media_kind",
  "knowledge_types",
  "saved",
  "progress",
  "last_viewed_at"
];

const PROGRESS_STATES = ["not_started", "in_progress", "completed"];
const MEDIA_KINDS = ["none", "youtube", "hosted"];
const KNOWLEDGE_TYPES = [
  "established_science",
  "emerging_research",
  "ancient_wisdom",
  "philosophical_interpretation",
  "founder_perspective",
  "expert_experience",
  "practical_exercise"
];
const LEARNING_PROGRESS_KINDS = ["learning_item", "module"];

/** Checked here as well as in the store query and the database policy. */
function isPublishedModule(row) {
  if (!row || row.item_kind !== "module") return false;
  if (row.publication_status !== "published" || row.is_published !== true) return false;
  const access = row.access_level == null ? "free_member" : String(row.access_level);
  return access === "free_member" || access === "open";
}

function matchesItem(row, item, idField, keyField) {
  if (row[idField] && String(row[idField]) === String(item.id)) return true;
  return !!(row[keyField] && row[keyField] === item.slug);
}

function progressFor(rows, item) {
  let found = null;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (LEARNING_PROGRESS_KINDS.indexOf(String(row.content_kind || "")) === -1) continue;
    if (!matchesItem(row, item, "content_id", "content_key")) continue;
    if (row.declared_completed_at) return row;
    if (!found) found = row;
  }
  return found;
}

function savedFor(rows, item) {
  return rows.some(function (row) {
    return matchesItem(row, item, "item_id", "item_key");
  });
}

function lastViewedFor(rows, item) {
  let latest = null;
  rows.forEach(function (row) {
    if (!matchesItem(row, item, "item_id", "item_key") || !row.viewed_at) return;
    if (!latest || String(row.viewed_at) > latest) latest = String(row.viewed_at);
  });
  return latest;
}

/** Completed only when the member declared it; opened or started is in progress. */
function progressState(progressRow, lastViewedAt) {
  if (progressRow && progressRow.declared_completed_at) return "completed";
  if (progressRow || lastViewedAt) return "in_progress";
  return "not_started";
}

function cleanMinutes(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function cleanKnowledgeTypes(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(function (k, index) {
    return KNOWLEDGE_TYPES.indexOf(k) !== -1 && value.indexOf(k) === index;
  });
}

function bySortOrder(a, b) {
  const sa = Number(a.sort_order) || 0;
  const sb = Number(b.sort_order) || 0;
  if (sa !== sb) return sa - sb;
  return (Number(a.sequence_number) || 0) - (Number(b.sequence_number) || 0);
}

function card(fields) {
  const out = {};
  CARD_KEYS.forEach(function (key) {
    out[key] = fields[key];
  });
  return out;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function createLearningLibraryService(store) {
  async function libraryForMember(user) {
    if (!user || !user.id) {
      return { ok: false, status: 401, body: { ok: false, error: "unauthorized" } };
    }
    const userId = user.id;

    const rows = asArray(await store.listPublishedLibraryModules(LIBRARY_LIMIT))
      .filter(isPublishedModule)
      .sort(bySortOrder);
    const domains = asArray(await store.listKnowledgeDomains()).slice().sort(bySortOrder);
    const dimensions = asArray(await store.listHosDimensions()).slice().sort(bySortOrder);
    const ids = rows.map(function (row) {
      return row.id;
    });
    const links = ids.length ? asArray(await store.listLearningItemDimensionLinks(ids)) : [];
    const progressRows = asArray(await store.listLearningProgressForUser(userId, MEMBER_ROWS_LIMIT)).filter(
      function (row) {
        return !row.user_id || row.user_id === userId;
      }
    );
    const savedRows = asArray(await store.listSavedLearningItemsForUser(userId, MEMBER_ROWS_LIMIT)).filter(
      function (row) {
        return !row.user_id || row.user_id === userId;
      }
    );
    const viewedRows = asArray(await store.listRecentlyViewedLearningForUser(userId, MEMBER_ROWS_LIMIT)).filter(
      function (row) {
        return !row.user_id || row.user_id === userId;
      }
    );

    const domainById = new Map(
      domains.map(function (d) {
        return [String(d.id), d];
      })
    );
    const dimensionById = new Map(
      dimensions.map(function (d, index) {
        return [String(d.id), { key: d.key, order: index }];
      })
    );
    const dimensionsByItem = new Map();
    links.forEach(function (link) {
      const dim = dimensionById.get(String(link.dimension_id));
      if (!dim) return;
      const key = String(link.learning_item_id);
      const list = dimensionsByItem.get(key) || [];
      if (!list.some((d) => d.key === dim.key)) list.push(dim);
      dimensionsByItem.set(key, list);
    });

    const modules = rows.map(function (row) {
      const domain = domainById.get(String(row.knowledge_domain_id));
      const progressRow = progressFor(progressRows, row);
      const lastViewedAt = lastViewedFor(viewedRows, row);
      return card({
        slug: row.slug,
        module_code: row.module_code || null,
        title: row.title || "",
        summary: row.summary || "",
        language: row.language === "hi" ? "hi" : "en",
        estimated_minutes: cleanMinutes(row.estimated_minutes),
        knowledge_domain: domain
          ? { slug: domain.slug, title_en: domain.title_en, title_hi: domain.title_hi || null }
          : null,
        hos_dimensions: (dimensionsByItem.get(String(row.id)) || [])
          .slice()
          .sort(function (a, b) {
            return a.order - b.order;
          })
          .map(function (d) {
            return d.key;
          }),
        main_media_kind: MEDIA_KINDS.indexOf(row.main_media_kind) !== -1 ? row.main_media_kind : "none",
        knowledge_types: cleanKnowledgeTypes(row.knowledge_types),
        saved: savedFor(savedRows, row),
        progress: progressState(progressRow, lastViewedAt),
        last_viewed_at: lastViewedAt
      });
    });

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        view: "library",
        modules: modules,
        domains: domains.map(function (d) {
          return {
            slug: d.slug,
            title_en: d.title_en,
            title_hi: d.title_hi || null,
            sort_order: Number(d.sort_order) || 0
          };
        }),
        counts: {
          available: modules.length,
          completed: modules.filter(function (m) {
            return m.progress === "completed";
          }).length
        }
      }
    };
  }

  return { libraryForMember: libraryForMember };
}

module.exports = {
  createLearningLibraryService,
  isPublishedModule,
  progressState,
  CARD_KEYS,
  PROGRESS_STATES,
  LIBRARY_LIMIT,
  MEMBER_ROWS_LIMIT
};
