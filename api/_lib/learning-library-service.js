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

/* ---------- member pages: Saved, history, Home card, progress count (Step 6) ---------- */

function moduleHref(slug) {
  return "/app/learn/module/?m=" + encodeURIComponent(String(slug || ""));
}

function bySequence(a, b) {
  return (Number(a.sequence_number) || 0) - (Number(b.sequence_number) || 0);
}

function laterIso(a, b) {
  if (!a) return b ? String(b) : null;
  if (!b) return String(a);
  return String(b) > String(a) ? String(b) : String(a);
}

/**
 * Per published module: when the member declared it completed, when they last
 * opened it, and whether they have any progress row for it. Rows are matched
 * by item id first, then by slug.
 */
function memberModuleState(modules, progressRows, viewedRows) {
  const declaredById = new Map();
  const declaredByKey = new Map();
  const touchedIds = new Set();
  const touchedKeys = new Set();
  progressRows.forEach(function (row) {
    if (LEARNING_PROGRESS_KINDS.indexOf(String(row.content_kind || "")) === -1) return;
    if (row.content_id) touchedIds.add(String(row.content_id));
    if (row.content_key) touchedKeys.add(String(row.content_key));
    if (!row.declared_completed_at) return;
    if (row.content_id) {
      declaredById.set(String(row.content_id), laterIso(declaredById.get(String(row.content_id)), row.declared_completed_at));
    }
    if (row.content_key) {
      declaredByKey.set(String(row.content_key), laterIso(declaredByKey.get(String(row.content_key)), row.declared_completed_at));
    }
  });
  const viewedById = new Map();
  const viewedByKey = new Map();
  viewedRows.forEach(function (row) {
    if (!row.viewed_at) return;
    if (row.item_id) viewedById.set(String(row.item_id), laterIso(viewedById.get(String(row.item_id)), row.viewed_at));
    if (row.item_key) viewedByKey.set(String(row.item_key), laterIso(viewedByKey.get(String(row.item_key)), row.viewed_at));
  });

  const declared = new Map();
  const viewed = new Map();
  const touched = new Set();
  modules.forEach(function (m) {
    const id = String(m.id);
    const doneAt = declaredById.get(id) || declaredByKey.get(m.slug) || null;
    if (doneAt) declared.set(id, doneAt);
    const seenAt = laterIso(viewedById.get(id), viewedByKey.get(m.slug));
    if (seenAt) viewed.set(id, seenAt);
    if (touchedIds.has(id) || touchedKeys.has(m.slug)) touched.add(id);
  });
  return {
    declared: declared,
    viewed: viewed,
    progressOf: function (m) {
      const id = String(m.id);
      if (declared.has(id)) return "completed";
      if (viewed.has(id) || touched.has(id)) return "in_progress";
      return "not_started";
    }
  };
}

const SAVED_MODULE_KEYS = [
  "item_kind",
  "item_id",
  "available",
  "slug",
  "title",
  "href",
  "knowledge_domain",
  "estimated_minutes",
  "language",
  "progress",
  "saved_at"
];
// A saved module that is no longer published: only what Remove needs.
const SAVED_UNAVAILABLE_KEYS = ["item_kind", "item_id", "available", "saved_at"];
const HISTORY_LIMIT = 50;
const HISTORY_KEYS = ["slug", "title", "href", "language", "activity", "at"];
const CONTINUE_MODULE_KEYS = ["slug", "title", "language", "estimated_minutes", "href"];
const RECENT_MODULE_KEYS = ["slug", "title", "language", "href"];
const SUGGESTED_MODULE_KEYS = ["slug", "title", "language", "estimated_minutes", "knowledge_domain", "href"];
const MAX_SUGGESTED_MODULES = 3;

// Part 7 Step 9 pathways. A pathway is shown only while published; inside it
// only published free_member modules are shown and counted.
const PATHWAY_LIST_KEYS = ["slug", "title", "summary", "language", "completed", "total", "href"];
const PATHWAY_KEYS = ["slug", "title", "summary", "language"];
const PATHWAY_NEXT_KEYS = ["slug", "title", "language", "href"];
const PATHWAY_PART_OF_KEYS = ["slug", "title", "language", "href"];
const PATHWAY_LIMIT = 100;
const MAX_PART_OF = 5;

function pathwayHref(slug) {
  return "/app/learn/pathway/?p=" + encodeURIComponent(String(slug || ""));
}

function isPublishedPathway(row) {
  return !!row && row.publication_status === "published";
}

function byPathwayOrder(a, b) {
  const sa = Number(a.sort_order) || 0;
  const sb = Number(b.sort_order) || 0;
  if (sa !== sb) return sa - sb;
  return String(a.title || "").localeCompare(String(b.title || ""));
}

function itemIdsInOrder(items, pathwayId) {
  return asArray(items)
    .filter(function (row) {
      return String(row.pathway_id) === String(pathwayId);
    })
    .slice()
    .sort(function (a, b) {
      return (Number(a.position) || 0) - (Number(b.position) || 0);
    })
    .map(function (row) {
      return String(row.learning_item_id);
    });
}

/**
 * options.listPublishedModuleIndex lets one request (Home) share a single
 * module index read between this service and the recommendations.
 */
function createLearningLibraryService(store, options) {
  const listModuleIndex =
    (options && options.listPublishedModuleIndex) ||
    function (limit) {
      return store.listPublishedModuleIndex(limit);
    };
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
        next: at !== -1 && at < ordered.length - 1 ? neighbourLink(ordered[at + 1]) : null,
        pathways: await partOfPathways(row.id)
      }
    };
  }

  /** "Part of": published pathways that list this (published) module. */
  async function partOfPathways(moduleId) {
    const ids = new Set(asArray(await store.listPathwayIdsForItem(moduleId)).map(String));
    if (!ids.size) return [];
    return asArray(await store.listPublishedPathways(PATHWAY_LIMIT))
      .filter(function (p) {
        return isPublishedPathway(p) && ids.has(String(p.id));
      })
      .sort(byPathwayOrder)
      .slice(0, MAX_PART_OF)
      .map(function (p) {
        return card(
          { slug: p.slug, title: p.title || "", language: p.language === "hi" ? "hi" : "en", href: pathwayHref(p.slug) },
          PATHWAY_PART_OF_KEYS
        );
      });
  }

  /**
   * Pathway cards for /app/learn/: "X of N completed", where N is the number of
   * published free_member modules in the pathway now and X is this member's
   * declared completions among them. A pathway with no such module is not listed.
   */
  async function pathwaysForMember(user) {
    if (!user || !user.id) {
      return { ok: false, status: 401, body: { ok: false, error: "unauthorized" } };
    }
    const rows = asArray(await store.listPublishedPathways(PATHWAY_LIMIT)).filter(isPublishedPathway).sort(byPathwayOrder);
    if (!rows.length) return { ok: true, status: 200, body: { ok: true, view: "pathways", pathways: [] } };
    const items = asArray(
      await store.listPathwayItems(
        rows.map(function (p) {
          return p.id;
        })
      )
    );
    const data = await loadMemberModules(user.id, { viewed: false });
    const pathways = [];
    rows.forEach(function (p) {
      const visible = itemIdsInOrder(items, p.id).filter(function (moduleId) {
        return data.byId.has(moduleId);
      });
      if (!visible.length) return;
      const completed = visible.filter(function (moduleId) {
        return data.state.declared.has(moduleId);
      }).length;
      pathways.push(
        card(
          {
            slug: p.slug,
            title: p.title || "",
            summary: p.description || "",
            language: p.language === "hi" ? "hi" : "en",
            completed: completed,
            total: visible.length,
            href: pathwayHref(p.slug)
          },
          PATHWAY_LIST_KEYS
        )
      );
    });
    return { ok: true, status: 200, body: { ok: true, view: "pathways", pathways: pathways } };
  }

  /**
   * One pathway page: ordered module cards (library card keys, no lesson text),
   * progress and the first module not completed. Unknown, draft, in review,
   * unpublished, archived or empty pathways all get the same 404 as modules.
   */
  async function pathwayForMember(user, rawSlug) {
    if (!user || !user.id) {
      return { ok: false, status: 401, body: { ok: false, error: "unauthorized" } };
    }
    const userId = user.id;
    const slug = cleanModuleSlug(rawSlug);
    if (!slug) return notFound();
    const row = await store.getPublishedPathwayBySlug(slug);
    if (!isPublishedPathway(row) || row.slug !== slug) return notFound();

    const ids = itemIdsInOrder(await store.listPathwayItems([row.id]), row.id);
    const moduleRows = ids.length ? asArray(await store.listPublishedModulesByIds(ids)).filter(isMemberModule) : [];
    if (!moduleRows.length) return notFound();
    const byId = new Map(
      moduleRows.map(function (m) {
        return [String(m.id), m];
      })
    );
    const ordered = ids
      .filter(function (moduleId) {
        return byId.has(moduleId);
      })
      .map(function (moduleId) {
        return byId.get(moduleId);
      });

    const domains = asArray(await store.listKnowledgeDomains());
    const dimensions = asArray(await store.listHosDimensions()).slice().sort(bySortOrder);
    const links = asArray(
      await store.listLearningItemDimensionLinks(
        ordered.map(function (m) {
          return m.id;
        })
      )
    );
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

    const modules = ordered.map(function (m) {
      const lastViewedAt = lastViewedFor(viewedRows, m);
      return card(
        Object.assign(baseCardFields(m, domainById, dimensionById, dimsByItem), {
          saved: savedFor(savedRows, m),
          progress: progressState(progressFor(progressRows, m), lastViewedAt),
          last_viewed_at: lastViewedAt
        })
      );
    });
    const nextCard = modules.find(function (m) {
      return m.progress !== "completed";
    });

    return {
      ok: true,
      status: 200,
      body: {
        ok: true,
        view: "pathway",
        pathway: card(
          { slug: row.slug, title: row.title || "", summary: row.description || "", language: row.language === "hi" ? "hi" : "en" },
          PATHWAY_KEYS
        ),
        modules: modules,
        progress: {
          completed: modules.filter(function (m) {
            return m.progress === "completed";
          }).length,
          total: modules.length
        },
        next: nextCard
          ? card(
              { slug: nextCard.slug, title: nextCard.title, language: nextCard.language, href: moduleHref(nextCard.slug) },
              PATHWAY_NEXT_KEYS
            )
          : null
      }
    };
  }

  /** Published free_member modules by sequence, plus this member's own rows, read in parallel. */
  async function loadMemberModules(userId, opts) {
    const o = opts || {};
    const reads = await Promise.all([
      listModuleIndex(LIBRARY_LIMIT),
      o.progress === false ? [] : store.listLearningProgressForUser(userId, MEMBER_ROWS_LIMIT),
      o.viewed === false ? [] : store.listRecentlyViewedLearningForUser(userId, MEMBER_ROWS_LIMIT),
      o.domains ? store.listKnowledgeDomains() : []
    ]);
    const modules = asArray(reads[0]).filter(isMemberModule).slice().sort(bySequence);
    const byId = new Map(
      modules.map(function (m) {
        return [String(m.id), m];
      })
    );
    const domainById = new Map(
      asArray(reads[3]).map(function (d) {
        return [String(d.id), d];
      })
    );
    return {
      modules: modules,
      byId: byId,
      domainById: domainById,
      state: memberModuleState(modules, ownRows(reads[1], userId), ownRows(reads[2], userId))
    };
  }

  /**
   * Saved learning rows for the Saved list, in the order given. A row whose
   * module is no longer a published free_member module keeps only the fields
   * Remove needs: no title, slug, link or anything else from the module.
   */
  async function savedModulesForMember(userId, savedRows) {
    const rows = ownRows(savedRows, userId).filter(function (row) {
      return row.item_kind === "learning_item";
    });
    if (!userId || !rows.length) return [];
    const data = await loadMemberModules(userId, { domains: true });
    return rows.map(function (row) {
      const m = data.byId.get(String(row.item_id));
      if (!m) {
        return card({ item_kind: "learning_item", item_id: row.item_id, available: false, saved_at: row.saved_at || null }, SAVED_UNAVAILABLE_KEYS);
      }
      return card(
        {
          item_kind: "learning_item",
          item_id: row.item_id,
          available: true,
          slug: m.slug,
          title: m.title || "",
          href: moduleHref(m.slug),
          knowledge_domain: domainSummary(data.domainById.get(String(m.knowledge_domain_id))),
          estimated_minutes: cleanMinutes(m.estimated_minutes),
          language: m.language === "hi" ? "hi" : "en",
          progress: data.state.progressOf(m),
          saved_at: row.saved_at || null
        },
        SAVED_MODULE_KEYS
      );
    });
  }

  /** Opened (last open) and Completed entries for published modules, newest first. */
  async function learningHistoryForMember(userId, limit) {
    if (!userId) return [];
    const data = await loadMemberModules(userId);
    const entries = [];
    data.modules.forEach(function (m) {
      const base = { slug: m.slug, title: m.title || "", href: moduleHref(m.slug), language: m.language === "hi" ? "hi" : "en" };
      const openedAt = data.state.viewed.get(String(m.id));
      const completedAt = data.state.declared.get(String(m.id));
      if (openedAt) entries.push(card(Object.assign({ activity: "opened", at: openedAt }, base), HISTORY_KEYS));
      if (completedAt) entries.push(card(Object.assign({ activity: "completed", at: completedAt }, base), HISTORY_KEYS));
    });
    return entries
      .sort(function (a, b) {
        if (a.at !== b.at) return String(b.at).localeCompare(String(a.at));
        return a.activity === b.activity ? 0 : a.activity === "completed" ? -1 : 1;
      })
      .slice(0, Math.max(1, Math.min(HISTORY_LIMIT, Number(limit) || HISTORY_LIMIT)));
  }

  /**
   * Home card. "continue": the most recently opened module not completed.
   * "start": otherwise the first module by sequence not completed.
   * "all_done": every published module is completed. null: none published.
   */
  async function continueLearningForMember(userId) {
    if (!userId) return null;
    return continueCard(await loadMemberModules(userId));
  }

  /** Home: the card plus the published slugs (weekly activity hides other modules), from one read. */
  async function homeLearningForMember(userId) {
    if (!userId) return { continue_learning: null, published_slugs: new Set() };
    const data = await loadMemberModules(userId);
    return {
      continue_learning: continueCard(data),
      published_slugs: new Set(
        data.modules.map(function (m) {
          return m.slug;
        })
      )
    };
  }

  function continueCard(data) {
    if (!data.modules.length) return null;
    const open = data.modules.filter(function (m) {
      return !data.state.declared.has(String(m.id));
    });
    if (!open.length) return { mode: "all_done", module: null, href: "/app/learn/" };
    let pick = null;
    let pickAt = null;
    open.forEach(function (m) {
      const at = data.state.viewed.get(String(m.id));
      if (at && (!pickAt || String(at) > pickAt)) {
        pick = m;
        pickAt = String(at);
      }
    });
    const mode = pick ? "continue" : "start";
    const chosen = pick || open[0];
    return {
      mode: mode,
      module: card(
        {
          slug: chosen.slug,
          title: chosen.title || "",
          language: chosen.language === "hi" ? "hi" : "en",
          estimated_minutes: cleanMinutes(chosen.estimated_minutes),
          href: moduleHref(chosen.slug)
        },
        CONTINUE_MODULE_KEYS
      ),
      href: moduleHref(chosen.slug)
    };
  }

  /**
   * "X of N modules completed": X counts only this member's declared
   * completions of modules that are published now; N is the published count.
   * completed_at is for the dashboard's date ranges and is not sent as is.
   */
  async function moduleCompletionForMember(userId) {
    if (!userId) return { published: 0, completed: 0, completed_at: [] };
    const data = await loadMemberModules(userId, { viewed: false });
    const completedAt = Array.from(data.state.declared.values());
    return { published: data.modules.length, completed: completedAt.length, completed_at: completedAt };
  }

  /** Published free_member modules by id, for the Recently viewed list. */
  async function publishedModuleLinks() {
    const rows = asArray(await listModuleIndex(LIBRARY_LIMIT)).filter(isMemberModule);
    return new Map(
      rows.map(function (m) {
        return [
          String(m.id),
          card({ slug: m.slug, title: m.title || "", language: m.language === "hi" ? "hi" : "en", href: moduleHref(m.slug) }, RECENT_MODULE_KEYS)
        ];
      })
    );
  }

  /**
   * Check-in "Learn more": ranked is [{ slug, weight }]. Returns cards for the
   * published free_member modules among them that this member has not declared
   * completed, highest weight first, then library (sequence) order. At most 3.
   * Card fields only: never lesson text, reviewer or approver data.
   */
  async function suggestedModulesForMember(userId, ranked, limit) {
    const weightOf = new Map();
    asArray(ranked).forEach(function (r) {
      if (!r || typeof r.slug !== "string" || !r.slug) return;
      const w = Number(r.weight) || 0;
      if (!weightOf.has(r.slug) || w > weightOf.get(r.slug)) weightOf.set(r.slug, w);
    });
    if (!userId || !weightOf.size) return [];
    const max = Math.max(1, Math.min(MAX_SUGGESTED_MODULES, Number(limit) || MAX_SUGGESTED_MODULES));
    const data = await loadMemberModules(userId, { viewed: false, domains: true });
    const candidates = data.modules
      .filter(function (m) {
        return weightOf.has(m.slug) && isMemberModule(m) && !data.state.declared.has(String(m.id));
      })
      .sort(function (a, b) {
        return weightOf.get(b.slug) - weightOf.get(a.slug) || bySequence(a, b);
      });
    const out = [];
    candidates.slice(0, max).forEach(function (m) {
      out.push(
        card(
          {
            slug: m.slug,
            title: m.title || "",
            language: m.language === "hi" ? "hi" : "en",
            estimated_minutes: cleanMinutes(m.estimated_minutes),
            knowledge_domain: domainSummary(data.domainById.get(String(m.knowledge_domain_id))),
            href: moduleHref(m.slug)
          },
          SUGGESTED_MODULE_KEYS
        )
      );
    });
    return out;
  }

  return {
    libraryForMember: libraryForMember,
    moduleForMember: moduleForMember,
    pathwaysForMember: pathwaysForMember,
    pathwayForMember: pathwayForMember,
    savedModulesForMember: savedModulesForMember,
    learningHistoryForMember: learningHistoryForMember,
    continueLearningForMember: continueLearningForMember,
    homeLearningForMember: homeLearningForMember,
    moduleCompletionForMember: moduleCompletionForMember,
    publishedModuleLinks: publishedModuleLinks,
    suggestedModulesForMember: suggestedModulesForMember
  };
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
  SAVED_MODULE_KEYS,
  SAVED_UNAVAILABLE_KEYS,
  HISTORY_KEYS,
  HISTORY_LIMIT,
  CONTINUE_MODULE_KEYS,
  RECENT_MODULE_KEYS,
  SUGGESTED_MODULE_KEYS,
  MAX_SUGGESTED_MODULES,
  PATHWAY_LIST_KEYS,
  PATHWAY_KEYS,
  PATHWAY_NEXT_KEYS,
  PATHWAY_PART_OF_KEYS,
  memberModuleState,
  moduleHref,
  pathwayHref,
  PROGRESS_STATES,
  LIBRARY_LIMIT,
  MEMBER_ROWS_LIMIT,
  MAX_MODULE_SLUG
};
