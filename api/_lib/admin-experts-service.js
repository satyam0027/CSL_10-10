"use strict";

/**
 * Admin experts screen (Part 8 Step 2). Server side only; every table here is
 * service_role only. The route checks the permission for each action before
 * anything in this file runs.
 *
 * Rules kept here (the database repeats the structural ones):
 * - An expert is linked to an existing member account by registered email.
 *   Nothing here creates accounts or grants roles.
 * - An expert becomes active only with at least one verified, unexpired
 *   credential, verified by a staff member who is not that expert.
 * - A credential is verified by someone other than the expert. A registration
 *   needs a number and an authority. show_on_profile only once verified.
 * - Fees are entered in rupees, stored in paise. Only admin:owner approves a fee.
 *   Changing an approved fee withdraws the approval (and takes a paid service
 *   off sale). A paid service is active only with an approved fee and a legal
 *   entity picked from the legal entities list.
 * - Medical services only for a verified registered practitioner. The medical
 *   switch and legal sign-off are not editable here.
 * - A new calendar block reports how many confirmed appointments it overlaps
 *   and cancels nothing.
 * - Audit rows carry ids, field names and counts only, never content.
 */

const { writeAudit } = require("./audit");
const { safeLog } = require("./safe-log");
const { normalizeEmail, isValidEmail } = require("./crypto-hash");
const { isTestAppEnv } = require("./env");

const EXPERT_STATUSES = ["draft", "pending_verification", "active", "suspended", "retired"];
const STATUS_MOVES = {
  draft: ["pending_verification", "retired"],
  pending_verification: ["draft", "active", "retired"],
  active: ["suspended", "retired"],
  suspended: ["active", "retired"],
  retired: []
};
const SLUG_EDITABLE = ["draft", "pending_verification"];
const LANGUAGES = ["en", "hi"];
const CATEGORIES = ["yoga", "ayurveda", "mentorship"];
const CREDENTIAL_KINDS = ["qualification", "registration", "certification"];
const SERVICE_KINDS = ["wellness", "medical"];
const SLOT_KINDS = ["free", "paid", "any"];
const BLOCK_KINDS = ["leave", "holiday", "recording", "content"];
const MAX_FEE_PAISE = 10000000;
const MAX_BLOCK_DAYS = 366;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TEST_NAME = /^zz .+ \(TEST\)$/;
const HTML_TAG = /<\s*[A-Za-z!/]/;
const ZONE_SHAPE = /^(UTC|[A-Za-z]+(\/[A-Za-z0-9_+-]+)+)$/;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const STALE_MESSAGE = "This record was changed by someone else. Reload and try again.";

const MEDICAL_NOTICE = "Medical consultation: OFF. Needs legal sign-off and a verified practitioner.";
const RETENTION_NOTICE = "No automatic deletion.";
const ROLE_NOTE =
  "This screen never creates accounts or grants roles. The owner grants the expert role in the existing Roles screen; the expert then sets up two-step sign-in at their next sign-in.";

const SETTINGS_RANGES = {
  free_sessions_per_category: [0, 10],
  free_no_show_rebookings: [0, 5],
  free_daily_limit_per_expert: [0, 48],
  repeat_no_show_block_days: [0, 365],
  booking_window_days: [1, 90],
  booking_cutoff_minutes: [0, 10080],
  hold_minutes: [2, 60],
  reschedule_free_before_hours: [0, 168],
  paid_free_reschedules: [0, 5],
  join_window_minutes: [0, 60],
  reminder_long_minutes: [60, 4320],
  reminder_short_minutes: [5, 120]
};
const SETTINGS_LOCKED = ["medical_enabled", "medical_legal_signoff_at", "medical_legal_signoff_by"];

const EXPERT_FIELDS = ["display_name", "professional_title", "bio_markdown", "languages", "categories", "timezone", "slug"];
const CREDENTIAL_FIELDS = ["credential_kind", "title", "issuing_authority", "registration_number", "valid_until", "show_on_profile"];
const CREDENTIAL_SUBSTANCE = ["credential_kind", "title", "issuing_authority", "registration_number", "valid_until"];
const SERVICE_FIELDS = [
  "category",
  "service_kind",
  "title",
  "summary",
  "duration_minutes",
  "buffer_minutes",
  "is_free",
  "fee_rupees",
  "booking_window_days",
  "booking_cutoff_minutes",
  "requires_intake",
  "legal_entity_id",
  "sort_order"
];
const RULE_FIELDS = ["weekday", "start_local", "end_local", "timezone", "slot_kind", "valid_from", "valid_until", "is_active"];

function deny(status, error, message, extra) {
  return {
    ok: false,
    status: status,
    body: Object.assign({ ok: false, error: error, message: message || undefined }, extra || {})
  };
}

function ok(body, status) {
  return { ok: true, status: status || 200, body: Object.assign({ ok: true }, body) };
}

function has(obj, key) {
  return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
}

function cleanText(value, multiline) {
  let text = String(value == null ? "" : value)
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL_CHARS, "");
  if (!multiline) text = text.replace(/[\n\t]+/g, " ");
  return text.trim();
}

function text(value, max, label, opts) {
  const o = opts || {};
  if (value == null || value === "") {
    if (o.required) return { error: deny(400, "field_required", label + " is required.", { field: label }) };
    return { value: null };
  }
  if (typeof value !== "string" && typeof value !== "number") {
    return { error: deny(400, "invalid_field", label + " must be text.", { field: label }) };
  }
  const out = cleanText(value, o.multiline);
  if (!out && o.required) return { error: deny(400, "field_required", label + " is required.", { field: label }) };
  if (out.length > max) {
    return { error: deny(400, "too_long", label + " must be " + max + " characters or fewer.", { field: label }) };
  }
  return { value: out || null };
}

function intIn(value, min, max, label, opts) {
  if ((value == null || value === "") && opts && opts.nullable) return { value: null };
  const n = typeof value === "number" ? value : /^-?\d+$/.test(String(value == null ? "" : value).trim()) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) {
    return { error: deny(400, "out_of_range", label + " must be a whole number from " + min + " to " + max + ".", { field: label }) };
  }
  return { value: n };
}

function bool(value, label) {
  if (value === true || value === false) return { value: value };
  return { error: deny(400, "invalid_field", label + " must be true or false.", { field: label }) };
}

function oneOf(value, list, label) {
  const v = String(value == null ? "" : value).trim();
  if (list.indexOf(v) === -1) {
    return { error: deny(400, "invalid_choice", label + " must be one of: " + list.join(", ") + ".", { field: label }) };
  }
  return { value: v };
}

function subsetOf(value, list, label) {
  if (!Array.isArray(value)) return { error: deny(400, "invalid_field", label + " must be a list.", { field: label }) };
  const out = [];
  for (const raw of value) {
    const v = String(raw == null ? "" : raw).trim();
    if (list.indexOf(v) === -1) {
      return { error: deny(400, "invalid_choice", label + " may contain only: " + list.join(", ") + ".", { field: label }) };
    }
    if (out.indexOf(v) === -1) out.push(v);
  }
  return { value: out };
}

function isoDate(value, label) {
  if (value == null || value === "") return { value: null };
  const v = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v + "T00:00:00Z")) || new Date(v + "T00:00:00Z").toISOString().slice(0, 10) !== v) {
    return { error: deny(400, "invalid_date", label + " must be a date (YYYY-MM-DD).", { field: label }) };
  }
  return { value: v };
}

function localTime(value, label) {
  const v = String(value == null ? "" : value).trim();
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/.exec(v);
  if (!m) return { error: deny(400, "invalid_time", label + " must be a time (HH:MM, 24-hour).", { field: label }) };
  return { value: m[1] + ":" + m[2] + ":00" };
}

function validZone(zone) {
  const v = String(zone == null ? "" : zone).trim();
  if (!ZONE_SHAPE.test(v)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: v });
    return true;
  } catch (_err) {
    return false;
  }
}

function zone(value, label) {
  const v = String(value == null ? "" : value).trim();
  if (!validZone(v)) {
    return { error: deny(400, "invalid_timezone", label + " must be an IANA time zone name, for example Asia/Kolkata.", { field: label }) };
  }
  return { value: v };
}

/** Rupees as typed ("499" or "499.50") to integer paise, without floating point. */
function rupeesToPaise(value) {
  if (value == null || value === "") return { value: null };
  const v = String(value).trim().replace(/,/g, "");
  const m = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(v);
  if (!m) return { error: deny(400, "invalid_fee", "Fee must be an amount in rupees, for example 499 or 499.50.", { field: "Fee" }) };
  const paise = Number(m[1]) * 100 + Number((m[2] || "").padEnd(2, "0") || 0);
  if (paise <= 0 || paise > MAX_FEE_PAISE) {
    return { error: deny(400, "invalid_fee", "Fee must be more than ₹0 and at most ₹1,00,000.", { field: "Fee" }) };
  }
  return { value: paise };
}

function paiseToRupees(paise) {
  if (paise == null) return null;
  const whole = Math.floor(paise / 100);
  const rest = paise % 100;
  return rest ? whole + "." + String(rest).padStart(2, "0") : String(whole);
}

function zoneOffsetMs(date, tz) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  }).formatToParts(date);
  const v = {};
  parts.forEach(function (p) {
    v[p.type] = p.value;
  });
  return Date.UTC(+v.year, +v.month - 1, +v.day, +v.hour, +v.minute, +v.second) - date.getTime();
}

/**
 * "YYYY-MM-DDTHH:MM" is read as local time in the expert's zone. A value with
 * Z or an offset is taken as is.
 */
function instant(value, tz, label) {
  const v = String(value == null ? "" : value).trim();
  let ms;
  const local = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (local) {
    const guess = Date.UTC(+local[1], +local[2] - 1, +local[3], +local[4], +local[5]);
    const first = zoneOffsetMs(new Date(guess), tz);
    ms = guess - first;
    const second = zoneOffsetMs(new Date(ms), tz);
    if (second !== first) ms = guess - second;
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v)) {
    ms = Date.parse(v);
  }
  if (ms == null || Number.isNaN(ms)) {
    return { error: deny(400, "invalid_time", label + " must be a date and time.", { field: label }) };
  }
  return { value: new Date(ms).toISOString() };
}

/** tstzrange text from PostgREST ("[\"2026-…\",\"2026-…\")") or the memory store. */
function parseRange(raw) {
  const m = /^[[(]"?([^",]+)"?,"?([^")]+)"?[\])]$/.exec(String(raw || "").trim());
  if (!m) return { starts_at: null, ends_at: null };
  const iso = function (v) {
    return v
      .trim()
      .replace(" ", "T")
      .replace(/([+-]\d{2})$/, "$1:00")
      .replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  };
  const start = Date.parse(iso(m[1]));
  const end = Date.parse(iso(m[2]));
  return {
    starts_at: Number.isNaN(start) ? null : new Date(start).toISOString(),
    ends_at: Number.isNaN(end) ? null : new Date(end).toISOString()
  };
}

function unknownFields(input, allowed) {
  return Object.keys(input || {}).filter(function (k) {
    return allowed.indexOf(k) === -1;
  });
}

function fieldsBody(body) {
  const fields = body && body.fields;
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return null;
  return fields;
}

function shortCode(err) {
  const code = err && err.code ? String(err.code) : "";
  return /^[A-Za-z0-9_]{1,16}$/.test(code) ? code : "unknown";
}

function dbErrorResult(err) {
  const message = err && err.message ? String(err.message) : "";
  const map = [
    ["experts_slug_unique", 409, "slug_taken", "Another expert already uses that address name (slug)."],
    ["experts_user_unique", 409, "member_already_linked", "That member account is already linked to another expert."],
    ["experts_active_needs_verification", 409, "needs_verification", "An active expert must be verified first."],
    ["experts_registered_practitioner_needs_verified_registration", 409, "needs_verified_registration", "The registered-practitioner flag needs a verified registration."],
    ["experts_test_naming", 400, "test_name_rule", "Test experts must be named \"zz ... (TEST)\" with a zz- address; real experts must not be."],
    ["experts_bio_no_html", 400, "bio_html", "The bio may use limited Markdown only. HTML is not allowed."],
    ["part08_invalid_timezone", 400, "invalid_timezone", "Time zone must be an IANA time zone name."],
    ["expert_credentials_registration_fields", 400, "registration_fields", "A registration needs its number and issuing authority."],
    ["expert_credentials_profile_needs_verified", 409, "not_verified", "Only a verified credential can be shown on the profile."],
    ["expert_services_code_unique", 409, "service_code_taken", "That service code is already used."],
    ["expert_services_paid_active_needs_fee", 409, "paid_needs_approval", "A paid service can be active only with an approved fee and a legal entity."],
    ["expert_services_fee_matches_kind", 400, "fee_kind", "A free service has no fee; a paid service needs a fee above ₹0."],
    ["expert_services_medical_is_ayurveda", 400, "medical_category", "A medical service must be in the Ayurveda category."],
    ["expert_services_medical_needs_registered_practitioner", 409, "medical_needs_practitioner", "Medical services are only for a verified registered practitioner."],
    ["expert_availability_rules_order", 400, "invalid_times", "The end time must be after the start time."],
    ["appointment_settings_reminders_order", 400, "reminder_order", "The short reminder must be sooner than the long reminder."],
    ["appointment_settings_medical_needs_signoff", 409, "medical_locked", "The medical switch needs a recorded legal sign-off."]
  ];
  for (const entry of map) {
    if (message.indexOf(entry[0]) !== -1) return deny(entry[1], entry[2], entry[3]);
  }
  if (err && err.code === "23514") return deny(400, "check_failed", "The database refused this change. Check the values and try again.");
  return null;
}

function feeLabel(row) {
  if (row.is_free) return "Free";
  if (row.fee_paise == null) return "No fee entered";
  return row.fee_approved ? "Approved" : "Proposed, not approved";
}

function expertOut(row) {
  return {
    id: row.id,
    slug: row.slug,
    display_name: row.display_name,
    professional_title: row.professional_title || null,
    bio_markdown: row.bio_markdown || null,
    languages: row.languages || [],
    categories: row.categories || [],
    timezone: row.timezone,
    status: row.status,
    is_registered_practitioner: !!row.is_registered_practitioner,
    verified_at: row.verified_at || null,
    verified_by_set: !!row.verified_by,
    is_test: !!row.is_test,
    created_at: row.created_at || null,
    updated_at: row.updated_at || null
  };
}

function expertListOut(row) {
  return {
    id: row.id,
    slug: row.slug,
    display_name: row.display_name,
    status: row.status,
    timezone: row.timezone,
    categories: row.categories || [],
    is_registered_practitioner: !!row.is_registered_practitioner,
    is_test: !!row.is_test,
    updated_at: row.updated_at || null
  };
}

function credentialOut(row) {
  return {
    id: row.id,
    expert_id: row.expert_id,
    credential_kind: row.credential_kind,
    title: row.title,
    issuing_authority: row.issuing_authority || null,
    registration_number: row.registration_number || null,
    valid_until: row.valid_until || null,
    verification_status: row.verification_status,
    verified_at: row.verified_at || null,
    show_on_profile: !!row.show_on_profile,
    updated_at: row.updated_at || null
  };
}

function serviceOut(row) {
  return {
    id: row.id,
    service_code: row.service_code,
    expert_id: row.expert_id,
    category: row.category,
    service_kind: row.service_kind,
    title: row.title,
    summary: row.summary || null,
    duration_minutes: row.duration_minutes,
    buffer_minutes: row.buffer_minutes,
    is_free: !!row.is_free,
    fee_paise: row.is_free ? null : row.fee_paise == null ? null : row.fee_paise,
    fee_rupees: row.is_free ? null : paiseToRupees(row.fee_paise),
    fee_approved: !!row.fee_approved,
    fee_label: feeLabel(row),
    booking_window_days: row.booking_window_days == null ? null : row.booking_window_days,
    booking_cutoff_minutes: row.booking_cutoff_minutes == null ? null : row.booking_cutoff_minutes,
    requires_intake: !!row.requires_intake,
    legal_entity_id: row.legal_entity_id || null,
    is_active: !!row.is_active,
    sort_order: row.sort_order || 0,
    updated_at: row.updated_at || null
  };
}

function ruleOut(row) {
  return {
    id: row.id,
    expert_id: row.expert_id,
    weekday: row.weekday,
    start_local: String(row.start_local || "").slice(0, 5),
    end_local: String(row.end_local || "").slice(0, 5),
    timezone: row.timezone,
    slot_kind: row.slot_kind,
    valid_from: row.valid_from || null,
    valid_until: row.valid_until || null,
    is_active: row.is_active !== false,
    updated_at: row.updated_at || null
  };
}

function blockOut(row) {
  const range = parseRange(row.blocked);
  return {
    id: row.id,
    expert_id: row.expert_id,
    block_kind: row.block_kind,
    starts_at: range.starts_at,
    ends_at: range.ends_at,
    status: row.status,
    updated_at: row.updated_at || null
  };
}

function legalEntityOut(row) {
  return { id: row.id, code: row.code, legal_name: row.legal_name, is_active: row.is_active !== false };
}

/** Why medical cannot be picked for this expert, or null when it can. */
function medicalBlockedReason(expert) {
  if (!expert.is_registered_practitioner) {
    return "Medical services are only for a verified registered practitioner. This expert has no verified registration credential.";
  }
  if ((expert.categories || []).indexOf("ayurveda") === -1) {
    return "Medical services must be in the Ayurveda category, and this expert has no Ayurveda category.";
  }
  return null;
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
}

function createAdminExpertsService(deps) {
  const store = deps.store;
  const env = deps.env || {};
  const audit = deps.writeAudit || writeAudit;
  const log = deps.safeLog || safeLog;
  const nowFn =
    deps.now ||
    function () {
      return new Date();
    };
  const testEnv = isTestAppEnv(env);

  function db() {
    return store.expertsAdmin();
  }

  function actorId(actor) {
    return (actor && actor.user && actor.user.id) || null;
  }

  function nowIso() {
    return nowFn().toISOString();
  }

  function today() {
    return nowIso().slice(0, 10);
  }

  async function auditAction(actor, action, resourceType, resourceId, details, subjectUserId) {
    await audit(store, {
      actor_user_id: actorId(actor),
      subject_user_id: subjectUserId || null,
      action: action,
      resource_type: resourceType,
      resource_id: resourceId || null,
      details: details || {}
    });
  }

  async function guarded(fn, reason) {
    try {
      return { value: await fn() };
    } catch (err) {
      const mapped = dbErrorResult(err);
      log("admin_experts:fail", { reason: reason, db_code: shortCode(err) });
      if (mapped) return { error: mapped };
      throw err;
    }
  }

  function staleCheck(row, input) {
    const expected = input && input.expected_updated_at;
    if (expected != null && expected !== "" && String(expected) !== String(row.updated_at || "")) {
      return deny(409, "stale", STALE_MESSAGE);
    }
    return null;
  }

  async function loadBy(getter, idValue, label, input) {
    const idText = String(idValue || "").trim();
    if (!idText) return { error: deny(400, "id_required", "Choose " + label + ".") };
    const row = UUID.test(idText) ? await getter(idText) : null;
    if (!row) return { error: deny(404, "not_found", "That record was not found.") };
    const stale = staleCheck(row, input);
    if (stale) return { error: stale };
    return { row: row };
  }

  function loadExpert(idValue, input) {
    return loadBy(
      function (id) {
        return db().getExpertById(id);
      },
      idValue,
      "an expert",
      input
    );
  }

  async function update(method, row, patch, reason) {
    const result = await guarded(function () {
      return db()[method](row.id, patch, { expected_updated_at: row.updated_at || null });
    }, reason);
    if (result.error) return { error: result.error };
    if (!result.value) return { error: deny(409, "stale", STALE_MESSAGE) };
    return { saved: result.value };
  }

  async function memberByEmail(rawEmail) {
    const email = normalizeEmail(String(rawEmail || ""));
    if (!email || !isValidEmail(email)) {
      return { error: deny(400, "email_required", "Enter the member's registered email address.") };
    }
    const contact = await store.findVerifiedContactByEmail(email);
    const user = contact && contact.user_id ? await store.findUserById(contact.user_id) : null;
    if (!user) {
      return { error: deny(404, "member_not_found", "No member account uses that registered email. Ask the person to register first; this screen never creates accounts.") };
    }
    if (user.status && user.status !== "active") {
      return { error: deny(409, "member_not_active", "That member account is closed or not active.") };
    }
    return { user: user };
  }

  async function memberStatus(userId) {
    const [roles, mfa, linked] = await Promise.all([
      store.listRoleGrants ? store.listRoleGrants(userId) : [],
      db().getMfaStatus(userId),
      db().getExpertByUserId(userId)
    ]);
    const hasExpertRole = (roles || []).some(function (r) {
      return r && r.role === "expert" && !r.revoked_at;
    });
    return {
      has_expert_role: hasExpertRole,
      mfa_enrolled: !!(mfa && !mfa.disabled_at),
      linked_expert: linked ? { id: linked.id, display_name: linked.display_name } : null
    };
  }

  /** Test names only on the test project, and then always zz ... (TEST) with a zz- slug. */
  function namingCheck(displayName, slug, isTest) {
    const looksTest = /^zz /i.test(displayName) || /\(TEST\)/i.test(displayName) || /^zz-/.test(slug);
    if (isTest) {
      if (!TEST_NAME.test(displayName) || !/^zz-/.test(slug)) {
        return deny(400, "test_name_rule", "Test experts must be named \"zz ... (TEST)\" and use an address name starting with zz-.");
      }
      return null;
    }
    if (looksTest) {
      return deny(400, "test_name_rule", "Names starting with \"zz\", containing \"(TEST)\" or addresses starting with zz- are for test experts on the test project only.");
    }
    return null;
  }

  function parseExpertFields(fields, create) {
    const unknown = unknownFields(fields, EXPERT_FIELDS);
    if (unknown.length) {
      return { error: deny(400, "field_not_allowed", "An expert takes only: " + EXPERT_FIELDS.join(", ") + ".", { fields: unknown.slice(0, 10) }) };
    }
    const patch = {};
    if (create || has(fields, "display_name")) {
      const v = text(fields.display_name, 120, "Display name", { required: true });
      if (v.error) return v;
      patch.display_name = v.value;
    }
    if (create || has(fields, "slug")) {
      const v = String(fields.slug == null ? "" : fields.slug).trim().toLowerCase();
      if (!v || v.length > 80 || !SLUG.test(v)) {
        return { error: deny(400, "invalid_slug", "Address name (slug) must be lowercase letters, numbers and single hyphens, at most 80 characters.") };
      }
      patch.slug = v;
    }
    if (has(fields, "professional_title")) {
      const v = text(fields.professional_title, 120, "Professional title");
      if (v.error) return v;
      patch.professional_title = v.value;
    }
    if (has(fields, "bio_markdown")) {
      const v = text(fields.bio_markdown, 4000, "Bio", { multiline: true });
      if (v.error) return v;
      if (v.value && HTML_TAG.test(v.value)) {
        return { error: deny(400, "bio_html", "The bio may use limited Markdown only. HTML is not allowed.") };
      }
      patch.bio_markdown = v.value;
    }
    if (create || has(fields, "languages")) {
      const v = subsetOf(fields.languages == null ? [] : fields.languages, LANGUAGES, "Languages");
      if (v.error) return v;
      patch.languages = v.value;
    }
    if (create || has(fields, "categories")) {
      const v = subsetOf(fields.categories == null ? [] : fields.categories, CATEGORIES, "Categories");
      if (v.error) return v;
      patch.categories = v.value;
    }
    if (create || has(fields, "timezone")) {
      const v = zone(fields.timezone == null || fields.timezone === "" ? "Asia/Kolkata" : fields.timezone, "Time zone");
      if (v.error) return v;
      patch.timezone = v.value;
    }
    return { patch: patch };
  }

  // ---------------------------------------------------------------- reads

  async function listExperts() {
    const rows = await db().listExperts();
    return ok({ experts: rows.map(expertListOut) });
  }

  async function getExpert(idValue, caps) {
    const loaded = await loadExpert(idValue);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    const body = { expert: expertOut(row), medical_notice: MEDICAL_NOTICE };
    if (caps.expert_ops) {
      const [member, credentials, services, rules] = await Promise.all([
        memberStatus(row.user_id),
        db().listCredentials(row.id),
        db().listServices(row.id),
        db().listRules(row.id)
      ]);
      body.member = { has_expert_role: member.has_expert_role, mfa_enrolled: member.mfa_enrolled, role_note: ROLE_NOTE };
      body.credentials = credentials.map(credentialOut);
      body.services = services.map(serviceOut);
      body.rules = rules.map(ruleOut);
      body.medical_blocked_reason = medicalBlockedReason(row);
      body.can_activate = activationProblem(row, credentials, null) === null;
    }
    if (caps.scheduling) {
      const blocks = await db().listBlocks(row.id);
      body.blocks = blocks.map(blockOut);
    }
    return ok(body);
  }

  async function legalEntities() {
    const rows = await db().listLegalEntities();
    return ok({
      legal_entities: rows
        .filter(function (r) {
          return r.is_active !== false;
        })
        .map(legalEntityOut)
    });
  }

  async function getSettings() {
    const [settings, retention] = await Promise.all([db().getSettings(), db().listRetentionSettings()]);
    if (!settings) return deny(404, "not_found", "The appointment settings row is missing. Apply the Part 8 migrations first.");
    const editable = {};
    Object.keys(SETTINGS_RANGES).forEach(function (k) {
      editable[k] = settings[k];
    });
    return ok({
      settings: editable,
      ranges: SETTINGS_RANGES,
      updated_at: settings.updated_at || null,
      medical: {
        enabled: !!settings.medical_enabled,
        legal_signoff_recorded: !!settings.medical_legal_signoff_at,
        editable: false,
        notice: settings.medical_enabled ? "Medical consultation: ON. Not editable on this screen." : MEDICAL_NOTICE
      },
      retention: {
        editable: false,
        notice: RETENTION_NOTICE,
        rows: retention.map(function (r) {
          return {
            record_type: r.record_type,
            retention_days: r.retention_days == null ? null : r.retention_days,
            auto_delete_enabled: false,
            decided_at: r.decided_at || null
          };
        })
      }
    });
  }

  // ---------------------------------------------------------------- experts

  async function lookupMember(_actor, body) {
    const found = await memberByEmail(body && body.member_email);
    if (found.error) return found.error;
    const status = await memberStatus(found.user.id);
    return ok({
      member: {
        display_id: found.user.display_id || null,
        has_expert_role: status.has_expert_role,
        mfa_enrolled: status.mfa_enrolled,
        linked_expert: status.linked_expert
      },
      role_note: ROLE_NOTE
    });
  }

  async function createExpert(actor, body) {
    const fields = fieldsBody(body);
    if (!fields) return deny(400, "fields_required", "Send the expert fields.");
    const parsed = parseExpertFields(fields, true);
    if (parsed.error) return parsed.error;
    const isTest = testEnv && TEST_NAME.test(parsed.patch.display_name);
    const naming = namingCheck(parsed.patch.display_name, parsed.patch.slug, isTest);
    if (naming) return naming;
    const found = await memberByEmail(body.member_email);
    if (found.error) return found.error;
    const status = await memberStatus(found.user.id);
    if (status.linked_expert) {
      return deny(409, "member_already_linked", "That member account is already linked to another expert.");
    }
    const row = Object.assign({}, parsed.patch, {
      user_id: found.user.id,
      status: "draft",
      is_test: isTest,
      created_by: actorId(actor)
    });
    const result = await guarded(function () {
      return db().insertExpert(row);
    }, "expert_insert_failed");
    if (result.error) return result.error;
    await auditAction(actor, "expert.create", "expert", result.value.id, { status: "draft", is_test: isTest }, found.user.id);
    return ok(
      {
        expert: expertOut(result.value),
        member: { has_expert_role: status.has_expert_role, mfa_enrolled: status.mfa_enrolled, role_note: ROLE_NOTE }
      },
      201
    );
  }

  async function updateExpert(actor, idValue, body) {
    const fields = fieldsBody(body);
    if (!fields) return deny(400, "fields_required", "Send the expert fields.");
    const loaded = await loadExpert(idValue, body);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    const parsed = parseExpertFields(fields, false);
    if (parsed.error) return parsed.error;
    const patch = parsed.patch;
    if (has(patch, "slug") && patch.slug !== row.slug && SLUG_EDITABLE.indexOf(row.status) === -1) {
      return deny(409, "slug_locked", "The address name (slug) can change only while the expert is draft or pending verification, so public links do not break.");
    }
    const naming = namingCheck(patch.display_name || row.display_name, patch.slug || row.slug, !!row.is_test);
    if (naming) return naming;
    if (!Object.keys(patch).length) return deny(400, "nothing_to_change", "Nothing to change.");
    const saved = await update("updateExpert", row, patch, "expert_update_failed");
    if (saved.error) return saved.error;
    await auditAction(actor, "expert.update", "expert", row.id, { fields: Object.keys(patch) });
    return ok({ expert: expertOut(saved.saved) });
  }

  async function linkMember(actor, idValue, body) {
    const loaded = await loadExpert(idValue, body);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    if (SLUG_EDITABLE.indexOf(row.status) === -1) {
      return deny(409, "link_locked", "The member account can change only while the expert is draft or pending verification.");
    }
    const found = await memberByEmail(body && body.member_email);
    if (found.error) return found.error;
    if (found.user.id === row.user_id) return deny(400, "nothing_to_change", "The expert is already linked to that member account.");
    const status = await memberStatus(found.user.id);
    if (status.linked_expert) {
      return deny(409, "member_already_linked", "That member account is already linked to another expert.");
    }
    const saved = await update("updateExpert", row, { user_id: found.user.id }, "expert_link_failed");
    if (saved.error) return saved.error;
    await auditAction(actor, "expert.link_member", "expert", row.id, {}, found.user.id);
    return ok({
      expert: expertOut(saved.saved),
      member: { has_expert_role: status.has_expert_role, mfa_enrolled: status.mfa_enrolled, role_note: ROLE_NOTE }
    });
  }

  function activeCredential(c) {
    return c.verification_status === "verified" && (!c.valid_until || c.valid_until >= today());
  }

  function activationProblem(expert, credentials, actor) {
    if (!credentials.some(activeCredential)) {
      return deny(409, "needs_verified_credential", "An expert can become active only with at least one verified, unexpired credential.");
    }
    if (actor && actorId(actor) === expert.user_id) {
      return deny(403, "verifier_is_expert", "You cannot verify yourself. Another staff member must activate this expert.");
    }
    return null;
  }

  async function setExpertStatus(actor, idValue, body) {
    const loaded = await loadExpert(idValue, body);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    const next = oneOf(body && body.status, EXPERT_STATUSES, "Status");
    if (next.error) return next.error;
    const to = next.value;
    if (to === row.status) return deny(400, "nothing_to_change", "The expert already has that status.");
    if ((STATUS_MOVES[row.status] || []).indexOf(to) === -1) {
      return deny(409, "status_move_refused", "An expert cannot move from " + row.status + " to " + to + ".", {
        allowed: (STATUS_MOVES[row.status] || []).slice()
      });
    }
    const patch = { status: to };
    if (to === "active") {
      const credentials = await db().listCredentials(row.id);
      const problem = activationProblem(row, credentials, actor);
      if (problem) return problem;
      patch.verified_by = actorId(actor);
      patch.verified_at = nowIso();
    }
    const saved = await update("updateExpert", row, patch, "expert_status_failed");
    if (saved.error) return saved.error;
    await auditAction(actor, "expert.status", "expert", row.id, { from: row.status, to: to });
    return ok({ expert: expertOut(saved.saved) });
  }

  // ---------------------------------------------------------------- credentials

  function parseCredentialFields(fields, create, current) {
    const unknown = unknownFields(fields, CREDENTIAL_FIELDS);
    if (unknown.length) {
      return { error: deny(400, "field_not_allowed", "A credential takes only: " + CREDENTIAL_FIELDS.join(", ") + ".", { fields: unknown.slice(0, 10) }) };
    }
    if (create && has(fields, "show_on_profile") && fields.show_on_profile) {
      return { error: deny(409, "not_verified", "Only a verified credential can be shown on the profile.") };
    }
    const patch = {};
    if (create || has(fields, "credential_kind")) {
      const v = oneOf(fields.credential_kind, CREDENTIAL_KINDS, "Credential kind");
      if (v.error) return v;
      patch.credential_kind = v.value;
    }
    if (create || has(fields, "title")) {
      const v = text(fields.title, 160, "Credential title", { required: true });
      if (v.error) return v;
      patch.title = v.value;
    }
    if (has(fields, "issuing_authority")) {
      const v = text(fields.issuing_authority, 160, "Issuing authority");
      if (v.error) return v;
      patch.issuing_authority = v.value;
    }
    if (has(fields, "registration_number")) {
      const v = text(fields.registration_number, 80, "Registration number");
      if (v.error) return v;
      patch.registration_number = v.value;
    }
    if (has(fields, "valid_until")) {
      const v = isoDate(fields.valid_until, "Valid until");
      if (v.error) return v;
      patch.valid_until = v.value;
    }
    if (!create && has(fields, "show_on_profile")) {
      const v = bool(fields.show_on_profile, "Show on profile");
      if (v.error) return v;
      patch.show_on_profile = v.value;
    }
    const merged = Object.assign({}, current || {}, patch);
    if (merged.credential_kind === "registration" && !(merged.registration_number && merged.issuing_authority)) {
      return { error: deny(400, "registration_fields", "A registration needs its registration number and issuing authority.") };
    }
    return { patch: patch };
  }

  async function addCredential(actor, body) {
    const fields = fieldsBody(body);
    if (!fields) return deny(400, "fields_required", "Send the credential fields.");
    const loaded = await loadExpert(body.expert_id);
    if (loaded.error) return loaded.error;
    const parsed = parseCredentialFields(fields, true, null);
    if (parsed.error) return parsed.error;
    const row = Object.assign(
      { issuing_authority: null, registration_number: null, valid_until: null },
      parsed.patch,
      { expert_id: loaded.row.id, verification_status: "pending", show_on_profile: false }
    );
    const result = await guarded(function () {
      return db().insertCredential(row);
    }, "credential_insert_failed");
    if (result.error) return result.error;
    await auditAction(actor, "expert_credential.create", "expert_credential", result.value.id, {
      expert_id: loaded.row.id,
      kind: row.credential_kind
    });
    return ok({ credential: credentialOut(result.value) }, 201);
  }

  function loadCredential(idValue, input) {
    return loadBy(
      function (id) {
        return db().getCredentialById(id);
      },
      idValue,
      "a credential",
      input
    );
  }

  async function updateCredential(actor, idValue, body) {
    const fields = fieldsBody(body);
    if (!fields) return deny(400, "fields_required", "Send the credential fields.");
    const loaded = await loadCredential(idValue, body);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    const parsed = parseCredentialFields(fields, false, row);
    if (parsed.error) return parsed.error;
    const patch = parsed.patch;
    const changed = CREDENTIAL_SUBSTANCE.filter(function (k) {
      return has(patch, k) && String(patch[k] == null ? "" : patch[k]) !== String(row[k] == null ? "" : row[k]);
    });
    let resetToPending = false;
    if (changed.length && (row.verification_status === "verified" || row.verification_status === "rejected")) {
      Object.assign(patch, { verification_status: "pending", verified_by: null, verified_at: null, show_on_profile: false });
      resetToPending = true;
    }
    if (patch.show_on_profile === true && (patch.verification_status || row.verification_status) !== "verified") {
      return deny(409, "not_verified", "Only a verified credential can be shown on the profile.");
    }
    if (!Object.keys(patch).length) return deny(400, "nothing_to_change", "Nothing to change.");
    const saved = await update("updateCredential", row, patch, "credential_update_failed");
    if (saved.error) return saved.error;
    await auditAction(actor, "expert_credential.update", "expert_credential", row.id, {
      expert_id: row.expert_id,
      fields: Object.keys(fields),
      reset_to_pending: resetToPending
    });
    return ok({ credential: credentialOut(saved.saved), reset_to_pending: resetToPending });
  }

  async function verifyCredential(actor, idValue, body) {
    const loaded = await loadCredential(idValue, body);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    const expert = await db().getExpertById(row.expert_id);
    if (!expert) return deny(404, "not_found", "That record was not found.");
    if (actorId(actor) === expert.user_id) {
      return deny(403, "verifier_is_expert", "You cannot verify your own credential. Another staff member must do it.");
    }
    if (row.verification_status !== "pending") {
      return deny(409, "not_pending", "Only a pending credential can be verified. Edit a rejected credential to send it back to pending.");
    }
    if (row.valid_until && row.valid_until < today()) {
      return deny(409, "credential_expired", "This credential's valid-until date has passed.");
    }
    if (row.credential_kind === "registration" && !(row.registration_number && row.issuing_authority)) {
      return deny(400, "registration_fields", "A registration needs its registration number and issuing authority.");
    }
    const saved = await update(
      "updateCredential",
      row,
      { verification_status: "verified", verified_by: actorId(actor), verified_at: nowIso() },
      "credential_verify_failed"
    );
    if (saved.error) return saved.error;
    let practitioner = !!expert.is_registered_practitioner;
    if (row.credential_kind === "registration" && !practitioner) {
      const flagged = await guarded(function () {
        return db().updateExpert(expert.id, { is_registered_practitioner: true });
      }, "practitioner_flag_failed");
      if (flagged.error) return flagged.error;
      practitioner = !!(flagged.value && flagged.value.is_registered_practitioner);
    }
    await auditAction(actor, "expert_credential.verify", "expert_credential", row.id, {
      expert_id: row.expert_id,
      kind: row.credential_kind
    });
    return ok({ credential: credentialOut(saved.saved), is_registered_practitioner: practitioner });
  }

  async function rejectCredential(actor, idValue, body) {
    const loaded = await loadCredential(idValue, body);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    const expert = await db().getExpertById(row.expert_id);
    if (!expert) return deny(404, "not_found", "That record was not found.");
    if (actorId(actor) === expert.user_id) {
      return deny(403, "verifier_is_expert", "You cannot review your own credential. Another staff member must do it.");
    }
    if (row.verification_status !== "pending" && row.verification_status !== "verified") {
      return deny(409, "not_reviewable", "Only a pending or verified credential can be rejected.");
    }
    const saved = await update(
      "updateCredential",
      row,
      { verification_status: "rejected", verified_by: null, verified_at: null, show_on_profile: false },
      "credential_reject_failed"
    );
    if (saved.error) return saved.error;
    await auditAction(actor, "expert_credential.reject", "expert_credential", row.id, {
      expert_id: row.expert_id,
      kind: row.credential_kind
    });
    return ok({ credential: credentialOut(saved.saved) });
  }

  // ---------------------------------------------------------------- services

  async function checkLegalEntity(idValue) {
    if (idValue == null || idValue === "") return { value: null };
    const idText = String(idValue).trim();
    if (!UUID.test(idText)) return { error: deny(400, "invalid_legal_entity", "Pick a legal entity from the list.") };
    const row = await db().getLegalEntityById(idText);
    if (!row || row.is_active === false) {
      return { error: deny(400, "invalid_legal_entity", "Pick an active legal entity from the list.") };
    }
    return { value: row.id };
  }

  async function parseServiceFields(fields, create, expert, current) {
    const unknown = unknownFields(fields, SERVICE_FIELDS);
    if (unknown.length) {
      return { error: deny(400, "field_not_allowed", "A service takes only: " + SERVICE_FIELDS.join(", ") + ".", { fields: unknown.slice(0, 10) }) };
    }
    const patch = {};
    if (create || has(fields, "category")) {
      const v = oneOf(fields.category, CATEGORIES, "Category");
      if (v.error) return v;
      if ((expert.categories || []).indexOf(v.value) === -1) {
        return { error: deny(400, "category_not_on_expert", "Add the " + v.value + " category to the expert first.") };
      }
      patch.category = v.value;
    }
    if (create || has(fields, "service_kind")) {
      const v = oneOf(fields.service_kind == null || fields.service_kind === "" ? "wellness" : fields.service_kind, SERVICE_KINDS, "Service kind");
      if (v.error) return v;
      patch.service_kind = v.value;
    }
    if (create || has(fields, "title")) {
      const v = text(fields.title, 120, "Service title", { required: true });
      if (v.error) return v;
      patch.title = v.value;
    }
    if (has(fields, "summary")) {
      const v = text(fields.summary, 500, "Summary", { multiline: true });
      if (v.error) return v;
      patch.summary = v.value;
    }
    if (create || has(fields, "duration_minutes")) {
      const v = intIn(fields.duration_minutes, 5, 240, "Duration (minutes)");
      if (v.error) return v;
      patch.duration_minutes = v.value;
    }
    if (create || has(fields, "buffer_minutes")) {
      const v = intIn(fields.buffer_minutes == null ? 0 : fields.buffer_minutes, 0, 120, "Buffer (minutes)");
      if (v.error) return v;
      patch.buffer_minutes = v.value;
    }
    if (create || has(fields, "is_free")) {
      const v = bool(fields.is_free, "Free session");
      if (v.error) return v;
      patch.is_free = v.value;
    }
    if (has(fields, "fee_rupees")) {
      const v = rupeesToPaise(fields.fee_rupees);
      if (v.error) return v;
      patch.fee_paise = v.value;
    }
    if (has(fields, "booking_window_days")) {
      const v = intIn(fields.booking_window_days, 1, 90, "Booking window (days)", { nullable: true });
      if (v.error) return v;
      patch.booking_window_days = v.value;
    }
    if (has(fields, "booking_cutoff_minutes")) {
      const v = intIn(fields.booking_cutoff_minutes, 0, 10080, "Booking cut-off (minutes)", { nullable: true });
      if (v.error) return v;
      patch.booking_cutoff_minutes = v.value;
    }
    if (has(fields, "requires_intake")) {
      const v = bool(fields.requires_intake, "Pre-session form");
      if (v.error) return v;
      patch.requires_intake = v.value;
    }
    if (has(fields, "legal_entity_id")) {
      const v = await checkLegalEntity(fields.legal_entity_id);
      if (v.error) return v;
      patch.legal_entity_id = v.value;
    }
    if (has(fields, "sort_order")) {
      const v = intIn(fields.sort_order, 0, 1000, "Sort order");
      if (v.error) return v;
      patch.sort_order = v.value;
    }
    const merged = Object.assign({}, current || {}, patch);
    if (merged.is_free) {
      if (has(fields, "fee_rupees") && patch.fee_paise != null) {
        return { error: deny(400, "fee_kind", "A free service has no fee. Untick Free to enter a proposed fee.") };
      }
      patch.fee_paise = null;
      patch.fee_approved = false;
    }
    if (merged.service_kind === "medical") {
      const reason = medicalBlockedReason(expert);
      if (reason) return { error: deny(409, "medical_needs_practitioner", reason) };
      if (merged.category !== "ayurveda") {
        return { error: deny(400, "medical_category", "A medical service must be in the Ayurveda category.") };
      }
    }
    return { patch: patch };
  }

  async function uniqueServiceCode(expert, title) {
    const base = (expert.slug + "-" + (slugify(title) || "service")).slice(0, 74).replace(/-+$/g, "");
    for (let n = 1; n <= 20; n += 1) {
      const code = n === 1 ? base : base + "-" + n;
      if (!(await db().getServiceByCode(code))) return code;
    }
    return null;
  }

  async function addService(actor, body) {
    const fields = fieldsBody(body);
    if (!fields) return deny(400, "fields_required", "Send the service fields.");
    const loaded = await loadExpert(body.expert_id);
    if (loaded.error) return loaded.error;
    const expert = loaded.row;
    const parsed = await parseServiceFields(fields, true, expert, null);
    if (parsed.error) return parsed.error;
    const code = await uniqueServiceCode(expert, parsed.patch.title);
    if (!code) return deny(409, "service_code_taken", "Could not make a unique service code. Change the title and try again.");
    const row = Object.assign({ summary: null, fee_paise: null, legal_entity_id: null }, parsed.patch, {
      service_code: code,
      expert_id: expert.id,
      fee_approved: false,
      is_active: false
    });
    const result = await guarded(function () {
      return db().insertService(row);
    }, "service_insert_failed");
    if (result.error) return result.error;
    await auditAction(actor, "expert_service.create", "expert_service", result.value.id, {
      expert_id: expert.id,
      is_free: !!row.is_free,
      kind: row.service_kind
    });
    return ok({ service: serviceOut(result.value) }, 201);
  }

  function loadService(idValue, input) {
    return loadBy(
      function (id) {
        return db().getServiceById(id);
      },
      idValue,
      "a service",
      input
    );
  }

  async function updateService(actor, idValue, body) {
    const fields = fieldsBody(body);
    if (!fields) return deny(400, "fields_required", "Send the service fields.");
    const loaded = await loadService(idValue, body);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    const expert = await db().getExpertById(row.expert_id);
    if (!expert) return deny(404, "not_found", "That record was not found.");
    const parsed = await parseServiceFields(fields, false, expert, row);
    if (parsed.error) return parsed.error;
    const patch = parsed.patch;
    const merged = Object.assign({}, row, patch);
    let approvalWithdrawn = false;
    let deactivated = false;
    const feeChanged = has(patch, "fee_paise") && String(patch.fee_paise == null ? "" : patch.fee_paise) !== String(row.fee_paise == null ? "" : row.fee_paise);
    const becamePaid = row.is_free && merged.is_free === false;
    if (!merged.is_free && row.fee_approved && (feeChanged || becamePaid)) {
      patch.fee_approved = false;
      approvalWithdrawn = true;
    }
    if (!merged.is_free && row.is_active && (patch.fee_approved === false || becamePaid || !merged.legal_entity_id)) {
      patch.is_active = false;
      deactivated = true;
    }
    if (merged.service_kind === "medical" && row.service_kind !== "medical" && row.is_active) {
      patch.is_active = false;
      deactivated = true;
    }
    if (!Object.keys(patch).length) return deny(400, "nothing_to_change", "Nothing to change.");
    const saved = await update("updateService", row, patch, "service_update_failed");
    if (saved.error) return saved.error;
    await auditAction(actor, "expert_service.update", "expert_service", row.id, {
      expert_id: row.expert_id,
      fields: Object.keys(fields),
      fee_approval_withdrawn: approvalWithdrawn,
      deactivated: deactivated
    });
    return ok({ service: serviceOut(saved.saved), fee_approval_withdrawn: approvalWithdrawn, deactivated: deactivated });
  }

  async function setServiceActive(actor, idValue, body) {
    const loaded = await loadService(idValue, body);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    const active = bool(body && body.active, "Active");
    if (active.error) return active.error;
    if (active.value === !!row.is_active) return deny(400, "nothing_to_change", "The service already has that state.");
    if (active.value) {
      if (!row.is_free) {
        if (!(row.fee_paise > 0)) return deny(409, "fee_required", "Enter a proposed fee first.");
        if (!row.fee_approved) return deny(409, "fee_not_approved", "A paid service can be active only after the owner approves the fee.");
        if (!row.legal_entity_id) return deny(409, "legal_entity_required", "Pick a legal entity from the list before activating a paid service.");
      }
      if (row.service_kind === "medical") {
        const expert = await db().getExpertById(row.expert_id);
        const reason = expert ? medicalBlockedReason(expert) : "The expert was not found.";
        if (reason) return deny(409, "medical_needs_practitioner", reason);
      }
    }
    const saved = await update("updateService", row, { is_active: active.value }, "service_active_failed");
    if (saved.error) return saved.error;
    await auditAction(actor, active.value ? "expert_service.activate" : "expert_service.deactivate", "expert_service", row.id, {
      expert_id: row.expert_id
    });
    return ok({ service: serviceOut(saved.saved) });
  }

  async function approveFee(actor, idValue, body) {
    const loaded = await loadService(idValue, body);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    if (row.is_free) return deny(409, "free_service", "A free service has no fee to approve.");
    if (!(row.fee_paise > 0)) return deny(409, "fee_required", "There is no proposed fee to approve.");
    if (row.fee_approved) return deny(400, "nothing_to_change", "The fee is already approved.");
    const saved = await update("updateService", row, { fee_approved: true }, "fee_approve_failed");
    if (saved.error) return saved.error;
    await auditAction(actor, "expert_service.fee_approved", "expert_service", row.id, { expert_id: row.expert_id });
    return ok({ service: serviceOut(saved.saved) });
  }

  // ---------------------------------------------------------------- availability

  function parseRuleFields(fields, create, current, expert) {
    const unknown = unknownFields(fields, RULE_FIELDS);
    if (unknown.length) {
      return { error: deny(400, "field_not_allowed", "A rule takes only: " + RULE_FIELDS.join(", ") + ".", { fields: unknown.slice(0, 10) }) };
    }
    const patch = {};
    if (create || has(fields, "weekday")) {
      const v = intIn(fields.weekday, 1, 7, "Weekday (1 = Monday)");
      if (v.error) return v;
      patch.weekday = v.value;
    }
    if (create || has(fields, "start_local")) {
      const v = localTime(fields.start_local, "Start time");
      if (v.error) return v;
      patch.start_local = v.value;
    }
    if (create || has(fields, "end_local")) {
      const v = localTime(fields.end_local, "End time");
      if (v.error) return v;
      patch.end_local = v.value;
    }
    if (create || has(fields, "timezone")) {
      const raw = fields.timezone == null || fields.timezone === "" ? expert.timezone : fields.timezone;
      const v = zone(raw, "Time zone");
      if (v.error) return v;
      patch.timezone = v.value;
    }
    if (create || has(fields, "slot_kind")) {
      const v = oneOf(fields.slot_kind == null || fields.slot_kind === "" ? "any" : fields.slot_kind, SLOT_KINDS, "Slot kind");
      if (v.error) return v;
      patch.slot_kind = v.value;
    }
    if (has(fields, "valid_from")) {
      const v = isoDate(fields.valid_from, "Valid from");
      if (v.error) return v;
      patch.valid_from = v.value;
    }
    if (has(fields, "valid_until")) {
      const v = isoDate(fields.valid_until, "Valid until");
      if (v.error) return v;
      patch.valid_until = v.value;
    }
    if (has(fields, "is_active")) {
      const v = bool(fields.is_active, "Active");
      if (v.error) return v;
      patch.is_active = v.value;
    }
    const merged = Object.assign({}, current || {}, patch);
    if (String(merged.end_local) <= String(merged.start_local)) {
      return { error: deny(400, "invalid_times", "The end time must be after the start time.") };
    }
    if (merged.valid_from && merged.valid_until && merged.valid_until < merged.valid_from) {
      return { error: deny(400, "invalid_dates", "Valid until cannot be before valid from.") };
    }
    return { patch: patch };
  }

  async function addRule(actor, body) {
    const fields = fieldsBody(body);
    if (!fields) return deny(400, "fields_required", "Send the rule fields.");
    const loaded = await loadExpert(body.expert_id);
    if (loaded.error) return loaded.error;
    const parsed = parseRuleFields(fields, true, null, loaded.row);
    if (parsed.error) return parsed.error;
    const row = Object.assign({ valid_from: null, valid_until: null, is_active: true }, parsed.patch, { expert_id: loaded.row.id });
    const result = await guarded(function () {
      return db().insertRule(row);
    }, "rule_insert_failed");
    if (result.error) return result.error;
    await auditAction(actor, "expert_rule.create", "expert_availability_rule", result.value.id, { expert_id: loaded.row.id });
    return ok({ rule: ruleOut(result.value) }, 201);
  }

  function loadRule(idValue, input) {
    return loadBy(
      function (id) {
        return db().getRuleById(id);
      },
      idValue,
      "an availability rule",
      input
    );
  }

  async function updateRule(actor, idValue, body) {
    const fields = fieldsBody(body);
    if (!fields) return deny(400, "fields_required", "Send the rule fields.");
    const loaded = await loadRule(idValue, body);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    const expert = await db().getExpertById(row.expert_id);
    if (!expert) return deny(404, "not_found", "That record was not found.");
    const parsed = parseRuleFields(fields, false, row, expert);
    if (parsed.error) return parsed.error;
    if (!Object.keys(parsed.patch).length) return deny(400, "nothing_to_change", "Nothing to change.");
    const saved = await update("updateRule", row, parsed.patch, "rule_update_failed");
    if (saved.error) return saved.error;
    await auditAction(actor, "expert_rule.update", "expert_availability_rule", row.id, {
      expert_id: row.expert_id,
      fields: Object.keys(parsed.patch)
    });
    return ok({ rule: ruleOut(saved.saved) });
  }

  async function removeRule(actor, idValue, body) {
    const loaded = await loadRule(idValue, body);
    if (loaded.error) return loaded.error;
    const removed = await db().deleteRule(loaded.row.id);
    if (!removed) return deny(404, "not_found", "That record was not found.");
    await auditAction(actor, "expert_rule.remove", "expert_availability_rule", loaded.row.id, { expert_id: loaded.row.expert_id });
    return ok({ removed: true, id: loaded.row.id });
  }

  // ---------------------------------------------------------------- calendar blocks

  async function addBlock(actor, body) {
    const loaded = await loadExpert(body && body.expert_id);
    if (loaded.error) return loaded.error;
    const expert = loaded.row;
    const kind = oneOf(body.block_kind, BLOCK_KINDS, "Block kind");
    if (kind.error) return kind.error;
    const start = instant(body.starts_at, expert.timezone, "Start");
    if (start.error) return start.error;
    const end = instant(body.ends_at, expert.timezone, "End");
    if (end.error) return end.error;
    const startMs = Date.parse(start.value);
    const endMs = Date.parse(end.value);
    if (endMs <= startMs) return deny(400, "invalid_times", "The end must be after the start.");
    if (endMs - startMs > MAX_BLOCK_DAYS * 24 * 60 * 60 * 1000) {
      return deny(400, "block_too_long", "A block can be at most " + MAX_BLOCK_DAYS + " days. Add another block for longer leave.");
    }
    const result = await guarded(function () {
      return db().insertBlock({
        expert_id: expert.id,
        block_kind: kind.value,
        blocked: "[" + start.value + "," + end.value + ")",
        status: "requested",
        created_by: actorId(actor)
      });
    }, "block_insert_failed");
    if (result.error) return result.error;
    const overlapping = await db().countConfirmedOverlaps(expert.user_id, start.value, end.value);
    await auditAction(actor, "expert_block.create", "expert_calendar_block", result.value.id, {
      expert_id: expert.id,
      kind: kind.value,
      overlapping_confirmed: overlapping
    });
    const out = { block: blockOut(result.value), overlapping_confirmed: overlapping, cancelled_appointments: 0 };
    if (overlapping > 0) {
      out.warning =
        "This block overlaps " +
        overlapping +
        (overlapping === 1 ? " confirmed appointment" : " confirmed appointments") +
        ". Nothing was cancelled. Contact those members and reschedule or cancel each appointment separately.";
    }
    return ok(out, 201);
  }

  function loadBlock(idValue, input) {
    return loadBy(
      function (id) {
        return db().getBlockById(id);
      },
      idValue,
      "a calendar block",
      input
    );
  }

  async function approveBlock(actor, idValue, body) {
    const loaded = await loadBlock(idValue, body);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    if (row.status !== "requested") return deny(409, "not_requested", "Only a requested block can be approved.");
    const saved = await update("updateBlock", row, { status: "approved" }, "block_approve_failed");
    if (saved.error) return saved.error;
    await auditAction(actor, "expert_block.approve", "expert_calendar_block", row.id, { expert_id: row.expert_id });
    return ok({ block: blockOut(saved.saved) });
  }

  async function cancelBlock(actor, idValue, body) {
    const loaded = await loadBlock(idValue, body);
    if (loaded.error) return loaded.error;
    const row = loaded.row;
    if (row.status === "cancelled") return deny(400, "nothing_to_change", "The block is already cancelled.");
    const saved = await update("updateBlock", row, { status: "cancelled" }, "block_cancel_failed");
    if (saved.error) return saved.error;
    await auditAction(actor, "expert_block.cancel", "expert_calendar_block", row.id, { expert_id: row.expert_id });
    return ok({ block: blockOut(saved.saved) });
  }

  // ---------------------------------------------------------------- settings

  async function updateSettings(actor, body) {
    const fields = fieldsBody(body);
    if (!fields) return deny(400, "fields_required", "Send the settings fields.");
    const locked = Object.keys(fields).filter(function (k) {
      return SETTINGS_LOCKED.indexOf(k) !== -1;
    });
    if (locked.length) {
      return deny(403, "medical_locked", MEDICAL_NOTICE + " It cannot be changed on this screen.");
    }
    const unknown = unknownFields(fields, Object.keys(SETTINGS_RANGES));
    if (unknown.length) {
      return deny(400, "field_not_allowed", "Settings take only: " + Object.keys(SETTINGS_RANGES).join(", ") + ".", { fields: unknown.slice(0, 10) });
    }
    const patch = {};
    for (const key of Object.keys(fields)) {
      const range = SETTINGS_RANGES[key];
      const v = intIn(fields[key], range[0], range[1], key);
      if (v.error) return v.error;
      patch[key] = v.value;
    }
    if (!Object.keys(patch).length) return deny(400, "nothing_to_change", "Nothing to change.");
    const current = await db().getSettings();
    if (!current) return deny(404, "not_found", "The appointment settings row is missing. Apply the Part 8 migrations first.");
    const stale = staleCheck(current, body);
    if (stale) return stale;
    const merged = Object.assign({}, current, patch);
    if (!(merged.reminder_short_minutes < merged.reminder_long_minutes)) {
      return deny(400, "reminder_order", "The short reminder must be sooner than the long reminder.");
    }
    patch.updated_by = actorId(actor);
    const result = await guarded(function () {
      return db().updateSettings(patch, { expected_updated_at: current.updated_at || null });
    }, "settings_update_failed");
    if (result.error) return result.error;
    if (!result.value) return deny(409, "stale", STALE_MESSAGE);
    await auditAction(actor, "appointment_settings.update", "appointment_settings", null, {
      fields: Object.keys(patch).filter(function (k) {
        return k !== "updated_by";
      })
    });
    return getSettings();
  }

  return {
    listExperts,
    getExpert,
    legalEntities,
    getSettings,
    lookupMember,
    createExpert,
    updateExpert,
    linkMember,
    setExpertStatus,
    addCredential,
    updateCredential,
    verifyCredential,
    rejectCredential,
    addService,
    updateService,
    setServiceActive,
    approveFee,
    addRule,
    updateRule,
    removeRule,
    addBlock,
    approveBlock,
    cancelBlock,
    updateSettings
  };
}

module.exports = {
  createAdminExpertsService,
  MEDICAL_NOTICE,
  RETENTION_NOTICE,
  ROLE_NOTE,
  SETTINGS_RANGES,
  STATUS_MOVES,
  rupeesToPaise,
  paiseToRupees,
  parseRange,
  instant
};
