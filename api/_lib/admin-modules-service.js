"use strict";

/**
 * Admin learning modules CMS (Part 7 Step 2A). Server side only.
 * A module is a public.learning_items row with item_kind = 'module'.
 * Content text is never logged or written to audit rows.
 * The database gate only fires when a module becomes published, so every edit
 * of an in-review or published module is re-checked here.
 */

const { writeAudit } = require("./audit");
const { safeLog } = require("./safe-log");
const {
  renderLearningMarkdown,
  validateLearningMarkdown,
  MAX_MARKDOWN_LENGTH
} = require("./learning-markdown");
const { readImportTable, ALL_COLUMNS: IMPORT_COLUMNS } = require("./module-import-csv");
const { CHECKIN_AREAS, CHECKIN_MAP_KEY, checkinSourceValue } = require("./recommendations");

const CHECKIN_SOURCE_VALUES = CHECKIN_AREAS.map(checkinSourceValue);

const STATUSES = ["draft", "in_review", "published", "unpublished", "archived"];
const LANGUAGES = ["en", "hi"];
const MEDIA_KINDS = ["none", "youtube"];
const EXPERT_TYPES = ["psychology", "medical", "financial", "yoga", "ayurveda", "other"];
const KNOWLEDGE_TYPES = [
  "established_science",
  "emerging_research",
  "ancient_wisdom",
  "philosophical_interpretation",
  "founder_perspective",
  "expert_experience",
  "practical_exercise"
];
const REVIEW_MARKER_PATTERN = /\[\s*review\s+needed\s*\]/i;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const MAX_SEQUENCE = 999;
const MAX_SLUG = 80;
const SLUG_ATTEMPTS = 20;
const IMPORT_LISTED_PROBLEMS = 100;

const LIMITS = {
  title: 120,
  summary: 300,
  daily_action: 500,
  name: 120,
  list_item: 300,
  change_summary: 300,
  key_insights: 10,
  reflection_questions: 5,
  references: 20,
  estimated_minutes_min: 1,
  estimated_minutes_max: 600
};

const LINK_SETS = {
  dimension_ids: { kind: "dimensions", max: 9, label: "dimensions" },
  practice_ids: { kind: "practices", max: 20, label: "practices" },
  related_ids: { kind: "related", max: 20, label: "related modules" }
};

const CREATE_FIELDS = ["title", "slug", "sequence_number", "language", "knowledge_domain_id"];

const EDITABLE_FIELDS = [
  "title",
  "summary",
  "language",
  "knowledge_domain_id",
  "estimated_minutes",
  "main_media_kind",
  "youtube_video_id",
  "written_content",
  "key_insights",
  "reflection_questions",
  "daily_action",
  "references",
  "knowledge_types",
  "author_name",
  "reviewer_name",
  "expert_review_required",
  "expert_type",
  "expert_reviewer_name",
  "last_reviewed_at",
  "rights_confirmed"
];

const SNAPSHOT_FIELDS = [
  "slug",
  "title",
  "summary",
  "module_code",
  "sequence_number",
  "language",
  "knowledge_domain_id",
  "access_level",
  "estimated_minutes",
  "main_media_kind",
  "youtube_video_id",
  "written_content",
  "key_insights",
  "reflection_questions",
  "daily_action",
  "references_list",
  "knowledge_types",
  "author_name",
  "reviewer_name",
  "expert_review_required",
  "expert_type",
  "expert_reviewer_name",
  "last_reviewed_at",
  "rights_confirmed",
  "publication_status",
  "content_version"
];

const TEXT_FIELDS_FOR_MARKERS = [
  "title",
  "summary",
  "written_content",
  "daily_action",
  "author_name",
  "reviewer_name",
  "expert_reviewer_name"
];
const LIST_FIELDS_FOR_MARKERS = [
  ["key_insights", "key_insights"],
  ["reflection_questions", "reflection_questions"],
  ["references_list", "references"]
];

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

function nonEmpty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function cleanText(value, multiline) {
  let text = String(value == null ? "" : value)
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL_CHARS, "");
  if (!multiline) text = text.replace(/[\n\t]+/g, " ");
  return text.trim();
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function shortCode(err) {
  const code = err && err.code ? String(err.code) : "";
  return /^[A-Za-z0-9_]{1,16}$/.test(code) ? code : "unknown";
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, "");
}

function moduleCodeFor(sequence) {
  return "CSL-KM-" + String(sequence).padStart(3, "0");
}

function statusOf(item) {
  return String((item && item.publication_status) || "draft");
}

function statusLabel(status) {
  return status === "in_review" ? "in review" : status;
}

function findReviewMarkers(item) {
  const found = [];
  TEXT_FIELDS_FOR_MARKERS.forEach(function (key) {
    if (REVIEW_MARKER_PATTERN.test(String((item && item[key]) || ""))) found.push(key);
  });
  LIST_FIELDS_FOR_MARKERS.forEach(function (pair) {
    const hit = asArray(item && item[pair[0]]).some(function (entry) {
      return REVIEW_MARKER_PATTERN.test(String(entry || ""));
    });
    if (hit) found.push(pair[1]);
  });
  return found;
}

/** Same requirements as the database publish gate, except approval (publish sets it). */
function requiredGaps(item, links) {
  const missing = [];
  if (!nonEmpty(item.title)) missing.push("title");
  if (!item.knowledge_domain_id) missing.push("knowledge domain");
  if (!links || !asArray(links.dimension_ids).length) missing.push("at least one HOS dimension");
  if (LANGUAGES.indexOf(String(item.language || "")) === -1) missing.push("language");
  const youtube =
    item.main_media_kind === "youtube" && YOUTUBE_ID.test(String(item.youtube_video_id || ""));
  const written =
    nonEmpty(item.written_content) && validateLearningMarkdown(item.written_content).length === 0;
  if (!youtube && !written) {
    missing.push(
      nonEmpty(item.written_content)
        ? "written content that passes the formatting check"
        : "main media or written content"
    );
  }
  if (!nonEmpty(item.author_name)) missing.push("author");
  if (!nonEmpty(item.reviewer_name)) missing.push("reviewer");
  if (!item.last_reviewed_at) missing.push("last reviewed date");
  if (item.rights_confirmed !== true) missing.push("rights confirmation");
  if (item.expert_review_required === true && !nonEmpty(item.expert_reviewer_name)) {
    missing.push("expert reviewer name");
  }
  return missing;
}

function snapshotOf(item, links) {
  const snapshot = {};
  SNAPSHOT_FIELDS.forEach(function (key) {
    snapshot[key] = item[key] === undefined ? null : item[key];
  });
  snapshot.dimension_ids = asArray(links && links.dimension_ids).slice().sort();
  snapshot.practice_ids = asArray(links && links.practice_ids).slice().sort();
  snapshot.related_ids = asArray(links && links.related_ids).slice().sort();
  return snapshot;
}

function emptyLinks() {
  return { dimension_ids: [], practice_ids: [], related_ids: [] };
}

function adminModuleRow(item, links) {
  const l = links || emptyLinks();
  return {
    id: item.id,
    slug: item.slug,
    title: item.title,
    summary: item.summary || null,
    module_code: item.module_code || null,
    sequence_number: item.sequence_number != null ? Number(item.sequence_number) : null,
    language: item.language || null,
    knowledge_domain_id: item.knowledge_domain_id || null,
    publication_status: statusOf(item),
    is_published: !!item.is_published,
    access_level: item.access_level || "free_member",
    estimated_minutes: item.estimated_minutes != null ? Number(item.estimated_minutes) : null,
    main_media_kind: item.main_media_kind || "none",
    youtube_video_id: item.youtube_video_id || null,
    written_content: item.written_content || null,
    key_insights: asArray(item.key_insights),
    reflection_questions: asArray(item.reflection_questions),
    daily_action: item.daily_action || null,
    references: asArray(item.references_list),
    knowledge_types: asArray(item.knowledge_types),
    author_name: item.author_name || null,
    reviewer_name: item.reviewer_name || null,
    expert_review_required: item.expert_review_required === true,
    expert_type: item.expert_type || null,
    expert_reviewer_name: item.expert_reviewer_name || null,
    last_reviewed_at: item.last_reviewed_at || null,
    rights_confirmed: item.rights_confirmed === true,
    approved_by: item.approved_by || null,
    approved_at: item.approved_at || null,
    content_version: item.content_version != null ? Number(item.content_version) : 1,
    published_at: item.published_at || null,
    updated_at: item.updated_at || null,
    dimension_ids: asArray(l.dimension_ids).slice(),
    practice_ids: asArray(l.practice_ids).slice(),
    related_ids: asArray(l.related_ids).slice(),
    missing: requiredGaps(item, l),
    review_markers: findReviewMarkers(item)
  };
}

function listModuleRow(item) {
  return {
    id: item.id,
    slug: item.slug,
    title: item.title,
    module_code: item.module_code || null,
    sequence_number: item.sequence_number != null ? Number(item.sequence_number) : null,
    language: item.language || null,
    knowledge_domain_id: item.knowledge_domain_id || null,
    publication_status: statusOf(item),
    access_level: item.access_level || "free_member",
    content_version: item.content_version != null ? Number(item.content_version) : 1,
    published_at: item.published_at || null,
    updated_at: item.updated_at || null
  };
}

// ---- field parsing -------------------------------------------------------

function boundedText(value, max, label, multiline) {
  if (value == null) return { value: null };
  if (typeof value !== "string" && typeof value !== "number") {
    return { error: deny(400, "invalid_field", label + " must be text.") };
  }
  const text = cleanText(value, multiline);
  if (text.length > max) {
    return {
      error: deny(400, "too_long", label + " must be " + max + " characters or fewer.", { field: label })
    };
  }
  return { value: text || null };
}

function parseTextList(value, maxItems, label, extraCheck) {
  let raw;
  if (value == null) raw = [];
  else if (Array.isArray(value)) raw = value;
  else if (typeof value === "string") raw = value.split("\n");
  else return { error: deny(400, "invalid_field", label + " must be a list of text lines.") };

  const items = [];
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] != null && typeof raw[i] !== "string" && typeof raw[i] !== "number") {
      return { error: deny(400, "invalid_field", label + " must be a list of text lines.") };
    }
    const text = cleanText(raw[i], false);
    if (!text) continue;
    if (text.length > LIMITS.list_item) {
      return {
        error: deny(
          400,
          "too_long",
          label + " item " + (items.length + 1) + " must be " + LIMITS.list_item + " characters or fewer.",
          { field: label }
        )
      };
    }
    if (extraCheck) {
      const problem = extraCheck(text, items.length + 1);
      if (problem) return { error: problem };
    }
    items.push(text);
  }
  if (items.length > maxItems) {
    return {
      error: deny(400, "too_many_items", label + " can have at most " + maxItems + " items.", {
        field: label
      })
    };
  }
  return { value: items };
}

function referenceProblem(text, index) {
  if (/(^|[^a-z0-9])(javascript|vbscript):/i.test(text)) {
    return deny(400, "invalid_reference", "Reference " + index + " contains a blocked script link.");
  }
  const urls = text.match(/[a-z][a-z0-9+.-]*:\/\/[^\s]*/gi) || [];
  for (let i = 0; i < urls.length; i += 1) {
    if (urls[i].toLowerCase().indexOf("https://") !== 0) {
      return deny(
        400,
        "invalid_reference",
        "Reference " + index + ": any link must start with https://."
      );
    }
  }
  return null;
}

function parseBoolean(value, label) {
  if (value === true || value === "true") return { value: true };
  if (value === false || value === "false") return { value: false };
  return { error: deny(400, "invalid_field", label + " must be true or false.") };
}

function parseReviewedAt(value, now) {
  if (value == null || value === "") return { value: null };
  const raw = String(value).trim();
  let iso = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) iso = raw + "T00:00:00.000Z";
  else if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) iso = raw;
  const at = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(at)) {
    return { error: deny(400, "invalid_date", "Last reviewed date must be a date like 2026-12-19.") };
  }
  if (at > now.getTime() + 24 * 60 * 60 * 1000) {
    return { error: deny(400, "invalid_date", "Last reviewed date cannot be in the future.") };
  }
  if (at < Date.UTC(2000, 0, 1)) {
    return { error: deny(400, "invalid_date", "Last reviewed date is too far in the past.") };
  }
  return { value: new Date(at).toISOString() };
}

function looksLikeUrl(value) {
  return /[/:.?=&]/.test(value) || /youtu/i.test(value);
}

function parseYoutubeId(value) {
  if (value == null || value === "") return { value: null };
  const raw = String(value).trim();
  if (!YOUTUBE_ID.test(raw)) {
    if (looksLikeUrl(raw)) {
      return {
        error: deny(
          400,
          "youtube_id_only",
          "Paste only the 11-character YouTube video id (for example dQw4w9WgXcQ), not a link."
        )
      };
    }
    return {
      error: deny(400, "invalid_youtube_id", "A YouTube video id is exactly 11 letters, numbers, - or _.")
    };
  }
  return { value: raw };
}

function parseEditableFields(fields, now) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
    return { error: deny(400, "fields_required", "Send the fields to save.") };
  }
  const unknown = Object.keys(fields).filter(function (key) {
    return EDITABLE_FIELDS.indexOf(key) === -1;
  });
  if (unknown.length) {
    const names = unknown.slice(0, 10).map(function (key) {
      return String(key).slice(0, 40);
    });
    return {
      error: deny(400, "field_not_allowed", "These fields cannot be changed here: " + names.join(", ") + ".", {
        fields: names
      })
    };
  }

  const patch = {};
  let result;

  if (has(fields, "title")) {
    result = boundedText(fields.title, LIMITS.title, "Title", false);
    if (result.error) return result;
    if (!result.value) return { error: deny(400, "title_required", "Please enter a title.") };
    patch.title = result.value;
  }
  if (has(fields, "summary")) {
    result = boundedText(fields.summary, LIMITS.summary, "Summary", false);
    if (result.error) return result;
    patch.summary = result.value;
  }
  if (has(fields, "language")) {
    const language = String(fields.language || "").trim();
    if (LANGUAGES.indexOf(language) === -1) {
      return { error: deny(400, "invalid_language", "Language must be en or hi.") };
    }
    patch.language = language;
  }
  if (has(fields, "knowledge_domain_id")) {
    const domainId = fields.knowledge_domain_id == null ? "" : String(fields.knowledge_domain_id).trim();
    if (domainId && !UUID.test(domainId)) {
      return { error: deny(400, "invalid_domain", "Choose one of the five knowledge domains.") };
    }
    patch.knowledge_domain_id = domainId || null;
  }
  if (has(fields, "estimated_minutes")) {
    const raw = fields.estimated_minutes;
    if (raw == null || raw === "") {
      patch.estimated_minutes = null;
    } else {
      const minutes = Number(raw);
      if (
        !Number.isInteger(minutes) ||
        minutes < LIMITS.estimated_minutes_min ||
        minutes > LIMITS.estimated_minutes_max
      ) {
        return {
          error: deny(400, "invalid_minutes", "Estimated minutes must be a whole number from 1 to 600.")
        };
      }
      patch.estimated_minutes = minutes;
    }
  }
  if (has(fields, "main_media_kind")) {
    const kind = String(fields.main_media_kind || "").trim();
    if (kind === "hosted") {
      return { error: deny(400, "hosted_not_available", "Hosted media is added in a later step.") };
    }
    if (MEDIA_KINDS.indexOf(kind) === -1) {
      return { error: deny(400, "invalid_media_kind", "Main media must be none or youtube.") };
    }
    patch.main_media_kind = kind;
  }
  if (has(fields, "youtube_video_id")) {
    result = parseYoutubeId(fields.youtube_video_id);
    if (result.error) return result;
    patch.youtube_video_id = result.value;
  }
  if (has(fields, "written_content")) {
    if (fields.written_content != null && typeof fields.written_content !== "string") {
      return { error: deny(400, "invalid_field", "Written content must be text.") };
    }
    const text = cleanText(fields.written_content, true);
    if (text.length > MAX_MARKDOWN_LENGTH) {
      return {
        error: deny(
          400,
          "too_long",
          "Written content must be " + MAX_MARKDOWN_LENGTH + " characters or fewer.",
          { field: "Written content" }
        )
      };
    }
    const problems = validateLearningMarkdown(text);
    if (problems.length) {
      return {
        error: deny(
          400,
          "markdown_problems",
          "Written content has formatting problems: " +
            problems
              .slice(0, 5)
              .map(function (p) {
                return (p.line ? "line " + p.line + ": " : "") + p.message;
              })
              .join(" ") +
            (problems.length > 5 ? " (and " + (problems.length - 5) + " more)" : ""),
          { problems: problems }
        )
      };
    }
    patch.written_content = text || null;
  }
  if (has(fields, "key_insights")) {
    result = parseTextList(fields.key_insights, LIMITS.key_insights, "Key insights");
    if (result.error) return result;
    patch.key_insights = result.value;
  }
  if (has(fields, "reflection_questions")) {
    result = parseTextList(fields.reflection_questions, LIMITS.reflection_questions, "Reflection questions");
    if (result.error) return result;
    patch.reflection_questions = result.value;
  }
  if (has(fields, "daily_action")) {
    result = boundedText(fields.daily_action, LIMITS.daily_action, "Daily action", false);
    if (result.error) return result;
    patch.daily_action = result.value;
  }
  if (has(fields, "references")) {
    result = parseTextList(fields.references, LIMITS.references, "References", referenceProblem);
    if (result.error) return result;
    patch.references_list = result.value;
  }
  if (has(fields, "knowledge_types")) {
    const raw = fields.knowledge_types == null ? [] : fields.knowledge_types;
    if (!Array.isArray(raw)) {
      return { error: deny(400, "invalid_field", "Knowledge types must be a list.") };
    }
    const types = [];
    for (let i = 0; i < raw.length; i += 1) {
      const value = String(raw[i] || "").trim();
      if (KNOWLEDGE_TYPES.indexOf(value) === -1) {
        return {
          error: deny(400, "invalid_knowledge_type", "Knowledge types must come from the list of seven labels.", {
            allowed: KNOWLEDGE_TYPES
          })
        };
      }
      if (types.indexOf(value) === -1) types.push(value);
    }
    patch.knowledge_types = types;
  }
  [
    ["author_name", "Author"],
    ["reviewer_name", "Reviewer"],
    ["expert_reviewer_name", "Expert reviewer"]
  ].forEach(function (pair) {
    if (result && result.error) return;
    if (has(fields, pair[0])) {
      result = boundedText(fields[pair[0]], LIMITS.name, pair[1], false);
      if (!result.error) patch[pair[0]] = result.value;
    }
  });
  if (result && result.error) return result;
  if (has(fields, "expert_review_required")) {
    result = parseBoolean(fields.expert_review_required, "Expert review required");
    if (result.error) return result;
    patch.expert_review_required = result.value;
  }
  if (has(fields, "expert_type")) {
    const type = fields.expert_type == null ? "" : String(fields.expert_type).trim();
    if (type && EXPERT_TYPES.indexOf(type) === -1) {
      return {
        error: deny(400, "invalid_expert_type", "Expert type must be one of: " + EXPERT_TYPES.join(", ") + ".")
      };
    }
    patch.expert_type = type || null;
  }
  if (has(fields, "last_reviewed_at")) {
    result = parseReviewedAt(fields.last_reviewed_at, now);
    if (result.error) return result;
    patch.last_reviewed_at = result.value;
  }
  if (has(fields, "rights_confirmed")) {
    result = parseBoolean(fields.rights_confirmed, "Rights confirmed");
    if (result.error) return result;
    patch.rights_confirmed = result.value;
  }
  return { patch: patch };
}

function sameValue(key, a, b) {
  if (key === "last_reviewed_at") {
    if (a == null || b == null) return a == null && b == null;
    return Date.parse(a) === Date.parse(b);
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return JSON.stringify(asArray(a)) === JSON.stringify(asArray(b));
  }
  return (a == null ? null : a) === (b == null ? null : b);
}

function sameSet(a, b) {
  const x = asArray(a).slice().sort();
  const y = asArray(b).slice().sort();
  return JSON.stringify(x) === JSON.stringify(y);
}

function parseIdList(value, cfg, key) {
  if (!Array.isArray(value)) {
    return { error: deny(400, "invalid_links", key + " must be a list of ids.") };
  }
  const ids = [];
  for (let i = 0; i < value.length; i += 1) {
    const idValue = String(value[i] || "").trim().toLowerCase();
    if (!UUID.test(idValue)) {
      return { error: deny(400, "invalid_links", key + " contains a value that is not a valid id.") };
    }
    if (ids.indexOf(idValue) === -1) ids.push(idValue);
  }
  if (ids.length > cfg.max) {
    return { error: deny(400, "too_many_links", "Link at most " + cfg.max + " " + cfg.label + ".") };
  }
  return { value: ids };
}

function changeSummaryFrom(input, fallback) {
  const raw = input && input.change_summary != null ? cleanText(input.change_summary, false) : "";
  return (raw || fallback).slice(0, LIMITS.change_summary);
}

function dbErrorResult(err) {
  const code = err && err.code ? String(err.code) : "";
  const message = err && err.message ? String(err.message) : "";
  if (code === "23505") {
    return deny(409, "duplicate", "That slug or sequence number is already used. Choose another.");
  }
  if (message.indexOf("learning_module_publish_blocked") === 0) {
    const list = message.replace(/^learning_module_publish_blocked:\s*missing\s*/, "");
    return deny(400, "publish_blocked", "Cannot publish yet. Missing: " + list + ".", {
      missing: list.split(/,\s*/)
    });
  }
  if (/learning_items_(module_code|sequence_number)_locked/.test(message)) {
    return deny(400, "identity_locked", "Module code and sequence number cannot change once set.");
  }
  if (message.indexOf("learning_items_is_published_conflict") === 0) {
    return deny(409, "status_conflict", "The publication status changed. Reload and try again.");
  }
  return null;
}

// ---- CSV import: row rules (no database) -----------------------------------

function importProblem(row, column, message) {
  return { row: row, column: column || null, message: message };
}

/**
 * Checks one data row. Every problem is collected; `ok` is false when the row
 * has any. Values are cleaned the same way createModule cleans them.
 */
function validateImportRow(record, domainsBySlug, dimensionsByKey, problems) {
  const v = record.values;
  const entry = { row: record.line, ok: true };
  function fail(column, message) {
    entry.ok = false;
    problems.push(importProblem(record.line, column, message));
  }

  const title = cleanText(v.title, false);
  if (!title) fail("title", "Title is required.");
  else if (title.length > LIMITS.title) fail("title", "Title must be " + LIMITS.title + " characters or fewer.");
  entry.title = title;

  const language = String(v.language || "").trim();
  if (LANGUAGES.indexOf(language) === -1) fail("language", "Language must be en or hi.");
  entry.language = language;

  const seqRaw = String(v.sequence_number || "").trim();
  const sequence = /^[0-9]{1,4}$/.test(seqRaw) ? Number(seqRaw) : NaN;
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > MAX_SEQUENCE) {
    fail("sequence_number", "Sequence number must be a whole number from 1 to 999.");
    entry.sequence = null;
  } else {
    entry.sequence = sequence;
  }

  const domainSlug = String(v.knowledge_domain || "").trim();
  const domain = domainsBySlug.get(domainSlug);
  if (!domainSlug) fail("knowledge_domain", "Knowledge domain is required (use the domain slug).");
  else if (!domain) fail("knowledge_domain", "Unknown knowledge domain \"" + domainSlug.slice(0, 60) + "\".");
  entry.domainId = domain ? domain.id : null;

  const keys = String(v.hos_dimensions || "")
    .split(";")
    .map(function (k) {
      return k.trim();
    })
    .filter(Boolean);
  const dimensionIds = [];
  const unknownKeys = [];
  keys.forEach(function (key) {
    const dim = dimensionsByKey.get(key);
    if (!dim) unknownKeys.push(key.slice(0, 40));
    else if (dimensionIds.indexOf(dim.id) === -1) dimensionIds.push(dim.id);
  });
  if (!keys.length) fail("hos_dimensions", "At least one HOS dimension key is required (separate keys with ;).");
  if (unknownKeys.length) {
    fail("hos_dimensions", "Unknown HOS dimension key" + (unknownKeys.length > 1 ? "s" : "") + ": " + unknownKeys.join(", ") + ".");
  }
  entry.dimensionIds = dimensionIds;

  const summary = cleanText(v.summary, false);
  if (summary.length > LIMITS.summary) fail("summary", "Summary must be " + LIMITS.summary + " characters or fewer.");
  entry.summary = summary || null;

  const minutesRaw = String(v.estimated_minutes || "").trim();
  entry.estimatedMinutes = null;
  if (minutesRaw) {
    const minutes = /^[0-9]{1,4}$/.test(minutesRaw) ? Number(minutesRaw) : NaN;
    if (!Number.isInteger(minutes) || minutes < LIMITS.estimated_minutes_min || minutes > LIMITS.estimated_minutes_max) {
      fail("estimated_minutes", "Estimated minutes must be a whole number from 1 to 600.");
    } else {
      entry.estimatedMinutes = minutes;
    }
  }

  const slug = String(v.slug || "").trim();
  entry.slug = null;
  if (slug) {
    if (slug.length > MAX_SLUG || !SLUG.test(slug)) {
      fail("slug", "The slug may use lowercase letters, numbers and single hyphens (up to 80 characters).");
    } else {
      entry.slug = slug;
    }
  }
  entry.autoSlug = entry.slug
    ? null
    : slugify(title) || (entry.sequence ? moduleCodeFor(entry.sequence).toLowerCase() : null);
  return entry;
}

function importProblemOrder(a, b) {
  if (a.row !== b.row) return a.row - b.row;
  const ia = a.column ? IMPORT_COLUMNS.indexOf(a.column) : -1;
  const ib = b.column ? IMPORT_COLUMNS.indexOf(b.column) : -1;
  return ia - ib;
}

// ---- service -------------------------------------------------------------

function createAdminModulesService(deps) {
  const store = deps.store;
  const audit = deps.writeAudit || writeAudit;
  const log = deps.safeLog || safeLog;
  const nowFn =
    deps.now ||
    function () {
      return new Date();
    };

  // safeLog drops a key named "code" (OTP rule), hence reason / db_code.
  function logFailure(reason, err) {
    log("admin_modules:fail", err ? { reason: reason, db_code: shortCode(err) } : { reason: reason });
  }

  async function auditAction(actor, action, moduleId, details) {
    await audit(store, {
      actor_user_id: actor && actor.user && actor.user.id,
      action: action,
      resource_type: "learning_module",
      resource_id: moduleId || null,
      details: details || {}
    });
  }

  /**
   * expected_updated_at is the updated_at the editor loaded. When it no longer
   * matches, someone else (or another tab) saved first: refuse instead of overwriting.
   */
  async function loadModule(moduleId, input) {
    const id = String(moduleId || "").trim();
    if (!UUID.test(id)) return { error: deny(400, "module_required", "Choose a module.") };
    const item = await store.getModuleById(id);
    if (!item) return { error: deny(404, "not_found", "That module was not found.") };
    const expected = input && input.expected_updated_at;
    if (expected != null && expected !== "" && String(expected) !== String(item.updated_at || "")) {
      return {
        error: deny(409, "stale", "This module was changed by someone else. Reload and try again.")
      };
    }
    return { item: item };
  }

  async function domainExists(domainId) {
    const domains = await store.listKnowledgeDomains();
    return domains.some(function (d) {
      return d.id === domainId;
    });
  }

  async function writeRevision(actor, item, links, summary, approvedBy) {
    try {
      const row = await store.insertKnowledgeRevision({
        learning_item_id: item.id,
        version: Number(item.content_version) || 1,
        change_summary: summary,
        snapshot: snapshotOf(item, links),
        edited_by: actor.user.id,
        approved_by: approvedBy || null
      });
      return { revision: row };
    } catch (err) {
      logFailure("revision_insert_failed", err);
      return { failed: true };
    }
  }

  function revisionFailed(item, links) {
    return deny(
      500,
      "revision_failed",
      "The change was saved, but the revision history entry could not be written. Tell an admin before making more changes.",
      { module: adminModuleRow(item, links) }
    );
  }

  async function updateGuarded(id, patch, item) {
    try {
      const saved = await store.updateModule(id, patch, {
        expected_status: statusOf(item),
        expected_content_version: item.content_version != null ? Number(item.content_version) : null
      });
      if (!saved) {
        return {
          error: deny(409, "stale", "This module was changed by someone else. Reload and try again.")
        };
      }
      return { saved: saved };
    } catch (err) {
      const mapped = dbErrorResult(err);
      logFailure("module_update_failed", err);
      if (mapped) return { error: mapped };
      throw err;
    }
  }

  async function listModules(filters) {
    const status = String((filters && filters.status) || "").trim();
    if (status && STATUSES.indexOf(status) === -1) {
      return deny(400, "invalid_status", "Status must be one of: " + STATUSES.join(", ") + ".");
    }
    const domains = await store.listKnowledgeDomains();
    const domainRaw = String((filters && filters.domain) || "").trim();
    let domainId = null;
    if (domainRaw) {
      const match = domains.find(function (d) {
        return d.id === domainRaw || d.slug === domainRaw;
      });
      if (!match) return deny(400, "invalid_domain", "Choose one of the five knowledge domains.");
      domainId = match.id;
    }
    const rows = await store.listModulesAdmin({
      status: status || null,
      knowledge_domain_id: domainId,
      limit: 500
    });
    const dimensions = await store.listHosDimensions();
    return ok({
      ok: true,
      modules: rows.map(listModuleRow),
      domains: domains.map(function (d) {
        return { id: d.id, slug: d.slug, title_en: d.title_en, title_hi: d.title_hi || null };
      }),
      dimensions: dimensions.map(function (d) {
        return { id: d.id, key: d.key, title_en: d.title_en, title_hi: d.title_hi || null };
      })
    });
  }

  async function getModule(moduleId) {
    const loaded = await loadModule(moduleId);
    if (loaded.error) return loaded.error;
    const links = await store.listModuleLinks(loaded.item.id);
    const revisions = await store.listKnowledgeRevisions(loaded.item.id, { limit: 50 });
    return ok({
      ok: true,
      module: adminModuleRow(loaded.item, links),
      revisions: revisions.map(function (r) {
        return {
          id: r.id,
          version: Number(r.version),
          change_summary: r.change_summary || null,
          edited_by: r.edited_by || null,
          approved_by: r.approved_by || null,
          created_at: r.created_at || null
        };
      })
    });
  }

  /** Pickers: published practices and modules only, id / title / code or slug. */
  async function linkOptions(filters) {
    const exclude = String((filters && filters.exclude) || "").trim().toLowerCase();
    const options = await store.listModuleLinkOptions();
    return ok({
      ok: true,
      practices: asArray(options && options.practices).map(function (p) {
        return { id: p.id, title: p.title, slug: p.slug };
      }),
      modules: asArray(options && options.modules)
        .filter(function (m) {
          return String(m.id).toLowerCase() !== exclude;
        })
        .map(function (m) {
          return { id: m.id, title: m.title, module_code: m.module_code || null, slug: m.slug };
        })
    });
  }

  /** Server-side render of written content for the editor. Nothing is stored or audited. */
  function preview(input) {
    const raw = input && input.written_content;
    if (raw != null && typeof raw !== "string") {
      return deny(400, "invalid_field", "Written content must be text.");
    }
    const text = cleanText(raw, true);
    if (text.length > MAX_MARKDOWN_LENGTH) {
      return deny(
        400,
        "too_long",
        "Written content must be " + MAX_MARKDOWN_LENGTH + " characters or fewer."
      );
    }
    return ok({
      ok: true,
      html: renderLearningMarkdown(text),
      problems: validateLearningMarkdown(text)
    });
  }

  async function uniqueSlugFrom(base) {
    for (let i = 1; i <= SLUG_ATTEMPTS; i += 1) {
      const suffix = i === 1 ? "" : "-" + i;
      const candidate = base.slice(0, MAX_SLUG - suffix.length).replace(/-+$/g, "") + suffix;
      if (!(await store.findLearningItemBySlug(candidate))) return candidate;
    }
    return null;
  }

  async function createModule(actor, input) {
    const fields = input && input.fields;
    if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
      return deny(400, "fields_required", "Send the fields for the new module.");
    }
    const unknown = Object.keys(fields).filter(function (key) {
      return CREATE_FIELDS.indexOf(key) === -1;
    });
    if (unknown.length) {
      return deny(400, "field_not_allowed", "A new module takes only: " + CREATE_FIELDS.join(", ") + ".", {
        fields: unknown.slice(0, 10).map(function (key) {
          return String(key).slice(0, 40);
        })
      });
    }

    const title = boundedText(fields.title, LIMITS.title, "Title", false);
    if (title.error) return title.error;
    if (!title.value) return deny(400, "title_required", "Please enter a title.");

    const language = String(fields.language || "").trim();
    if (LANGUAGES.indexOf(language) === -1) {
      return deny(400, "invalid_language", "Language must be en or hi.");
    }

    let domainId = null;
    if (fields.knowledge_domain_id != null && fields.knowledge_domain_id !== "") {
      domainId = String(fields.knowledge_domain_id).trim();
      if (!UUID.test(domainId) || !(await domainExists(domainId))) {
        return deny(400, "invalid_domain", "Choose one of the five knowledge domains.");
      }
    }

    let sequence;
    if (fields.sequence_number != null && fields.sequence_number !== "") {
      sequence = Number(fields.sequence_number);
      if (!Number.isInteger(sequence) || sequence < 1 || sequence > MAX_SEQUENCE) {
        return deny(400, "invalid_sequence", "Sequence number must be a whole number from 1 to 999.");
      }
    } else {
      sequence = (Number(await store.getMaxSequenceNumber()) || 0) + 1;
      if (sequence > MAX_SEQUENCE) {
        return deny(400, "sequence_full", "Module codes go up to CSL-KM-999. Choose a free sequence number.");
      }
    }
    const moduleCode = moduleCodeFor(sequence);
    const clash =
      (await store.findLearningItemBySequence(sequence)) ||
      (await store.findLearningItemByModuleCode(moduleCode));
    if (clash) {
      return deny(
        409,
        "sequence_taken",
        "Sequence number " + sequence + " (" + moduleCode + ") is already used. Module codes cannot be reused."
      );
    }

    let slug;
    if (fields.slug != null && String(fields.slug).trim() !== "") {
      slug = String(fields.slug).trim();
      if (slug.length > MAX_SLUG || !SLUG.test(slug)) {
        return deny(
          400,
          "invalid_slug",
          "The URL slug may use lowercase letters, numbers and single hyphens (up to 80 characters)."
        );
      }
      if (await store.findLearningItemBySlug(slug)) {
        return deny(409, "slug_taken", "That slug is already in use. Choose another.");
      }
    } else {
      slug = await uniqueSlugFrom(slugify(title.value) || moduleCode.toLowerCase());
      if (!slug) return deny(409, "slug_taken", "Could not find a free slug. Enter one yourself.");
    }

    let row;
    try {
      row = await store.createModule({
        slug: slug,
        title: title.value,
        language: language,
        knowledge_domain_id: domainId,
        sequence_number: sequence,
        module_code: moduleCode
      });
    } catch (err) {
      const mapped = dbErrorResult(err);
      logFailure("module_create_failed", err);
      if (mapped) return mapped;
      throw err;
    }
    await auditAction(actor, "module_create", row.id, {
      module_code: row.module_code,
      sequence_number: row.sequence_number
    });
    return ok({ ok: true, module: adminModuleRow(row, emptyLinks()) }, 201);
  }

  async function saveModule(actor, moduleId, input) {
    const loaded = await loadModule(moduleId, input);
    if (loaded.error) return loaded.error;
    const item = loaded.item;
    const status = statusOf(item);
    if (status === "archived") {
      return deny(400, "archived", "Archived modules cannot be edited. Move it back to draft first.");
    }

    const parsed = parseEditableFields(input && input.fields, nowFn());
    if (parsed.error) return parsed.error;
    const patch = parsed.patch;
    if (!Object.keys(patch).length) {
      return deny(400, "nothing_to_save", "There are no changes to save.");
    }
    if (patch.knowledge_domain_id && !(await domainExists(patch.knowledge_domain_id))) {
      return deny(400, "invalid_domain", "Choose one of the five knowledge domains.");
    }

    const links = await store.listModuleLinks(item.id);
    const changed = Object.keys(patch).filter(function (key) {
      return !sameValue(key, item[key], patch[key]);
    });
    if (!changed.length) {
      return ok({ ok: true, unchanged: true, module: adminModuleRow(item, links) });
    }

    if (status === "published" || status === "in_review") {
      const merged = Object.assign({}, item, patch);
      const missing = requiredGaps(merged, links);
      if (status === "published") {
        const markers = findReviewMarkers(merged);
        if (markers.length) {
          missing.push("text still marked [REVIEW NEEDED] in " + markers.join(", "));
        }
      }
      if (missing.length) {
        return deny(
          400,
          "edit_refused",
          "Cannot save this change while the module is " + statusLabel(status) + ". Missing: " + missing.join("; ") + ".",
          { missing: missing }
        );
      }
    }

    const update = {};
    changed.forEach(function (key) {
      update[key] = patch[key];
    });
    const versioned = status === "published";
    if (versioned) update.content_version = (Number(item.content_version) || 1) + 1;

    const result = await updateGuarded(item.id, update, item);
    if (result.error) return result.error;
    const saved = result.saved;

    let revision = null;
    if (versioned) {
      revision = await writeRevision(
        actor,
        saved,
        links,
        changeSummaryFrom(input, "Edited while published"),
        null
      );
    }
    await auditAction(actor, "module_edit", item.id, {
      module_code: item.module_code || null,
      status: status,
      fields: changed,
      content_version: Number(saved.content_version) || 1,
      revision_failed: revision && revision.failed ? true : undefined
    });
    if (revision && revision.failed) return revisionFailed(saved, links);
    return ok({ ok: true, module: adminModuleRow(saved, links) });
  }

  async function setLinks(actor, moduleId, input) {
    const loaded = await loadModule(moduleId, input);
    if (loaded.error) return loaded.error;
    const item = loaded.item;
    const status = statusOf(item);
    if (status === "archived") {
      return deny(400, "archived", "Archived modules cannot be edited. Move it back to draft first.");
    }

    const provided = Object.keys(LINK_SETS).filter(function (key) {
      return has(input, key);
    });
    if (!provided.length) {
      return deny(400, "links_required", "Send dimension_ids, practice_ids or related_ids.");
    }
    const requested = {};
    for (let i = 0; i < provided.length; i += 1) {
      const key = provided[i];
      const parsed = parseIdList(input[key], LINK_SETS[key], key);
      if (parsed.error) return parsed.error;
      requested[key] = parsed.value;
    }

    if (requested.dimension_ids) {
      const known = (await store.listHosDimensions()).map(function (d) {
        return String(d.id).toLowerCase();
      });
      const unknownDims = requested.dimension_ids.filter(function (dimId) {
        return known.indexOf(dimId) === -1;
      });
      if (unknownDims.length) {
        return deny(400, "invalid_dimension", "One or more HOS dimensions do not exist.");
      }
    }
    if (requested.practice_ids && requested.practice_ids.length) {
      const rows = await store.listPracticePublicationByIds(requested.practice_ids);
      const published = rows
        .filter(function (row) {
          return String(row.publication_status || "") === "published";
        })
        .map(function (row) {
          return String(row.id).toLowerCase();
        });
      const notPublished = requested.practice_ids.filter(function (pid) {
        return published.indexOf(pid) === -1;
      });
      if (notPublished.length) {
        return deny(400, "practice_not_published", "Only published practices can be linked.", {
          practice_ids: notPublished
        });
      }
    }
    if (requested.related_ids && requested.related_ids.length) {
      if (requested.related_ids.indexOf(String(item.id).toLowerCase()) !== -1) {
        return deny(400, "self_link", "A module cannot be related to itself.");
      }
      const rows = await store.listLearningItemKindsByIds(requested.related_ids);
      const modules = rows
        .filter(function (row) {
          return String(row.item_kind || "") === "module";
        })
        .map(function (row) {
          return String(row.id).toLowerCase();
        });
      const notModules = requested.related_ids.filter(function (rid) {
        return modules.indexOf(rid) === -1;
      });
      if (notModules.length) {
        return deny(400, "related_not_module", "Related items must be other modules.", {
          related_ids: notModules
        });
      }
    }

    const current = await store.listModuleLinks(item.id);
    const next = {
      dimension_ids: asArray(current.dimension_ids).slice(),
      practice_ids: asArray(current.practice_ids).slice(),
      related_ids: asArray(current.related_ids).slice()
    };
    provided.forEach(function (key) {
      next[key] = requested[key];
    });

    if (status === "published" || status === "in_review") {
      const missing = requiredGaps(item, next);
      if (missing.length) {
        return deny(
          400,
          "edit_refused",
          "Cannot save this change while the module is " + statusLabel(status) + ". Missing: " + missing.join("; ") + ".",
          { missing: missing }
        );
      }
    }

    const changedSets = provided.filter(function (key) {
      return !sameSet(current[key], next[key]);
    });
    if (!changedSets.length) {
      return ok({ ok: true, unchanged: true, module: adminModuleRow(item, current) });
    }

    const versioned = status === "published";
    let saved = item;
    if (versioned) {
      const bumped = await updateGuarded(
        item.id,
        { content_version: (Number(item.content_version) || 1) + 1 },
        item
      );
      if (bumped.error) return bumped.error;
      saved = bumped.saved;
    }

    for (let i = 0; i < changedSets.length; i += 1) {
      const key = changedSets[i];
      try {
        await store.replaceModuleLinkSet(item.id, LINK_SETS[key].kind, next[key]);
      } catch (err) {
        logFailure("module_links_failed", err);
        throw err;
      }
    }

    let revision = null;
    if (versioned) {
      revision = await writeRevision(
        actor,
        saved,
        next,
        changeSummaryFrom(input, "Links changed while published"),
        null
      );
    }
    await auditAction(actor, "module_links", item.id, {
      module_code: item.module_code || null,
      status: status,
      sets: changedSets,
      dimension_count: next.dimension_ids.length,
      practice_count: next.practice_ids.length,
      related_count: next.related_ids.length,
      content_version: Number(saved.content_version) || 1,
      revision_failed: revision && revision.failed ? true : undefined
    });
    if (revision && revision.failed) return revisionFailed(saved, next);
    return ok({ ok: true, module: adminModuleRow(saved, next) });
  }

  /** Only the six check-in areas; anything else refuses the whole request. */
  function parseCheckinAreas(raw) {
    const refuse = deny(
      400,
      "invalid_area",
      "Choose only from the six check-in areas: " + CHECKIN_AREAS.join(", ") + ".",
      { allowed: CHECKIN_AREAS }
    );
    if (!Array.isArray(raw) || raw.length > CHECKIN_AREAS.length) return { error: refuse };
    for (let i = 0; i < raw.length; i += 1) {
      if (typeof raw[i] !== "string" || CHECKIN_AREAS.indexOf(raw[i]) === -1) return { error: refuse };
    }
    return {
      value: CHECKIN_AREAS.filter(function (area) {
        return raw.indexOf(area) !== -1;
      })
    };
  }

  function areasFromRows(rows) {
    return CHECKIN_AREAS.filter(function (area) {
      const source = checkinSourceValue(area);
      return asArray(rows).some(function (row) {
        return row.is_active === true && row.source_value === source;
      });
    });
  }

  /** Check-in areas this module is suggested for on the check-in result. */
  async function getCheckinAreas(moduleId) {
    const loaded = await loadModule(moduleId, null);
    if (loaded.error) return loaded.error;
    const rows = await store.listCheckinAreaRowsForModule(loaded.item.slug, CHECKIN_SOURCE_VALUES);
    return ok({ ok: true, module_id: loaded.item.id, areas: areasFromRows(rows), allowed: CHECKIN_AREAS });
  }

  /**
   * Replaces this module's 'checkin:<area>' rows in recommendation_map with the
   * chosen areas. Other recommendation rows are not touched. Audit: counts only.
   */
  async function setCheckinAreas(actor, moduleId, input) {
    const parsed = parseCheckinAreas(input && input.areas);
    if (parsed.error) return parsed.error;
    const loaded = await loadModule(moduleId, null);
    if (loaded.error) return loaded.error;
    const item = loaded.item;
    let counts;
    try {
      counts = await store.replaceCheckinAreaRowsForModule(item.slug, {
        sourceValues: parsed.value.map(checkinSourceValue),
        allSourceValues: CHECKIN_SOURCE_VALUES,
        mapKey: CHECKIN_MAP_KEY
      });
    } catch (err) {
      logFailure("checkin_areas_failed", err);
      throw err;
    }
    await auditAction(actor, "module_checkin_areas", item.id, {
      area_count: parsed.value.length,
      added_count: counts.added,
      removed_count: counts.removed
    });
    return ok({ ok: true, module_id: item.id, areas: parsed.value });
  }

  async function changeStatus(actor, item, links, opts) {
    const patch = Object.assign({ publication_status: opts.to }, opts.extra || {});
    if (opts.revision) patch.content_version = (Number(item.content_version) || 1) + 1;
    const result = await updateGuarded(item.id, patch, item);
    if (result.error) return result.error;
    const saved = result.saved;
    let revision = null;
    if (opts.revision) {
      revision = await writeRevision(actor, saved, links, opts.summary, opts.approvedBy || null);
    }
    await auditAction(actor, opts.auditAction, item.id, {
      module_code: item.module_code || null,
      from: statusOf(item),
      to: opts.to,
      content_version: Number(saved.content_version) || 1,
      revision_failed: revision && revision.failed ? true : undefined
    });
    if (revision && revision.failed) return revisionFailed(saved, links);
    return ok({ ok: true, module: adminModuleRow(saved, links) });
  }

  async function submitForReview(actor, moduleId, input) {
    const loaded = await loadModule(moduleId, input);
    if (loaded.error) return loaded.error;
    const item = loaded.item;
    if (statusOf(item) !== "draft") {
      return deny(400, "invalid_status", "Only a draft module can be submitted for review.");
    }
    const links = await store.listModuleLinks(item.id);
    const missing = requiredGaps(item, links);
    if (missing.length) {
      return deny(
        400,
        "submit_blocked",
        "Cannot submit for review yet. Missing: " + missing.join("; ") + ".",
        { missing: missing }
      );
    }
    return changeStatus(actor, item, links, {
      to: "in_review",
      revision: true,
      summary: changeSummaryFrom(input, "Submitted for review"),
      auditAction: "module_submit_review"
    });
  }

  async function publish(actor, moduleId, input) {
    const loaded = await loadModule(moduleId, input);
    if (loaded.error) return loaded.error;
    const item = loaded.item;
    if (statusOf(item) !== "in_review") {
      return deny(400, "invalid_status", "Only a module in review can be published.");
    }
    const links = await store.listModuleLinks(item.id);
    const missing = requiredGaps(item, links);
    const markers = findReviewMarkers(item);
    if (markers.length) {
      missing.push("text still marked [REVIEW NEEDED] in " + markers.join(", "));
    }
    if (missing.length) {
      return deny(400, "publish_blocked", "Cannot publish yet. Missing: " + missing.join("; ") + ".", {
        missing: missing,
        review_markers: markers
      });
    }
    return changeStatus(actor, item, links, {
      to: "published",
      extra: { approved_by: actor.user.id, approved_at: nowFn().toISOString() },
      revision: true,
      approvedBy: actor.user.id,
      summary: changeSummaryFrom(input, "Published"),
      auditAction: "module_publish"
    });
  }

  async function unpublish(actor, moduleId, input) {
    const loaded = await loadModule(moduleId, input);
    if (loaded.error) return loaded.error;
    const item = loaded.item;
    if (statusOf(item) !== "published") {
      return deny(400, "not_published", "Only a published module can be unpublished.");
    }
    const links = await store.listModuleLinks(item.id);
    return changeStatus(actor, item, links, {
      to: "unpublished",
      revision: true,
      summary: changeSummaryFrom(input, "Unpublished"),
      auditAction: "module_unpublish"
    });
  }

  async function archive(actor, moduleId, input) {
    const loaded = await loadModule(moduleId, input);
    if (loaded.error) return loaded.error;
    const item = loaded.item;
    if (statusOf(item) === "archived") {
      return deny(400, "invalid_status", "This module is already archived.");
    }
    const links = await store.listModuleLinks(item.id);
    return changeStatus(actor, item, links, { to: "archived", auditAction: "module_archive" });
  }

  async function backToDraft(actor, moduleId, input) {
    const loaded = await loadModule(moduleId, input);
    if (loaded.error) return loaded.error;
    const item = loaded.item;
    const status = statusOf(item);
    if (status !== "in_review" && status !== "unpublished" && status !== "archived") {
      return deny(
        400,
        "invalid_status",
        "Only a module that is in review, unpublished or archived can go back to draft."
      );
    }
    const links = await store.listModuleLinks(item.id);
    return changeStatus(actor, item, links, { to: "draft", auditAction: "module_back_to_draft" });
  }

  // ---- CSV import -----------------------------------------------------------

  /**
   * Parses and validates the CSV text, then checks it against the database.
   * Reads only. A row whose sequence number, title and domain all match an
   * existing module is "already imported" (skipped), so a re-run after a
   * partial failure simply continues.
   */
  async function analyseImport(input) {
    const table = readImportTable(input && input.csv_text);
    if (table.fatal) return { error: deny(table.fatal.status, table.fatal.error, table.fatal.message) };
    const problems = table.problems.slice();
    if (table.headerOk && !table.rows.length && !table.unterminated) {
      problems.push(importProblem(1, null, "The file has a header row but no data rows."));
    }

    const domains = await store.listKnowledgeDomains();
    const dimensions = await store.listHosDimensions();
    const domainsBySlug = new Map(
      domains.map(function (d) {
        return [d.slug, d];
      })
    );
    const dimensionsByKey = new Map(
      dimensions.map(function (d) {
        return [d.key, d];
      })
    );

    const entries = [];
    table.rows.forEach(function (record) {
      if (record.broken) {
        entries.push({ row: record.line, ok: false, broken: true, sequence: null });
        return;
      }
      entries.push(validateImportRow(record, domainsBySlug, dimensionsByKey, problems));
    });

    function flag(entry, column, message) {
      entry.ok = false;
      problems.push(importProblem(entry.row, column, message));
    }

    const firstSeq = new Map();
    const firstSlug = new Map();
    const firstTitle = new Map();
    entries.forEach(function (e) {
      if (e.broken) return;
      if (e.sequence != null) {
        if (firstSeq.has(e.sequence)) {
          flag(e, "sequence_number", "Sequence number " + e.sequence + " is also used on line " + firstSeq.get(e.sequence) + ".");
        } else {
          firstSeq.set(e.sequence, e.row);
        }
      }
      if (e.slug) {
        if (firstSlug.has(e.slug)) {
          flag(e, "slug", "This slug is also used on line " + firstSlug.get(e.slug) + ".");
        } else {
          firstSlug.set(e.slug, e.row);
        }
      }
      if (e.title) {
        const key = e.title.toLowerCase();
        if (firstTitle.has(key)) {
          flag(e, "title", "This title is also used on line " + firstTitle.get(key) + ".");
        } else {
          firstTitle.set(key, e.row);
        }
      }
    });

    const sequences = Array.from(firstSeq.keys());
    const slugs = [];
    entries.forEach(function (e) {
      if (e.slug && slugs.indexOf(e.slug) === -1) slugs.push(e.slug);
      if (e.autoSlug && slugs.indexOf(e.autoSlug) === -1) slugs.push(e.autoSlug);
    });
    const existing =
      sequences.length || slugs.length
        ? await store.findLearningItemsForImport({
            sequence_numbers: sequences,
            module_codes: sequences.map(moduleCodeFor),
            slugs: slugs
          })
        : [];
    const bySeq = new Map();
    const byCode = new Map();
    const takenSlugs = new Set();
    asArray(existing).forEach(function (row) {
      if (row.sequence_number != null) bySeq.set(Number(row.sequence_number), row);
      if (row.module_code) byCode.set(row.module_code, row);
      if (row.slug) takenSlugs.add(row.slug);
    });

    entries.forEach(function (e) {
      if (e.broken || e.sequence == null) return;
      const code = moduleCodeFor(e.sequence);
      const clash = bySeq.get(e.sequence) || byCode.get(code);
      if (clash) {
        const same =
          e.ok &&
          clash.item_kind === "module" &&
          Number(clash.sequence_number) === e.sequence &&
          String(clash.title || "") === e.title &&
          String(clash.knowledge_domain_id || "") === String(e.domainId || "");
        if (same) {
          e.already = true;
          e.existing = clash;
          return;
        }
        flag(e, "sequence_number", "Sequence number " + e.sequence + " (" + code + ") is already used by another module.");
      }
      if (e.slug && takenSlugs.has(e.slug)) flag(e, "slug", "This slug is already in use.");
    });

    // An earlier run that stopped between creating a module and linking its
    // dimensions leaves a draft with no dimensions; the commit completes it.
    const alreadyDrafts = entries.filter(function (e) {
      return e.already && String(e.existing.publication_status || "draft") === "draft";
    });
    if (alreadyDrafts.length) {
      const linked = new Set(
        asArray(
          await store.listModuleIdsWithDimensions(
            alreadyDrafts.map(function (e) {
              return e.existing.id;
            })
          )
        ).map(String)
      );
      alreadyDrafts.forEach(function (e) {
        if (!linked.has(String(e.existing.id))) e.needsLinks = true;
      });
    }

    problems.sort(importProblemOrder);
    const errorRows = new Set(
      problems.map(function (p) {
        return p.row;
      })
    );
    const counts = {
      rows: table.rows.length,
      will_create: entries.filter(function (e) {
        return e.ok && !e.already;
      }).length,
      already_imported: entries.filter(function (e) {
        return e.already;
      }).length,
      links_to_complete: entries.filter(function (e) {
        return e.needsLinks;
      }).length,
      errors: problems.length,
      rows_with_errors: errorRows.size
    };
    return { entries: entries, problems: problems, counts: counts, takenSlugs: takenSlugs };
  }

  function importReport(analysis) {
    return {
      counts: analysis.counts,
      problems: analysis.problems.slice(0, IMPORT_LISTED_PROBLEMS),
      problem_total: analysis.problems.length,
      already_imported: analysis.entries
        .filter(function (e) {
          return e.already;
        })
        .map(function (e) {
          return { row: e.row, module_code: e.existing.module_code || moduleCodeFor(e.sequence) };
        })
    };
  }

  /** Dry run: nothing is written, audited or logged. */
  async function importCheck(input) {
    const analysis = await analyseImport(input);
    if (analysis.error) return analysis.error;
    return ok(
      Object.assign({ ok: true, valid: analysis.problems.length === 0 }, importReport(analysis))
    );
  }

  async function freeImportSlug(base, used) {
    if (!base) return null;
    if (!used.has(base)) return base;
    for (let i = 2; i <= SLUG_ATTEMPTS; i += 1) {
      const suffix = "-" + i;
      const candidate = base.slice(0, MAX_SLUG - suffix.length).replace(/-+$/g, "") + suffix;
      if (used.has(candidate)) continue;
      if (!(await store.findLearningItemBySlug(candidate))) return candidate;
    }
    return null;
  }

  /**
   * Re-parses and re-validates the text (never trusts an earlier check), refuses
   * on any problem, then creates drafts one by one with their dimension links.
   * One audit row with counts only.
   */
  async function importCommit(actor, input) {
    const analysis = await analyseImport(input);
    if (analysis.error) return analysis.error;
    if (analysis.problems.length) {
      return deny(
        400,
        "import_has_errors",
        "Nothing was imported. Fix the " +
          analysis.problems.length +
          (analysis.problems.length === 1 ? " problem" : " problems") +
          " and check the file again.",
        importReport(analysis)
      );
    }

    const toCreate = analysis.entries.filter(function (e) {
      return e.ok && !e.already;
    });
    const toLink = analysis.entries.filter(function (e) {
      return e.needsLinks;
    });
    const used = new Set(analysis.takenSlugs);
    toCreate.forEach(function (e) {
      if (e.slug) used.add(e.slug);
    });

    const created = [];
    const completed = [];
    const notCreated = [];
    let failure = null;

    for (let i = 0; i < toLink.length && !failure; i += 1) {
      const e = toLink[i];
      try {
        await store.replaceModuleLinkSet(e.existing.id, "dimensions", e.dimensionIds);
        completed.push({ row: e.row, module_code: e.existing.module_code || moduleCodeFor(e.sequence) });
      } catch (err) {
        logFailure("import_links_failed", err);
        failure = { row: e.row, error: "links_failed" };
      }
    }

    for (let i = 0; i < toCreate.length; i += 1) {
      const e = toCreate[i];
      if (failure) {
        notCreated.push(e.row);
        continue;
      }
      const code = moduleCodeFor(e.sequence);
      const slug = e.slug || (await freeImportSlug(e.autoSlug, used));
      if (!slug) {
        failure = { row: e.row, error: "slug_taken" };
        notCreated.push(e.row);
        continue;
      }
      used.add(slug);
      let row;
      try {
        row = await store.createModule({
          slug: slug,
          title: e.title,
          language: e.language,
          knowledge_domain_id: e.domainId,
          sequence_number: e.sequence,
          module_code: code,
          summary: e.summary,
          estimated_minutes: e.estimatedMinutes
        });
      } catch (err) {
        logFailure("import_create_failed", err);
        const mapped = dbErrorResult(err);
        failure = { row: e.row, error: mapped ? mapped.body.error : "create_failed" };
        notCreated.push(e.row);
        continue;
      }
      try {
        await store.replaceModuleLinkSet(row.id, "dimensions", e.dimensionIds);
        created.push({ row: e.row, module_code: row.module_code || code, id: row.id });
      } catch (err) {
        logFailure("import_links_failed", err);
        created.push({ row: e.row, module_code: row.module_code || code, id: row.id, links_saved: false });
        failure = { row: e.row, error: "links_failed" };
      }
    }

    const counts = {
      rows: analysis.counts.rows,
      created: created.length,
      already_imported: analysis.counts.already_imported,
      links_completed: completed.length,
      not_created: notCreated.length,
      failed: failure ? 1 : 0
    };
    await auditAction(actor, "module_import", null, counts);

    const report = {
      counts: counts,
      created: created,
      links_completed: completed,
      not_created: notCreated,
      already_imported: importReport(analysis).already_imported
    };
    if (failure) {
      return deny(
        500,
        "import_incomplete",
        "The import stopped at line " +
          failure.row +
          ". " +
          created.length +
          " module" +
          (created.length === 1 ? " was" : "s were") +
          " created. Check the file again and import again: rows already imported are skipped.",
        Object.assign({ failed_row: failure.row, failed_reason: failure.error }, report)
      );
    }
    return ok(Object.assign({ ok: true }, report));
  }

  return {
    listModules,
    getModule,
    linkOptions,
    preview,
    importCheck,
    importCommit,
    createModule,
    saveModule,
    setLinks,
    getCheckinAreas,
    setCheckinAreas,
    submitForReview,
    publish,
    unpublish,
    archive,
    backToDraft
  };
}

module.exports = {
  createAdminModulesService,
  requiredGaps,
  findReviewMarkers,
  snapshotOf,
  moduleCodeFor,
  STATUSES,
  EXPERT_TYPES,
  KNOWLEDGE_TYPES,
  EDITABLE_FIELDS,
  CREATE_FIELDS,
  CHECKIN_SOURCE_VALUES
};
