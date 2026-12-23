"use strict";

/**
 * IP register (Part 7 Step 9). Server side only; ip_assets and its link tables
 * are service_role only. Callers must hold ip:manage before anything here runs.
 *
 * asset_code is generated here as CSL-IP-### (highest existing number + 1) and
 * never changes; staff never type it. Status is only ever what staff choose:
 * nothing is marked registered automatically. The owner (legal_entity) is free
 * text with no default. Audit rows carry ids and counts only.
 */

const { writeAudit } = require("./audit");
const { safeLog } = require("./safe-log");
const { csvCell } = require("./practice-analytics-service");

const ASSET_TYPES = [
  "trademark",
  "copyright",
  "framework",
  "brand_name",
  "content_work",
  "software",
  "trade_secret",
  "other"
];
const IP_STATUSES = ["claimed", "application_filed", "registered", "lapsed"];
const ARCHIVED_FILTERS = ["exclude", "include", "only"];
const FIELDS = ["title", "asset_type", "status", "legal_entity", "reference_number", "notes"];
const LIMITS = { title: 200, legal_entity: 200, reference_number: 120, notes: 2000 };
const LINK_SETS = {
  module_ids: { kind: "modules", max: 100, label: "modules" },
  practice_ids: { kind: "practices", max: 100, label: "practices" }
};
const MAX_CODE = 999;
const CODE_ATTEMPTS = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
// The register must never hold credentials. These catch the obvious shapes only.
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bservice_role\b/i,
  /\bpassword\s*[:=]/i
];
const REGISTERED_MARK_ON_HOS = /Human Operating System\s*(?:®|\(R\))/i;
const STALE_MESSAGE = "This asset was changed by someone else. Reload and try again.";
const CSV_HEADER = [
  "asset_code",
  "title",
  "asset_type",
  "status",
  "owner",
  "reference_number",
  "notes",
  "linked_modules",
  "linked_practices",
  "archived_at",
  "created_at",
  "updated_at"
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
  if (SECRET_PATTERNS.some((re) => re.test(text))) {
    return {
      error: deny(400, "looks_like_secret", label + " looks like it contains a password or key. Never store secrets in the IP register.", {
        field: label
      })
    };
  }
  if (REGISTERED_MARK_ON_HOS.test(text)) {
    return {
      error: deny(400, "registered_mark", "Write Human Operating System with ™, not ®.", { field: label })
    };
  }
  return { value: text || null };
}

function shortCode(err) {
  const code = err && err.code ? String(err.code) : "";
  return /^[A-Za-z0-9_]{1,16}$/.test(code) ? code : "unknown";
}

function assetCodeFor(n) {
  return "CSL-IP-" + String(n).padStart(3, "0");
}

function dbErrorResult(err) {
  const message = err && err.message ? String(err.message) : "";
  if (message.indexOf("ip_assets_asset_code_locked") !== -1) {
    return deny(400, "code_locked", "The asset code cannot change once set.");
  }
  if (message.indexOf("ip_assets_registered_needs_reference") !== -1) {
    return deny(400, "reference_required", "A registered asset needs its registration number.");
  }
  if (message.indexOf("ip_assets_asset_type_check") !== -1) {
    return deny(400, "invalid_asset_type", "Asset type must be one of: " + ASSET_TYPES.join(", ") + ".");
  }
  if (message.indexOf("ip_assets_status_check") !== -1) {
    return deny(400, "invalid_status", "Status must be one of: " + IP_STATUSES.join(", ") + ".");
  }
  if (message.indexOf("ip_assets_reference_number_length") !== -1) {
    return deny(400, "too_long", "Reference number must be " + LIMITS.reference_number + " characters or fewer.");
  }
  if (message.indexOf("ip_assets_notes_length") !== -1) {
    return deny(400, "too_long", "Notes must be " + LIMITS.notes + " characters or fewer.");
  }
  if (message.indexOf("ip_assets_first_published_after_created") !== -1) {
    return deny(400, "invalid_dates", "First published date cannot be before the created date.");
  }
  if (message.indexOf("ip_assets_asset_code_format") !== -1) {
    return deny(500, "code_format", "The asset code could not be generated. Nothing was saved.");
  }
  return null;
}

function linksFor(assetId, links) {
  const id = String(assetId);
  const pick = function (rows) {
    return asArray(rows)
      .filter(function (row) {
        return String(row.ip_asset_id) === id;
      })
      .map(function (row) {
        return String(row.target_id);
      });
  };
  return { module_ids: pick(links && links.modules), practice_ids: pick(links && links.practices) };
}

function assetRow(row, links) {
  const l = links || { module_ids: [], practice_ids: [] };
  return {
    id: row.id,
    asset_code: row.asset_code,
    title: row.title,
    asset_type: row.asset_type || "other",
    status: row.status || "claimed",
    owner: row.legal_entity || null,
    reference_number: row.reference_number || null,
    notes: row.notes || null,
    archived: !!row.archived_at,
    archived_at: row.archived_at || null,
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
    module_ids: l.module_ids.slice(),
    practice_ids: l.practice_ids.slice()
  };
}

function listRow(row, links) {
  const l = links || { module_ids: [], practice_ids: [] };
  return {
    id: row.id,
    asset_code: row.asset_code,
    title: row.title,
    asset_type: row.asset_type || "other",
    status: row.status || "claimed",
    owner: row.legal_entity || null,
    reference_number: row.reference_number || null,
    archived: !!row.archived_at,
    updated_at: row.updated_at || null,
    module_count: l.module_ids.length,
    practice_count: l.practice_ids.length
  };
}

/** Owner input is "owner"; it is stored in legal_entity. */
function parseFields(fields, create) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
    return { error: deny(400, "fields_required", "Send the asset fields.") };
  }
  const input = Object.assign({}, fields);
  if (has(input, "owner")) {
    input.legal_entity = input.owner;
    delete input.owner;
  }
  const unknown = Object.keys(input).filter(function (key) {
    return FIELDS.indexOf(key) === -1;
  });
  if (unknown.length) {
    return {
      error: deny(400, "field_not_allowed", "An asset takes only: title, asset_type, status, owner, reference_number, notes.", {
        fields: unknown.slice(0, 10).map(function (key) {
          return String(key).slice(0, 40);
        })
      })
    };
  }
  const patch = {};
  if (create || has(input, "title")) {
    const title = boundedText(input.title, LIMITS.title, "Asset name", false);
    if (title.error) return { error: title.error };
    if (!title.value) return { error: deny(400, "title_required", "Please enter the asset name.") };
    patch.title = title.value;
  }
  if (create || has(input, "asset_type")) {
    const type = String(input.asset_type == null ? "" : input.asset_type).trim();
    if (ASSET_TYPES.indexOf(type) === -1) {
      return { error: deny(400, "invalid_asset_type", "Asset type must be one of: " + ASSET_TYPES.join(", ") + ".") };
    }
    patch.asset_type = type;
  }
  if (has(input, "status")) {
    const status = String(input.status == null ? "" : input.status).trim();
    if (IP_STATUSES.indexOf(status) === -1) {
      return { error: deny(400, "invalid_status", "Status must be one of: " + IP_STATUSES.join(", ") + ".") };
    }
    patch.status = status;
  } else if (create) {
    patch.status = "claimed";
  }
  const textFields = [
    ["legal_entity", LIMITS.legal_entity, "Owner", false],
    ["reference_number", LIMITS.reference_number, "Reference number", false],
    ["notes", LIMITS.notes, "Notes", true]
  ];
  for (let i = 0; i < textFields.length; i += 1) {
    const cfg = textFields[i];
    if (!has(input, cfg[0])) continue;
    const parsed = boundedText(input[cfg[0]], cfg[1], cfg[2], cfg[3]);
    if (parsed.error) return { error: parsed.error };
    patch[cfg[0]] = parsed.value;
  }
  return { patch: patch };
}

function parseIdList(value, cfg, key) {
  if (!Array.isArray(value)) return { error: deny(400, "invalid_links", key + " must be a list of ids.") };
  const ids = [];
  for (let i = 0; i < value.length; i += 1) {
    const idValue = String(value[i] == null ? "" : value[i]).trim().toLowerCase();
    if (!UUID.test(idValue)) return { error: deny(400, "invalid_links", key + " contains a value that is not a valid id.") };
    if (ids.indexOf(idValue) === -1) ids.push(idValue);
  }
  if (ids.length > cfg.max) return { error: deny(400, "too_many_links", "Link at most " + cfg.max + " " + cfg.label + ".") };
  return { value: ids };
}

function sameSet(a, b) {
  return JSON.stringify(asArray(a).slice().sort()) === JSON.stringify(asArray(b).slice().sort());
}

function buildIpCsv(rows, linksByAsset, moduleCodes, practiceSlugs) {
  const lines = [CSV_HEADER.map(csvCell).join(",")];
  rows.forEach(function (row) {
    const l = linksByAsset(row.id);
    lines.push(
      [
        row.asset_code,
        row.title,
        row.asset_type,
        row.status,
        row.legal_entity,
        row.reference_number,
        row.notes,
        l.module_ids
          .map(function (id) {
            return moduleCodes.get(id) || id;
          })
          .join("; "),
        l.practice_ids
          .map(function (id) {
            return practiceSlugs.get(id) || id;
          })
          .join("; "),
        row.archived_at,
        row.created_at,
        row.updated_at
      ]
        .map(csvCell)
        .join(",")
    );
  });
  return lines.join("\r\n") + "\r\n";
}

function createAdminIpService(deps) {
  const store = deps.store;
  const audit = deps.writeAudit || writeAudit;
  const log = deps.safeLog || safeLog;
  const nowFn =
    deps.now ||
    function () {
      return new Date();
    };

  function logFailure(reason, err) {
    log("admin_ip:fail", err ? { reason: reason, db_code: shortCode(err) } : { reason: reason });
  }

  async function auditAction(actor, action, assetId, details) {
    await audit(store, {
      actor_user_id: actor && actor.user && actor.user.id,
      action: action,
      resource_type: "ip_asset",
      resource_id: assetId || null,
      details: details || {}
    });
  }

  async function loadAsset(assetId, input) {
    const id = String(assetId || "").trim();
    if (!UUID.test(id)) return { error: deny(400, "asset_required", "Choose an asset.") };
    const row = await store.getIpAssetById(id);
    if (!row) return { error: deny(404, "not_found", "That asset was not found.") };
    const expected = input && input.expected_updated_at;
    if (expected != null && expected !== "" && String(expected) !== String(row.updated_at || "")) {
      return { error: deny(409, "stale", STALE_MESSAGE) };
    }
    return { row: row };
  }

  async function updateGuarded(row, patch) {
    try {
      const saved = await store.updateIpAsset(row.id, patch, { expected_updated_at: row.updated_at || null });
      if (!saved) return { error: deny(409, "stale", STALE_MESSAGE) };
      return { saved: saved };
    } catch (err) {
      const mapped = dbErrorResult(err);
      logFailure("ip_update_failed", err);
      if (mapped) return { error: mapped };
      throw err;
    }
  }

  function archivedFilter(raw) {
    const value = String(raw || "").trim() || "exclude";
    return ARCHIVED_FILTERS.indexOf(value) === -1 ? null : value;
  }

  async function listAssets(filters) {
    const archived = archivedFilter(filters && filters.archived);
    if (!archived) return deny(400, "invalid_filter", "archived must be one of: " + ARCHIVED_FILTERS.join(", ") + ".");
    const rows = asArray(await store.listIpAssets({ archived: archived, limit: 1000 }));
    const links = rows.length
      ? await store.listIpAssetLinks(
          rows.map(function (r) {
            return r.id;
          })
        )
      : { modules: [], practices: [] };
    return ok({
      ok: true,
      archived: archived,
      assets: rows.map(function (row) {
        return listRow(row, linksFor(row.id, links));
      }),
      asset_types: ASSET_TYPES.slice(),
      statuses: IP_STATUSES.slice()
    });
  }

  async function getAsset(assetId) {
    const loaded = await loadAsset(assetId);
    if (loaded.error) return loaded.error;
    const links = await store.listIpAssetLinks([loaded.row.id]);
    return ok({
      ok: true,
      asset: assetRow(loaded.row, linksFor(loaded.row.id, links)),
      asset_types: ASSET_TYPES.slice(),
      statuses: IP_STATUSES.slice()
    });
  }

  async function linkOptions() {
    const options = await store.listIpLinkOptions();
    return ok({
      ok: true,
      modules: asArray(options && options.modules).map(function (m) {
        return { id: m.id, module_code: m.module_code || null, title: m.title, publication_status: m.publication_status || null };
      }),
      practices: asArray(options && options.practices).map(function (p) {
        return { id: p.id, slug: p.slug, title: p.title, publication_status: p.publication_status || null };
      })
    });
  }

  async function createAsset(actor, input) {
    const parsed = parseFields(input && input.fields, true);
    if (parsed.error) return parsed.error;
    const patch = parsed.patch;
    if (patch.status === "registered" && !patch.reference_number) {
      return deny(400, "reference_required", "A registered asset needs its registration number.");
    }
    let row = null;
    for (let attempt = 0; attempt < CODE_ATTEMPTS && !row; attempt += 1) {
      const next = (Number(await store.getMaxIpAssetNumber()) || 0) + 1;
      if (next > MAX_CODE) {
        return deny(409, "code_full", "Asset codes go up to CSL-IP-999. No new code is available.");
      }
      try {
        row = await store.createIpAsset({
          asset_code: assetCodeFor(next),
          title: patch.title,
          asset_type: patch.asset_type,
          status: patch.status,
          legal_entity: has(patch, "legal_entity") ? patch.legal_entity : null,
          reference_number: has(patch, "reference_number") ? patch.reference_number : null,
          notes: has(patch, "notes") ? patch.notes : null,
          created_by: (actor && actor.user && actor.user.id) || null
        });
      } catch (err) {
        // Another save took the same number: read the highest again and retry.
        if (err && String(err.code) === "23505") continue;
        const mapped = dbErrorResult(err);
        logFailure("ip_create_failed", err);
        if (mapped) return mapped;
        throw err;
      }
    }
    if (!row) {
      logFailure("ip_code_retries_exhausted");
      return deny(409, "code_busy", "Several assets were saved at the same time. Try again.");
    }
    await auditAction(actor, "ip_asset_create", row.id, { asset_code: row.asset_code });
    return ok({ ok: true, asset: assetRow(row, null) }, 201);
  }

  async function saveAsset(actor, assetId, input) {
    const loaded = await loadAsset(assetId, input);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    if (row.archived_at) return deny(400, "archived", "Restore this asset before editing it.");
    const parsed = parseFields(input && input.fields, false);
    if (parsed.error) return parsed.error;
    const patch = parsed.patch;
    const next = Object.assign({}, row, patch);
    if (next.status === "registered" && !cleanText(next.reference_number)) {
      return deny(400, "reference_required", "A registered asset needs its registration number.");
    }
    const changed = Object.keys(patch).filter(function (key) {
      return String(patch[key] == null ? "" : patch[key]) !== String(row[key] == null ? "" : row[key]);
    });
    const links = linksFor(row.id, await store.listIpAssetLinks([row.id]));
    if (!changed.length) return ok({ ok: true, unchanged: true, asset: assetRow(row, links) });
    const update = {};
    changed.forEach(function (key) {
      update[key] = patch[key];
    });
    const result = await updateGuarded(row, update);
    if (result.error) return result.error;
    await auditAction(actor, "ip_asset_save", row.id, {
      asset_code: row.asset_code,
      changed_count: changed.length,
      status_changed: changed.indexOf("status") !== -1
    });
    return ok({ ok: true, asset: assetRow(result.saved, links) });
  }

  async function setLinks(actor, assetId, input) {
    const loaded = await loadAsset(assetId, input);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    if (row.archived_at) return deny(400, "archived", "Restore this asset before editing it.");
    const provided = Object.keys(LINK_SETS).filter(function (key) {
      return has(input, key);
    });
    if (!provided.length) return deny(400, "links_required", "Send module_ids or practice_ids.");
    const requested = {};
    for (let i = 0; i < provided.length; i += 1) {
      const parsed = parseIdList(input[provided[i]], LINK_SETS[provided[i]], provided[i]);
      if (parsed.error) return parsed.error;
      requested[provided[i]] = parsed.value;
    }
    if (requested.module_ids && requested.module_ids.length) {
      const found = asArray(await store.listLearningItemKindsByIds(requested.module_ids))
        .filter(function (r) {
          return r.item_kind === "module";
        })
        .map(function (r) {
          return String(r.id).toLowerCase();
        });
      const missing = requested.module_ids.filter(function (id) {
        return found.indexOf(id) === -1;
      });
      if (missing.length) return deny(400, "unknown_module", "Only existing modules can be linked.", { module_ids: missing.slice(0, 20) });
    }
    if (requested.practice_ids && requested.practice_ids.length) {
      const found = asArray(await store.listPracticePublicationByIds(requested.practice_ids)).map(function (r) {
        return String(r.id).toLowerCase();
      });
      const missing = requested.practice_ids.filter(function (id) {
        return found.indexOf(id) === -1;
      });
      if (missing.length) {
        return deny(400, "unknown_practice", "Only existing practices can be linked.", { practice_ids: missing.slice(0, 20) });
      }
    }
    const current = linksFor(row.id, await store.listIpAssetLinks([row.id]));
    const next = { module_ids: current.module_ids.slice(), practice_ids: current.practice_ids.slice() };
    provided.forEach(function (key) {
      next[key] = requested[key];
    });
    const changedSets = provided.filter(function (key) {
      return !sameSet(current[key], next[key]);
    });
    if (!changedSets.length) return ok({ ok: true, unchanged: true, asset: assetRow(row, current) });
    const touched = await updateGuarded(row, {});
    if (touched.error) return touched.error;
    for (let i = 0; i < changedSets.length; i += 1) {
      try {
        await store.replaceIpAssetLinkSet(row.id, LINK_SETS[changedSets[i]].kind, next[changedSets[i]]);
      } catch (err) {
        logFailure("ip_links_failed", err);
        throw err;
      }
    }
    await auditAction(actor, "ip_asset_links", row.id, {
      asset_code: row.asset_code,
      module_count: next.module_ids.length,
      practice_count: next.practice_ids.length
    });
    return ok({ ok: true, asset: assetRow(touched.saved, next) });
  }

  async function archiveAsset(actor, assetId, input) {
    const loaded = await loadAsset(assetId, input);
    if (loaded.error) return loaded.error;
    if (loaded.row.archived_at) return deny(400, "already_archived", "This asset is already archived.");
    const result = await updateGuarded(loaded.row, { archived_at: nowFn().toISOString() });
    if (result.error) return result.error;
    await auditAction(actor, "ip_asset_archive", loaded.row.id, { asset_code: loaded.row.asset_code });
    const links = linksFor(loaded.row.id, await store.listIpAssetLinks([loaded.row.id]));
    return ok({ ok: true, asset: assetRow(result.saved, links) });
  }

  async function restoreAsset(actor, assetId, input) {
    const loaded = await loadAsset(assetId, input);
    if (loaded.error) return loaded.error;
    if (!loaded.row.archived_at) return deny(400, "not_archived", "This asset is not archived.");
    const result = await updateGuarded(loaded.row, { archived_at: null });
    if (result.error) return result.error;
    await auditAction(actor, "ip_asset_restore", loaded.row.id, { asset_code: loaded.row.asset_code });
    const links = linksFor(loaded.row.id, await store.listIpAssetLinks([loaded.row.id]));
    return ok({ ok: true, asset: assetRow(result.saved, links) });
  }

  /** CSV of the register; every cell goes through the Part 6 injection-safe csvCell. */
  async function exportCsv(actor, filters) {
    const archived = archivedFilter(filters && filters.archived);
    if (!archived) return deny(400, "invalid_filter", "archived must be one of: " + ARCHIVED_FILTERS.join(", ") + ".");
    const rows = asArray(await store.listIpAssets({ archived: archived, limit: 1000 }));
    const links = rows.length ? await store.listIpAssetLinks() : { modules: [], practices: [] };
    const options = rows.length ? await store.listIpLinkOptions() : { modules: [], practices: [] };
    const moduleCodes = new Map(
      asArray(options.modules).map(function (m) {
        return [String(m.id), m.module_code || m.slug || String(m.id)];
      })
    );
    const practiceSlugs = new Map(
      asArray(options.practices).map(function (p) {
        return [String(p.id), p.slug || String(p.id)];
      })
    );
    const csv = buildIpCsv(
      rows,
      function (assetId) {
        return linksFor(assetId, links);
      },
      moduleCodes,
      practiceSlugs
    );
    await auditAction(actor, "ip_asset_export", null, { row_count: rows.length, archived: archived });
    return { ok: true, status: 200, csv: csv, filename: "ip-register-" + nowFn().toISOString().slice(0, 10) + ".csv" };
  }

  return {
    listAssets,
    getAsset,
    linkOptions,
    createAsset,
    saveAsset,
    setLinks,
    archiveAsset,
    restoreAsset,
    exportCsv
  };
}

module.exports = {
  createAdminIpService,
  assetCodeFor,
  buildIpCsv,
  ASSET_TYPES,
  IP_STATUSES,
  ARCHIVED_FILTERS,
  CSV_HEADER
};
