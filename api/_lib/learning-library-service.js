"use strict";

/**
 * Member learning library (Part 7 Step 4) and module page (Step 5). Read-only.
 * Published modules only, allow-listed fields only, and the signed-in
 * member's own saved / progress / last-viewed state. Never approver data,
 * rights, revisions, content_version, staff ids or storage paths.
 */

const { renderLearningMarkdown } = require("./learning-markdown");
const { playerHref } = require("./practice-visibility");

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

const RELATED_CARD_KEYS = CARD_KEYS.filter(function (key) {
  return key !== "saved" && key !== "progress" && key !== "last_viewed_at";
});

// Always present on the module page. youtube_video_id, expert_reviewer_name and
// expert_type are added only when they hold a valid value.
const MODULE_KEYS = [
  "slug",
  "module_code",
  "title",
  "summary",
  "language",
  "estimated_minutes",
  "knowledge_domain",
  "hos_dimensions",
  "main_media_kind",
  "written_html",
  "key_insights",
  "reflection_questions",
  "daily_action",
  "references_list",
  "knowledge_types",
  "author_name",
  "reviewer_name",
  "last_reviewed_at"
];
const MODULE_OPTIONAL_KEYS = ["youtube_video_id", "expert_reviewer_name", "expert_type"];
const MODULE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_MODULE_SLUG = 80;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const EXPERT_TYPES = ["psychology", "medical", "financial", "yoga", "ayurveda", "other"];
const LIST_LIMITS = { key_insights: 10, reflection_questions: 5, references_list: 20 };
const MAX_LIST_ITEM = 300;
const MAX_URL = 2048;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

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

/** The module page and module actions: published and exactly free_member. */
function isMemberModule(row) {
  return isPublishedModule(row) && row.access_level === "free_member";
}

/** Slug from the address, or "" when it is not a valid module slug. */
function cleanModuleSlug(value) {
  const slug = String(value == null ? "" : value).trim();
  if (!slug || slug.length > MAX_MODULE_SLUG || !MODULE_SLUG.test(slug)) return "";
  return slug;
}

function notFound() {
  return { ok: false, status: 404, body: { ok: false, error: "not_found" } };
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

function card(fields, keys) {
  const out = {};
  (keys || CARD_KEYS).forEach(function (key) {
    out[key] = fields[key];
  });
  return out;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function ownRows(rows, userId) {
  return asArray(rows).filter(function (row) {
    return !row.user_id || row.user_id === userId;
  });
}

function domainSummary(domain) {
  return domain ? { slug: domain.slug, title_en: domain.title_en, title_hi: domain.title_hi || null } : null;
}

function dimensionIndex(dimensions) {
  return new Map(
    dimensions.map(function (d, index) {
      return [String(d.id), { key: d.key, order: index }];
    })
  );
}

function dimensionKeys(dimensionById, dimensionIds) {
  const found = [];
  asArray(dimensionIds).forEach(function (id) {
    const dim = dimensionById.get(String(id));
    if (dim && !found.some((d) => d.key === dim.key)) found.push(dim);
  });
  return found
    .sort(function (a, b) {
      return a.order - b.order;
    })
    .map(function (d) {
      return d.key;
    });
}

function dimensionIdsByItem(links) {
  const byItem = new Map();
  asArray(links).forEach(function (link) {
    const key = String(link.learning_item_id);
    const list = byItem.get(key) || [];
    list.push(link.dimension_id);
    byItem.set(key, list);
  });
  return byItem;
}

/** Card fields shared by library cards and related-module cards. */
function baseCardFields(row, domainById, dimensionById, dimsByItem) {
  return {
    slug: row.slug,
    module_code: row.module_code || null,
    title: row.title || "",
    summary: row.summary || "",
    language: row.language === "hi" ? "hi" : "en",
    estimated_minutes: cleanMinutes(row.estimated_minutes),
    knowledge_domain: domainSummary(domainById.get(String(row.knowledge_domain_id))),
    hos_dimensions: dimensionKeys(dimensionById, dimsByItem.get(String(row.id))),
    main_media_kind: MEDIA_KINDS.indexOf(row.main_media_kind) !== -1 ? row.main_media_kind : "none",
    knowledge_types: cleanKnowledgeTypes(row.knowledge_types)
  };
}

function cleanText(value, max) {
  if (typeof value !== "string") return "";
  const text = value.replace(CONTROL_CHARS, "").trim();
  return text.length > max ? text.slice(0, max) : text;
}

function cleanTextList(value, limit) {
  return asArray(value)
    .map(function (item) {
      return cleanText(item, MAX_LIST_ITEM);
    })
    .filter(Boolean)
    .slice(0, limit);
}

/**
 * Each reference is shown as text. A reference whose text holds any link that
 * is not https:// is dropped; otherwise its first https:// link becomes `url`.
 */
function cleanReferences(value) {
  const out = [];
  cleanTextList(value, LIST_LIMITS.references_list).forEach(function (text) {
    if (/(^|[^a-z0-9])(javascript|vbscript|data):/i.test(text)) return;
    const links = text.match(/[a-z][a-z0-9+.-]*:\/\/[^\s]*/gi) || [];
    if (links.some((link) => link.toLowerCase().indexOf("https://") !== 0)) return;
    let url = links.length ? links[0].replace(/[.,;:!?)\]]+$/, "") : null;
    if (url && (url.length > MAX_URL || url.length <= "https://".length || /["'<>\\()]/.test(url))) url = null;
    out.push({ text: text, url: url });
  });
  return out;
}

function practiceMinutes(seconds) {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.round(n / 60)) : null;
}

function neighbourLink(row) {
  return row ? { slug: row.slug, title: row.title || "", language: row.language === "hi" ? "hi" : "en" } : null;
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
    const progressRows = ownRows(await store.listLearningProgressForUser(userId, MEMBER_ROWS_LIMIT), userId);
    const savedRows = ownRows(await store.listSavedLearningItemsForUser(userId, MEMBER_ROWS_LIMIT), userId);
    const viewedRows = ownRows(await store.listRecentlyViewedLearningForUser(userId, MEMBER_ROWS_LIMIT), userId);

    const domainById = new Map(
      domains.map(function (d) {
        return [String(d.id), d];
      })
    );
    const dimensionById = dimensionIndex(dimensions);
    const dimsByItem = dimensionIdsByItem(links);

    const modules = rows.map(function (row) {
      const progressRow = progressFor(progressRows, row);
      const lastViewedAt = lastViewedFor(viewedRows, row);
      return card(
        Object.assign(baseCardFields(row, domainById, dimensionById, dimsByItem), {
          saved: savedFor(savedRows, row),
          progress: progressState(progressRow, lastViewedAt),
          last_viewed_at: lastViewedAt
        })
      );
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

  /**
   * One module page. Anything that is not a published free_member module
   * (draft, in review, archived, unknown or malformed slug) gets the same 404.
   */
  async function moduleForMember(user, rawSlug) {
    if (!user || !user.id) {
      return { ok: false, status: 401, body: { ok: false, error: "unauthorized" } };
    }
    const userId = user.id;
    const slug = cleanModuleSlug(rawSlug);
    if (!slug) return notFound();

    const row = await store.getPublishedModuleForMember(slug);
    if (!isMemberModule(row) || row.slug !== slug) return notFound();

    const domains = asArray(await store.listKnowledgeDomains());
    const dimensions = asArray(await store.listHosDimensions()).slice().sort(bySortOrder);
    const links = (await store.listModuleLinks(row.id)) || {};
    const practiceIds = asArray(links.practice_ids);
    const relatedIds = asArray(links.related_ids).filter(function (id) {
      return String(id) !== String(row.id);
    });

    const practices = practiceIds.length ? asArray(await store.listPublishedPracticesByIds(practiceIds)) : [];
    const relatedRows = relatedIds.length
      ? asArray(await store.listPublishedModulesByIds(relatedIds)).filter(isMemberModule)
      : [];
    const relatedLinks = relatedRows.length
      ? asArray(
          await store.listLearningItemDimensionLinks(
            relatedRows.map(function (r) {
              return r.id;
            })
          )
        )
      : [];
    const domainRows = row.knowledge_domain_id
      ? asArray(await store.listPublishedModulesInDomain(row.knowledge_domain_id)).filter(isMemberModule)
      : [];

    const progressRows = ownRows(await store.listLearningProgressForUser(userId, MEMBER_ROWS_LIMIT), userId);
    const savedRows = ownRows(await store.listSavedLearningItemsForUser(userId, MEMBER_ROWS_LIMIT), userId);
    const viewedRows = ownRows(await store.listRecentlyViewedLearningForUser(userId, MEMBER_ROWS_LIMIT), userId);

    const domainById = new Map(
      domains.map(function (d) {
        return [String(d.id), d];
      })
    );
    const dimensionById = dimensionIndex(dimensions);

    const moduleBody = {
      slug: row.slug,
      module_code: row.module_code || null,
      title: row.title || "",
      summary: row.summary || "",
      language: row.language === "hi" ? "hi" : "en",
      estimated_minutes: cleanMinutes(row.estimated_minutes),
      knowledge_domain: domainSummary(domainById.get(String(row.knowledge_domain_id))),
      hos_dimensions: dimensionKeys(dimensionById, links.dimension_ids),
      main_media_kind: "none",
      written_html: renderLearningMarkdown(typeof row.written_content === "string" ? row.written_content : ""),
      key_insights: cleanTextList(row.key_insights, LIST_LIMITS.key_insights),
      reflection_questions: cleanTextList(row.reflection_questions, LIST_LIMITS.reflection_questions),
      daily_action: cleanText(row.daily_action, 500) || null,
      references_list: cleanReferences(row.references_list),
      knowledge_types: cleanKnowledgeTypes(row.knowledge_types),
      author_name: cleanText(row.author_name, 120) || null,
      reviewer_name: cleanText(row.reviewer_name, 120) || null,
      last_reviewed_at: row.last_reviewed_at || null
    };
    // Hosted media is not supported on the member page yet, so only YouTube shows.
    if (row.main_media_kind === "youtube" && typeof row.youtube_video_id === "string" && YOUTUBE_ID.test(row.youtube_video_id)) {
      moduleBody.main_media_kind = "youtube";
      moduleBody.youtube_video_id = row.youtube_video_id;
    }
    const expertName = cleanText(row.expert_reviewer_name, 120);
    if (expertName) moduleBody.expert_reviewer_name = expertName;
    if (EXPERT_TYPES.indexOf(row.expert_type) !== -1) moduleBody.expert_type = row.expert_type;

    const relatedDims = dimensionIdsByItem(relatedLinks);
    const relatedOrder = new Map(
      relatedIds.map(function (id, index) {
        return [String(id), index];
      })
    );
    const relatedModules = relatedRows
      .slice()
      .sort(function (a, b) {
        return relatedOrder.get(String(a.id)) - relatedOrder.get(String(b.id)) || bySortOrder(a, b);
      })
      .map(function (r) {
        return card(baseCardFields(r, domainById, dimensionById, relatedDims), RELATED_CARD_KEYS);
      });

    const relatedPractices = practices
      .filter(function (p) {
        return p && p.slug && p.publication_status === "published" && p.is_published === true;
      })
      .sort(function (a, b) {
        return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || String(a.title).localeCompare(String(b.title));
      })
      .map(function (p) {
        return { slug: p.slug, title: p.title || "", minutes: practiceMinutes(p.duration_seconds), href: playerHref(p.slug) };
      });

    const ordered = domainRows.slice().sort(function (a, b) {
      return (Number(a.sequence_number) || 0) - (Number(b.sequence_number) || 0);
    });
    const at = ordered.findIndex(function (r) {
      return String(r.id) === String(row.id);
    });

    const progressRow = progressFor(progressRows, row);
    const lastViewedAt = lastViewedFor(viewedRows, row);

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        view: "module",
        module: moduleBody,
        member: {
          saved: savedFor(savedRows, row),
          progress: progressState(progressRow, lastViewedAt),
          last_viewed_at: lastViewedAt
        },
        related_practices: relatedPractices,
        related_modules: relatedModules,
        previous: at > 0 ? neighbourLink(ordered[at - 1]) : null,
        next: at !== -1 && at < ordered.length - 1 ? neighbourLink(ordered[at + 1]) : null
      }
    };
  }

  return { libraryForMember: libraryForMember, moduleForMember: moduleForMember };
}

module.exports = {
  createLearningLibraryService,
  isPublishedModule,
  isMemberModule,
  cleanModuleSlug,
  cleanReferences,
  progressState,
  CARD_KEYS,
  RELATED_CARD_KEYS,
  MODULE_KEYS,
  MODULE_OPTIONAL_KEYS,
  PROGRESS_STATES,
  LIBRARY_LIMIT,
  MEMBER_ROWS_LIMIT,
  MAX_MODULE_SLUG
};
