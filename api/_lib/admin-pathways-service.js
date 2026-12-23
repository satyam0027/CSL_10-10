"use strict";

/**
 * Admin learning pathways (Part 7 Step 9). Server side only.
 * A pathway is an ordered list of existing modules (learning_pathway_items).
 * Members see a pathway only while it is published, and inside it only the
 * modules that are published free_member modules at that moment.
 * Access is always free_member: there is no access, price or certificate field.
 * Audit rows carry ids and counts only, never titles or summaries.
 */

const { writeAudit } = require("./audit");
const { safeLog } = require("./safe-log");
const { isMemberModule } = require("./learning-library-service");

const STATUSES = ["draft", "in_review", "published", "unpublished", "archived"];
const LANGUAGES = ["en", "hi"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const REVIEW_MARKER_PATTERN = /\[\s*review\s+needed\s*\]/i;
const MAX_SLUG = 80;
const SLUG_ATTEMPTS = 20;
const MAX_MODULES = 30;
const MIN_PUBLISHED_MODULES = 2;
const LIMITS = { title: 120, summary: 500 };
const FIELDS = ["title", "slug", "summary", "language"];
const STALE_MESSAGE = "This pathway was changed by someone else. Reload and try again.";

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

function has(obj, key) {
  return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function cleanText(value, multiline) {
  let text = String(value == null ? "" : value)
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL_CHARS, "");
  if (!multiline) text = text.replace(/[\n\t]+/g, " ");
  return text.trim();
}

function boundedText(value, max, label, multiline) {
  if (value == null) return { value: null };
  if (typeof value !== "string" && typeof value !== "number") {
    return { error: deny(400, "invalid_field", label + " must be text.") };
  }
  const text = cleanText(value, multiline);
  if (text.length > max) {
    return { error: deny(400, "too_long", label + " must be " + max + " characters or fewer.", { field: label }) };
  }
  return { value: text || null };
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, "");
}

function shortCode(err) {
  const code = err && err.code ? String(err.code) : "";
  return /^[A-Za-z0-9_]{1,16}$/.test(code) ? code : "unknown";
}

function statusOf(row) {
  return String((row && row.publication_status) || "draft");
}

function statusLabel(status) {
  return status === "in_review" ? "in review" : status;
}

function dbErrorResult(err) {
  const code = err && err.code ? String(err.code) : "";
  const message = err && err.message ? String(err.message) : "";
  if (code === "23505" && message.indexOf("learning_pathway_items") !== -1) {
    return deny(400, "duplicate_module", "A module can appear only once in a pathway.");
  }
  if (code === "23505") return deny(409, "slug_taken", "That slug is already in use. Choose another.");
  if (message.indexOf("learning_pathways_slug_format") !== -1) {
    return deny(400, "invalid_slug", "The URL slug may use lowercase letters, numbers and single hyphens (up to 80 characters).");
  }
  if (message.indexOf("learning_pathways_language_check") !== -1) {
    return deny(400, "invalid_language", "Language must be en or hi.");
  }
  if (message.indexOf("learning_pathways_publication_status_check") !== -1) {
    return deny(400, "invalid_status", "Status must be one of: " + STATUSES.join(", ") + ".");
  }
  return null;
}

function reviewMarkers(row) {
  const found = [];
  if (REVIEW_MARKER_PATTERN.test(String((row && row.title) || ""))) found.push("title");
  if (REVIEW_MARKER_PATTERN.test(String((row && row.description) || ""))) found.push("summary");
  return found;
}

/** Ordered module ids from item rows (position order). */
function orderedIds(items, pathwayId) {
  return asArray(items)
    .filter(function (row) {
      return pathwayId == null || String(row.pathway_id) === String(pathwayId);
    })
    .slice()
    .sort(function (a, b) {
      return (Number(a.position) || 0) - (Number(b.position) || 0);
    })
    .map(function (row) {
      return String(row.learning_item_id);
    });
}

function moduleIndex(moduleRows) {
  return new Map(
    asArray(moduleRows).map(function (m) {
      return [String(m.id), m];
    })
  );
}

function publishedCount(ids, byId) {
  return ids.filter(function (moduleId) {
    return isMemberModule(byId.get(moduleId));
  }).length;
}

/** What still blocks publishing. Draft modules may be listed, but at least 2 must be published now. */
function publishGaps(row, ids, byId) {
  const missing = [];
  if (!cleanText(row && row.title)) missing.push("title");
  if (!SLUG.test(String((row && row.slug) || ""))) missing.push("slug");
  if (ids.length < MIN_PUBLISHED_MODULES) missing.push("at least 2 modules");
  if (publishedCount(ids, byId) < MIN_PUBLISHED_MODULES) missing.push("at least 2 published modules");
  return missing;
}

function submitGaps(row, ids) {
  const missing = [];
  if (!cleanText(row && row.title)) missing.push("title");
  if (!SLUG.test(String((row && row.slug) || ""))) missing.push("slug");
  if (ids.length < MIN_PUBLISHED_MODULES) missing.push("at least 2 modules");
  return missing;
}

function adminPathwayRow(row, ids, byId) {
  const list = asArray(ids);
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.description || null,
    language: row.language === "hi" ? "hi" : "en",
    publication_status: statusOf(row),
    access_level: "free_member",
    sort_order: Number(row.sort_order) || 0,
    updated_at: row.updated_at || null,
    module_ids: list.slice(),
    modules: list.map(function (moduleId) {
      const m = byId.get(moduleId);
      return {
        id: moduleId,
        module_code: (m && m.module_code) || null,
        title: (m && m.title) || null,
        slug: (m && m.slug) || null,
        publication_status: (m && m.publication_status) || null,
        member_visible: isMemberModule(m)
      };
    }),
    module_count: list.length,
    published_module_count: publishedCount(list, byId),
    missing: publishGaps(row, list, byId),
    review_markers: reviewMarkers(row)
  };
}

function listPathwayRow(row, ids, byId) {
  const list = asArray(ids);
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    language: row.language === "hi" ? "hi" : "en",
    publication_status: statusOf(row),
    module_count: list.length,
    published_module_count: publishedCount(list, byId),
    updated_at: row.updated_at || null
  };
}

function bySortThenTitle(a, b) {
  const sa = Number(a.sort_order) || 0;
  const sb = Number(b.sort_order) || 0;
  if (sa !== sb) return sa - sb;
  return String(a.title || "").localeCompare(String(b.title || ""));
}

/** Allow-listed, length-limited fields. create=true requires title and language. */
function parseFields(fields, create) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
    return { error: deny(400, "fields_required", "Send the pathway fields.") };
  }
  const unknown = Object.keys(fields).filter(function (key) {
    return FIELDS.indexOf(key) === -1;
  });
  if (unknown.length) {
    return {
      error: deny(400, "field_not_allowed", "A pathway takes only: " + FIELDS.join(", ") + ".", {
        fields: unknown.slice(0, 10).map(function (key) {
          return String(key).slice(0, 40);
        })
      })
    };
  }
  const patch = {};
  if (create || has(fields, "title")) {
    const title = boundedText(fields.title, LIMITS.title, "Title", false);
    if (title.error) return { error: title.error };
    if (!title.value) return { error: deny(400, "title_required", "Please enter a title.") };
    patch.title = title.value;
  }
  if (has(fields, "summary")) {
    const summary = boundedText(fields.summary, LIMITS.summary, "Summary", true);
    if (summary.error) return { error: summary.error };
    patch.description = summary.value;
  }
  if (create || has(fields, "language")) {
    const language = String(fields.language == null ? "" : fields.language).trim();
    if (LANGUAGES.indexOf(language) === -1) return { error: deny(400, "invalid_language", "Language must be en or hi.") };
    patch.language = language;
  }
  if (has(fields, "slug") && fields.slug != null && String(fields.slug).trim() !== "") {
    const slug = String(fields.slug).trim();
    if (slug.length > MAX_SLUG || !SLUG.test(slug)) {
      return {
        error: deny(400, "invalid_slug", "The URL slug may use lowercase letters, numbers and single hyphens (up to 80 characters).")
      };
    }
    patch.slug = slug;
  } else if (has(fields, "slug") && !create) {
    return { error: deny(400, "slug_required", "A pathway needs a URL slug.") };
  }
  return { patch: patch };
}

/** Ordered, unique module ids. Duplicates are refused, not merged. */
function parseModuleIds(value) {
  if (!Array.isArray(value)) {
    return { error: deny(400, "invalid_modules", "module_ids must be a list of module ids in order.") };
  }
  if (value.length > MAX_MODULES) {
    return { error: deny(400, "too_many_modules", "A pathway can have at most " + MAX_MODULES + " modules.") };
  }
  const ids = [];
  for (let i = 0; i < value.length; i += 1) {
    const moduleId = String(value[i] == null ? "" : value[i]).trim().toLowerCase();
    if (!UUID.test(moduleId)) {
      return { error: deny(400, "invalid_modules", "module_ids contains a value that is not a valid id.") };
    }
    if (ids.indexOf(moduleId) !== -1) {
      return { error: deny(400, "duplicate_module", "A module can appear only once in a pathway.", { module_id: moduleId }) };
    }
    ids.push(moduleId);
  }
  return { value: ids };
}

function createAdminPathwaysService(deps) {
  const store = deps.store;
  const audit = deps.writeAudit || writeAudit;
  const log = deps.safeLog || safeLog;

  function logFailure(reason, err) {
    log("admin_pathways:fail", err ? { reason: reason, db_code: shortCode(err) } : { reason: reason });
  }

  async function auditAction(actor, action, pathwayId, details) {
    await audit(store, {
      actor_user_id: actor && actor.user && actor.user.id,
      action: action,
      resource_type: "learning_pathway",
      resource_id: pathwayId || null,
      details: details || {}
    });
  }

  async function loadPathway(pathwayId, input) {
    const id = String(pathwayId || "").trim();
    if (!UUID.test(id)) return { error: deny(400, "pathway_required", "Choose a pathway.") };
    const row = await store.getPathwayById(id);
    if (!row) return { error: deny(404, "not_found", "That pathway was not found.") };
    const expected = input && input.expected_updated_at;
    if (expected != null && expected !== "" && String(expected) !== String(row.updated_at || "")) {
      return { error: deny(409, "stale", STALE_MESSAGE) };
    }
    return { row: row };
  }

  async function itemsOf(row) {
    const ids = orderedIds(await store.listPathwayItems([row.id]), row.id);
    const modules = ids.length ? await store.listModuleStatusByIds(ids) : [];
    return { ids: ids, byId: moduleIndex(modules) };
  }

  /** Compare-and-set on status and updated_at: a concurrent save makes this return stale. */
  async function updateGuarded(row, patch) {
    try {
      const saved = await store.updatePathway(row.id, patch, {
        expected_status: statusOf(row),
        expected_updated_at: row.updated_at || null
      });
      if (!saved) return { error: deny(409, "stale", STALE_MESSAGE) };
      return { saved: saved };
    } catch (err) {
      const mapped = dbErrorResult(err);
      logFailure("pathway_update_failed", err);
      if (mapped) return { error: mapped };
      throw err;
    }
  }

  async function listPathways(filters) {
    const status = String((filters && filters.status) || "").trim();
    if (status && STATUSES.indexOf(status) === -1) {
      return deny(400, "invalid_status", "Status must be one of: " + STATUSES.join(", ") + ".");
    }
    const rows = asArray(await store.listPathwaysAdmin({ status: status || null, limit: 500 })).slice().sort(bySortThenTitle);
    const items = rows.length
      ? await store.listPathwayItems(
          rows.map(function (r) {
            return r.id;
          })
        )
      : [];
    const allIds = Array.from(new Set(orderedIds(items, null)));
    const byId = moduleIndex(allIds.length ? await store.listModuleStatusByIds(allIds) : []);
    return ok({
      ok: true,
      pathways: rows.map(function (row) {
        return listPathwayRow(row, orderedIds(items, row.id), byId);
      })
    });
  }

  async function getPathway(pathwayId) {
    const loaded = await loadPathway(pathwayId);
    if (loaded.error) return loaded.error;
    const parts = await itemsOf(loaded.row);
    return ok({ ok: true, pathway: adminPathwayRow(loaded.row, parts.ids, parts.byId) });
  }

  async function uniqueSlugFrom(base) {
    for (let i = 1; i <= SLUG_ATTEMPTS; i += 1) {
      const suffix = i === 1 ? "" : "-" + i;
      const candidate = base.slice(0, MAX_SLUG - suffix.length).replace(/-+$/g, "") + suffix;
      if (candidate && !(await store.findPathwayBySlug(candidate))) return candidate;
    }
    return null;
  }

  async function createPathway(actor, input) {
    const parsed = parseFields(input && input.fields, true);
    if (parsed.error) return parsed.error;
    const patch = parsed.patch;
    let slug = patch.slug;
    if (slug) {
      if (await store.findPathwayBySlug(slug)) return deny(409, "slug_taken", "That slug is already in use. Choose another.");
    } else {
      slug = await uniqueSlugFrom(slugify(patch.title) || "pathway");
      if (!slug) return deny(409, "slug_taken", "Could not find a free slug. Enter one yourself.");
    }
    let row;
    try {
      row = await store.createPathway({
        slug: slug,
        title: patch.title,
        description: has(patch, "description") ? patch.description : null,
        language: patch.language
      });
    } catch (err) {
      const mapped = dbErrorResult(err);
      logFailure("pathway_create_failed", err);
      if (mapped) return mapped;
      throw err;
    }
    await auditAction(actor, "pathway_create", row.id, { module_count: 0 });
    return ok({ ok: true, pathway: adminPathwayRow(row, [], new Map()) }, 201);
  }

  async function savePathway(actor, pathwayId, input) {
    const loaded = await loadPathway(pathwayId, input);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    const status = statusOf(row);
    if (status === "archived") {
      return deny(400, "archived", "Archived pathways cannot be edited. Move it back to draft first.");
    }
    const parsed = parseFields(input && input.fields, false);
    if (parsed.error) return parsed.error;
    const patch = parsed.patch;
    const changed = Object.keys(patch).filter(function (key) {
      return String(patch[key] == null ? "" : patch[key]) !== String(row[key] == null ? "" : row[key]);
    });
    const parts = await itemsOf(row);
    if (!changed.length) {
      return ok({ ok: true, unchanged: true, pathway: adminPathwayRow(row, parts.ids, parts.byId) });
    }
    if (changed.indexOf("slug") !== -1) {
      if (status === "published") {
        return deny(400, "slug_locked", "The slug of a published pathway cannot change, so member links keep working. Unpublish first.");
      }
      if (await store.findPathwayBySlug(patch.slug)) return deny(409, "slug_taken", "That slug is already in use. Choose another.");
    }
    const next = Object.assign({}, row, patch);
    if (status === "published") {
      const markers = reviewMarkers(next);
      if (markers.length) {
        return deny(400, "edit_refused", "A published pathway cannot contain [REVIEW NEEDED] (in " + markers.join(", ") + ").", {
          review_markers: markers
        });
      }
    }
    const update = {};
    changed.forEach(function (key) {
      update[key] = patch[key];
    });
    const result = await updateGuarded(row, update);
    if (result.error) return result.error;
    await auditAction(actor, "pathway_save", row.id, { status: status, changed_count: changed.length });
    return ok({ ok: true, pathway: adminPathwayRow(result.saved, parts.ids, parts.byId) });
  }

  async function setModules(actor, pathwayId, input) {
    const loaded = await loadPathway(pathwayId, input);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    const status = statusOf(row);
    if (status === "archived") {
      return deny(400, "archived", "Archived pathways cannot be edited. Move it back to draft first.");
    }
    const parsed = parseModuleIds(input && input.module_ids);
    if (parsed.error) return parsed.error;
    const ids = parsed.value;
    const rows = ids.length ? await store.listModuleStatusByIds(ids) : [];
    const byId = moduleIndex(rows);
    const notModules = ids.filter(function (moduleId) {
      const m = byId.get(moduleId);
      return !m || m.item_kind !== "module";
    });
    if (notModules.length) {
      return deny(400, "unknown_module", "Only existing modules can be added to a pathway.", { module_ids: notModules.slice(0, 30) });
    }
    if (status === "published" && publishedCount(ids, byId) < MIN_PUBLISHED_MODULES) {
      return deny(400, "edit_refused", "A published pathway must keep at least 2 published modules. Unpublish it first.", {
        missing: ["at least 2 published modules"]
      });
    }
    const current = await itemsOf(row);
    if (JSON.stringify(current.ids) === JSON.stringify(ids)) {
      return ok({ ok: true, unchanged: true, pathway: adminPathwayRow(row, current.ids, current.byId) });
    }
    // Claims the pathway first (stale check), then rewrites the list.
    const touched = await updateGuarded(row, {});
    if (touched.error) return touched.error;
    try {
      await store.replacePathwayItems(row.id, ids);
    } catch (err) {
      const mapped = dbErrorResult(err);
      logFailure("pathway_items_failed", err);
      if (mapped) return mapped;
      throw err;
    }
    await auditAction(actor, "pathway_modules", row.id, {
      status: status,
      module_count: ids.length,
      published_module_count: publishedCount(ids, byId)
    });
    return ok({ ok: true, pathway: adminPathwayRow(touched.saved, ids, byId) });
  }

  async function changeStatus(actor, row, parts, to, auditName) {
    const result = await updateGuarded(row, { publication_status: to });
    if (result.error) return result.error;
    await auditAction(actor, auditName, row.id, {
      from: statusOf(row),
      to: to,
      module_count: parts.ids.length,
      published_module_count: publishedCount(parts.ids, parts.byId)
    });
    return ok({ ok: true, pathway: adminPathwayRow(result.saved, parts.ids, parts.byId) });
  }

  async function submitForReview(actor, pathwayId, input) {
    const loaded = await loadPathway(pathwayId, input);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    if (statusOf(row) !== "draft") return deny(400, "invalid_status", "Only a draft pathway can be submitted for review.");
    const parts = await itemsOf(row);
    const missing = submitGaps(row, parts.ids);
    if (missing.length) {
      return deny(400, "submit_blocked", "Cannot submit for review yet. Missing: " + missing.join("; ") + ".", { missing: missing });
    }
    return changeStatus(actor, row, parts, "in_review", "pathway_submit_review");
  }

  async function publish(actor, pathwayId, input) {
    const loaded = await loadPathway(pathwayId, input);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    if (statusOf(row) !== "in_review") return deny(400, "invalid_status", "Only a pathway in review can be published.");
    const parts = await itemsOf(row);
    const missing = publishGaps(row, parts.ids, parts.byId);
    const markers = reviewMarkers(row);
    if (markers.length) missing.push("text still marked [REVIEW NEEDED] in " + markers.join(", "));
    if (missing.length) {
      return deny(400, "publish_blocked", "Cannot publish yet. Missing: " + missing.join("; ") + ".", {
        missing: missing,
        review_markers: markers
      });
    }
    return changeStatus(actor, row, parts, "published", "pathway_publish");
  }

  async function unpublish(actor, pathwayId, input) {
    const loaded = await loadPathway(pathwayId, input);
    if (loaded.error) return loaded.error;
    if (statusOf(loaded.row) !== "published") return deny(400, "not_published", "Only a published pathway can be unpublished.");
    return changeStatus(actor, loaded.row, await itemsOf(loaded.row), "unpublished", "pathway_unpublish");
  }

  async function archive(actor, pathwayId, input) {
    const loaded = await loadPathway(pathwayId, input);
    if (loaded.error) return loaded.error;
    if (statusOf(loaded.row) === "archived") return deny(400, "invalid_status", "This pathway is already archived.");
    return changeStatus(actor, loaded.row, await itemsOf(loaded.row), "archived", "pathway_archive");
  }

  async function backToDraft(actor, pathwayId, input) {
    const loaded = await loadPathway(pathwayId, input);
    if (loaded.error) return loaded.error;
    const status = statusOf(loaded.row);
    if (status !== "in_review" && status !== "unpublished" && status !== "archived") {
      return deny(400, "invalid_status", "Only a pathway that is " + ["in review", "unpublished", "archived"].join(", ") + " can go back to draft.", {
        status: statusLabel(status)
      });
    }
    return changeStatus(actor, loaded.row, await itemsOf(loaded.row), "draft", "pathway_back_to_draft");
  }

  return {
    listPathways,
    getPathway,
    createPathway,
    savePathway,
    setModules,
    submitForReview,
    publish,
    unpublish,
    archive,
    backToDraft
  };
}

module.exports = {
  createAdminPathwaysService,
  parseModuleIds,
  publishGaps,
  STATUSES,
  MAX_MODULES,
  MIN_PUBLISHED_MODULES
};
