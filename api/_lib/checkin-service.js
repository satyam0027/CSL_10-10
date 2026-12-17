"use strict";

const crypto = require("crypto");
const { hmacHex } = require("./crypto-hash");
const { isTestAppEnv } = require("./env");
const {
  scoreAttempt,
  DEFAULT_BANDS,
  DEFAULT_CAPTION,
  DEFAULT_OPTION_SCORES
} = require("./checkin-scoring");
const { buildPublicResult } = require("./checkin-result");
const {
  filterPublishedOpenPractices,
  loadPracticeAccessMember
} = require("./practice-visibility");
const analytics = require("./checkin-analytics");
const {
  DEFAULT_RETAKE_DAYS,
  resolveRetakeIntervalDays,
  evaluateRetake,
  formatNextAvailableDate
} = require("./checkin-retake");

const ASSESSMENT_KEY = "life_reset";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// In-memory cache of the APPROVED, English-only public catalog per questionnaire
// version. Holds only what loadApprovedCatalog already returns to members
// (never Hindi drafts, scores or option scores). Short TTL so an un-approved
// version stops being served within minutes.
const CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
const sharedCatalogCache = new Map();

function clearCatalogCache(cache) {
  (cache || sharedCatalogCache).clear();
}

function isUniqueViolation(err) {
  return !!(
    err &&
    (err.code === "23505" || /duplicate key|unique constraint/i.test(String(err.message || "")))
  );
}

function pickApprovedLocale(i18nObj, locale) {
  if (!i18nObj || typeof i18nObj !== "object") return null;
  const row = i18nObj[locale];
  if (!row || !row.is_approved || row.text == null || String(row.text).trim() === "") {
    return null;
  }
  return String(row.text);
}

function approvedDomainLabel(domainLabels, domainKey, locale) {
  const block = domainLabels && domainLabels[domainKey];
  if (!block) return domainKey;
  const loc = block[locale];
  if (loc && loc.is_approved && loc.name) return String(loc.name);
  const en = block.en;
  if (en && en.is_approved && en.name) return String(en.name);
  return domainKey;
}

function publicQuestion(row, optionsByGroup, domainLabels, locale) {
  const prompt = pickApprovedLocale(row.prompt_i18n, locale);
  if (!prompt) return null;
  const helper = pickApprovedLocale(row.helper_i18n, locale);
  const opts = (optionsByGroup[row.option_group] || [])
    .map(function (o) {
      const label = pickApprovedLocale(o.label_i18n, locale);
      if (!label) return null;
      return {
        value: o.value,
        label: label
        // score intentionally omitted from client (Step 3: no scores while answering)
      };
    })
    .filter(Boolean);
  if (!opts.length) return null;
  return {
    number: row.question_number,
    domain_key: row.domain_key,
    domain_name: approvedDomainLabel(domainLabels, row.domain_key, locale),
    kind: row.question_kind,
    prompt: prompt,
    helper: helper || null,
    options: opts
  };
}

function createCheckinService(deps) {
  const db = deps.db;
  const env = deps.env || {};
  const pepper = env.otpPepper || env.sessionSecret || "dev-checkin-pepper";
  const catalogCache = deps.catalogCache || sharedCatalogCache;
  const nowMs = deps.nowMs || Date.now;

  function hashGuestToken(token) {
    return hmacHex(pepper, "checkin-guest:" + String(token));
  }

  async function getActiveVersion() {
    const { data, error } = await db
      .from("questionnaire_versions")
      .select("*")
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("status", "approved")
      .order("approved_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function getRetentionDays() {
    const { data } = await db
      .from("report_pricing")
      .select("guest_retention_days")
      .eq("assessment_key", ASSESSMENT_KEY)
      .maybeSingle();
    const days = data && Number(data.guest_retention_days);
    return Number.isFinite(days) && days >= 1 ? days : 7;
  }

  async function getRetakeIntervalDays() {
    const { data, error } = await db
      .from("report_pricing")
      .select("retake_interval_days")
      .eq("assessment_key", ASSESSMENT_KEY)
      .maybeSingle();
    if (error) {
      // Column missing until migration applied — use test-friendly 0 only in APP_ENV=test.
      return resolveRetakeIntervalDays(isTestAppEnv(env) ? 0 : DEFAULT_RETAKE_DAYS, isTestAppEnv(env));
    }
    const raw =
      data && data.retake_interval_days != null
        ? data.retake_interval_days
        : DEFAULT_RETAKE_DAYS;
    return resolveRetakeIntervalDays(raw, isTestAppEnv(env));
  }

  function publicCatalog(catalog) {
    return {
      version_id: catalog.version_id,
      version_code: catalog.version_code,
      locale: catalog.locale,
      shared_prompt: catalog.shared_prompt,
      medical_note: catalog.medical_note,
      questions: catalog.questions
    };
  }

  function retakePayload(completedAt, intervalDays, nowMs) {
    const evalResult = evaluateRetake(completedAt, intervalDays, nowMs);
    return {
      retake_interval_days: evalResult.retake_interval_days,
      can_start_new: evalResult.allowed,
      next_available_at: evalResult.next_available_at,
      next_available_label: formatNextAvailableDate(evalResult.next_available_at)
    };
  }

  async function loadApprovedCatalog(versionId, locale) {
    const cached = catalogCache.get(String(versionId));
    if (cached && nowMs() - cached.at < CATALOG_CACHE_TTL_MS) {
      return cached.catalog;
    }
    const catalog = await loadApprovedCatalogFromDb(versionId, locale);
    if (catalog) {
      catalogCache.set(String(versionId), { at: nowMs(), catalog: catalog });
    } else {
      catalogCache.delete(String(versionId));
    }
    return catalog;
  }

  async function loadApprovedCatalogFromDb(versionId, _locale) {
    // Step 3: English only. Never return Hindi drafts (is_approved=false) or other locales.
    const localeToUse = "en";

    const { data: version, error: vErr } = await db
      .from("questionnaire_versions")
      .select(
        "id, version_code, status, shared_prompt_i18n, domain_labels_i18n"
      )
      .eq("id", versionId)
      .eq("status", "approved")
      .maybeSingle();
    if (vErr) throw vErr;
    if (!version) return null;

    if (!pickApprovedLocale(version.shared_prompt_i18n, localeToUse)) {
      return null;
    }

    const { data: questions, error: qErr } = await db
      .from("questions")
      .select("*")
      .eq("questionnaire_version_id", versionId)
      .order("sort_order", { ascending: true });
    if (qErr) throw qErr;

    const { data: options, error: oErr } = await db
      .from("answer_options")
      .select("*")
      .eq("questionnaire_version_id", versionId)
      .order("sort_order", { ascending: true });
    if (oErr) throw oErr;

    const optionsByGroup = {};
    (options || []).forEach(function (o) {
      if (!optionsByGroup[o.option_group]) optionsByGroup[o.option_group] = [];
      optionsByGroup[o.option_group].push(o);
    });

    const domainLabels = version.domain_labels_i18n || {};
    const publicQuestions = (questions || [])
      .map(function (q) {
        return publicQuestion(q, optionsByGroup, domainLabels, localeToUse);
      })
      .filter(Boolean);

    // Require full approved English bank (33) before serving.
    if (localeToUse === "en" && publicQuestions.length < 33) {
      return null;
    }

    return {
      version_id: version.id,
      version_code: version.version_code,
      locale: localeToUse,
      shared_prompt: pickApprovedLocale(version.shared_prompt_i18n, localeToUse),
      medical_note:
        "This is a self-reflection tool. It is not a medical or diagnostic assessment.",
      questions: publicQuestions,
      // options map for validation only (server-side)
      _optionsByGroup: optionsByGroup
    };
  }

  async function findInProgressByGuestHash(hash) {
    const { data, error } = await db
      .from("assessment_attempts")
      .select("*")
      .eq("guest_token_hash", hash)
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("status", "in_progress")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function findCompletedByGuestHash(hash) {
    const { data, error } = await db
      .from("assessment_attempts")
      .select("*")
      .eq("guest_token_hash", hash)
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("status", "completed")
      .order("completed_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function findInProgressByUser(userId) {
    const { data, error } = await db
      .from("assessment_attempts")
      .select("*")
      .eq("user_id", userId)
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("status", "in_progress")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function findCompletedByUser(userId) {
    const { data, error } = await db
      .from("assessment_attempts")
      .select("*")
      .eq("user_id", userId)
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("status", "completed")
      .order("completed_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  /**
   * A signed-in member who holds the guest cookie for a guest attempt gets that
   * attempt attached to their account automatically (same cookie proves
   * ownership). Never throws: attach problems must not block the check-in.
   * An open (in-progress) guest attempt is only attached when the member has no
   * open attempt of their own.
   */
  async function attachAttemptToMember(attempt, userId, guestToken) {
    if (!attempt || !userId || attempt.user_id) return attempt;
    if (!guestToken || !attempt.guest_token_hash) return attempt;
    if (attempt.guest_token_hash !== hashGuestToken(guestToken)) return attempt;
    try {
      if (attempt.status === "in_progress") {
        const own = await findInProgressByUser(userId);
        if (own && own.id !== attempt.id) return attempt;
      }
      const now = new Date().toISOString();
      const { data, error } = await db
        .from("assessment_attempts")
        .update({
          user_id: userId,
          attached_at: now,
          expires_at: null,
          updated_at: now
        })
        .eq("id", attempt.id)
        .is("user_id", null)
        .select("*")
        .maybeSingle();
      if (error || !data) return attempt;
      await db
        .from("assessment_responses")
        .update({ user_id: userId })
        .eq("attempt_id", attempt.id)
        .is("user_id", null);
      await db
        .from("assessment_scores")
        .update({ user_id: userId })
        .eq("attempt_id", attempt.id)
        .is("user_id", null);
      return data;
    } catch (_err) {
      return attempt;
    }
  }

  async function findLatestCompleted(userId, guestToken) {
    if (userId) {
      const own = await findCompletedByUser(userId);
      if (!guestToken) return own;
      const guest = await findCompletedByGuestHash(hashGuestToken(guestToken));
      if (!guest || guest.user_id) return own;
      if (own && String(own.completed_at || "") >= String(guest.completed_at || "")) {
        return own;
      }
      return attachAttemptToMember(guest, userId, guestToken);
    }
    if (guestToken) return findCompletedByGuestHash(hashGuestToken(guestToken));
    return null;
  }

  async function findInProgress(userId, guestToken) {
    if (userId) {
      const own = await findInProgressByUser(userId);
      if (own) return own;
      if (guestToken) {
        const guest = await findInProgressByGuestHash(hashGuestToken(guestToken));
        if (guest && !guest.user_id) {
          return attachAttemptToMember(guest, userId, guestToken);
        }
      }
      return null;
    }
    if (guestToken) return findInProgressByGuestHash(hashGuestToken(guestToken));
    return null;
  }

  /** Prefer in-progress; otherwise latest completed for this actor/cookie. */
  async function findSessionAttempt(userId, guestToken) {
    if (userId) {
      const open = await findInProgress(userId, guestToken);
      if (open) return open;
      return findLatestCompleted(userId, guestToken);
    }
    if (guestToken) {
      const hash = hashGuestToken(guestToken);
      const open = await findInProgressByGuestHash(hash);
      if (open) return open;
      return findCompletedByGuestHash(hash);
    }
    return null;
  }

  async function listResponses(attemptId) {
    const { data, error } = await db
      .from("assessment_responses")
      .select("question_number, option_value, is_skipped, answered_at")
      .eq("attempt_id", attemptId)
      .order("question_number", { ascending: true });
    if (error) throw error;
    return data || [];
  }

  // Anonymous analytics: event name, question number, anonymous id, timestamp.
  // Never an answer, a score or free text. Best effort; never throws.
  function track(eventName, attemptId, questionNumber) {
    return analytics.recordEvent(db, env, {
      eventName: eventName,
      attemptId: attemptId,
      questionNumber: questionNumber
    });
  }

  async function recordEvent(attemptId, userId, eventType, payload) {
    await db.from("assessment_events").insert({
      attempt_id: attemptId,
      user_id: userId || null,
      event_type: eventType,
      payload: payload || {}
    });
  }

  function stripAttempt(attempt, responses) {
    return {
      id: attempt.id,
      status: attempt.status,
      current_question_number: attempt.current_question_number,
      locale: attempt.locale,
      started_at: attempt.started_at,
      completed_at: attempt.completed_at || null,
      responses: (responses || []).map(function (r) {
        return {
          question_number: r.question_number,
          option_value: r.is_skipped ? null : r.option_value,
          is_skipped: !!r.is_skipped
        };
      })
      // admin_optional_noida intentionally omitted
    };
  }

  async function createFreshAttempt(options) {
    const locale = options.locale === "hi" ? "hi" : "en";
    const userId = options.userId || null;
    const eventType = options.eventType || "start";
    const replaceGuestCookie = !!options.replaceGuestCookie;

    const version = await getActiveVersion();
    if (!version) {
      return { ok: false, error: "questionnaire_unavailable", status: 503 };
    }

    const catalog = await loadApprovedCatalog(version.id, locale);
    if (!catalog) {
      return { ok: false, error: "questionnaire_unavailable", status: 503 };
    }

    const retentionDays = await getRetentionDays();
    let guestToken = null;
    let guestHash = null;
    if (!userId) {
      // New guest attempt always gets a new cookie token (old hash stays on old rows).
      guestToken = crypto.randomBytes(32).toString("base64url");
      guestHash = hashGuestToken(guestToken);
    }

    const expiresAt = userId
      ? null
      : new Date(Date.now() + retentionDays * 24 * 60 * 60 * 1000).toISOString();

    const { data: attempt, error } = await db
      .from("assessment_attempts")
      .insert({
        assessment_key: ASSESSMENT_KEY,
        questionnaire_version_id: version.id,
        user_id: userId,
        guest_token_hash: guestHash,
        status: "in_progress",
        current_question_number: 1,
        locale: catalog.locale,
        expires_at: expiresAt
      })
      .select("*")
      .single();
    if (error) throw error;

    await recordEvent(attempt.id, userId, eventType, {
      locale: catalog.locale,
      replace_guest_cookie: replaceGuestCookie
    });
    await track("checkin_started", attempt.id, null);

    return {
      ok: true,
      created: true,
      guestToken: guestToken,
      retentionDays: retentionDays,
      attempt: stripAttempt(attempt, []),
      catalog: publicCatalog(catalog)
    };
  }

  /**
   * Resume in-progress, or create the first attempt.
   * If the latest attempt is already completed, do not reopen questions —
   * client should show the completed screen and call start_new.
   */
  async function startAttempt(options) {
    const locale = options.locale === "hi" ? "hi" : "en";
    const userId = options.userId || null;
    const existingGuestToken = options.guestToken || null;

    const version = await getActiveVersion();
    if (!version) {
      return { ok: false, error: "questionnaire_unavailable", status: 503 };
    }

    const catalog = await loadApprovedCatalog(version.id, locale);
    if (!catalog) {
      return { ok: false, error: "questionnaire_unavailable", status: 503 };
    }

    const open = await findInProgress(userId, existingGuestToken);
    if (open) {
      if (open.expires_at && !open.user_id && new Date(open.expires_at) < new Date()) {
        await db
          .from("assessment_attempts")
          .update({ status: "expired", updated_at: new Date().toISOString() })
          .eq("id", open.id);
      } else {
        const responses = await listResponses(open.id);
        await recordEvent(open.id, userId, "resume", {});
        return {
          ok: true,
          created: false,
          guestToken: userId ? null : existingGuestToken,
          attempt: stripAttempt(open, responses),
          catalog: publicCatalog(catalog),
          session_kind: "in_progress"
        };
      }
    }

    const completed = await findLatestCompleted(userId, existingGuestToken);
    if (completed) {
      const intervalDays = await getRetakeIntervalDays();
      const retake = retakePayload(completed.completed_at, intervalDays);
      return {
        ok: false,
        error: "already_completed",
        status: 409,
        attempt: stripAttempt(completed, []),
        session_kind: "completed",
        retake: retake
      };
    }

    const created = await createFreshAttempt({
      userId: userId,
      locale: locale,
      eventType: "start",
      replaceGuestCookie: !userId
    });
    if (!created.ok) return created;
    return Object.assign({}, created, { session_kind: "in_progress" });
  }

  /**
   * After a completed check-in: create a new attempt if the retake interval allows.
   * Old completed attempt and scores are kept. Guest cookie is replaced.
   */
  async function startNewAttempt(options) {
    const userId = options.userId || null;
    const guestToken = options.guestToken || null;

    const open = await findInProgress(userId, guestToken);
    if (open) {
      return {
        ok: false,
        error: "in_progress_exists",
        status: 409,
        message: "Finish or start over the current check-in first."
      };
    }

    const completed = await findLatestCompleted(userId, guestToken);
    if (!completed) {
      // No history — behave like a first start
      return startAttempt(options);
    }

    const intervalDays = await getRetakeIntervalDays();
    const retake = retakePayload(completed.completed_at, intervalDays);
    if (!retake.can_start_new) {
      return {
        ok: false,
        error: "retake_too_early",
        status: 429,
        attempt: stripAttempt(completed, []),
        session_kind: "completed",
        retake: retake
      };
    }

    const created = await createFreshAttempt({
      userId: userId,
      locale: options.locale || "en",
      eventType: "start_new",
      replaceGuestCookie: !userId
    });
    if (!created.ok) return created;
    return Object.assign({}, created, {
      session_kind: "in_progress",
      previous_attempt_id: completed.id
    });
  }

  /**
   * Abandon unfinished attempt and create a new one (confirmation already done client-side).
   * Guest cookie is replaced; abandoned row keeps its old guest_token_hash.
   */
  async function startOverAttempt(options) {
    const userId = options.userId || null;
    const guestToken = options.guestToken || null;

    const open = await findInProgress(userId, guestToken);
    if (!open) {
      return { ok: false, error: "no_active_attempt", status: 404 };
    }

    const now = new Date().toISOString();
    await db
      .from("assessment_attempts")
      .update({ status: "abandoned", updated_at: now })
      .eq("id", open.id)
      .eq("status", "in_progress");
    await recordEvent(open.id, userId, "abandon", { reason: "start_over" });

    const created = await createFreshAttempt({
      userId: userId,
      locale: options.locale || open.locale || "en",
      eventType: "start_over",
      replaceGuestCookie: !userId
    });
    if (!created.ok) return created;
    return Object.assign({}, created, {
      session_kind: "in_progress",
      abandoned_attempt_id: open.id
    });
  }

  async function resolveAttempt(options) {
    // Mutations (answer/goto/complete) only on in-progress
    return findInProgress(options.userId || null, options.guestToken || null);
  }

  async function getSession(options) {
    const userId = options.userId || null;
    const guestToken = options.guestToken || null;
    const attempt = await findSessionAttempt(userId, guestToken);
    if (!attempt) {
      return { ok: false, error: "no_attempt", status: 404 };
    }
    if (attempt.status === "expired") {
      return { ok: false, error: "attempt_expired", status: 410 };
    }
    if (attempt.expires_at && !attempt.user_id && new Date(attempt.expires_at) < new Date()) {
      await db
        .from("assessment_attempts")
        .update({ status: "expired", updated_at: new Date().toISOString() })
        .eq("id", attempt.id);
      return { ok: false, error: "attempt_expired", status: 410 };
    }

    if (attempt.status === "completed") {
      const intervalDays = await getRetakeIntervalDays();
      const retake = retakePayload(attempt.completed_at, intervalDays);
      return {
        ok: true,
        session_kind: "completed",
        attempt: stripAttempt(attempt, []),
        catalog: null,
        retake: retake
      };
    }

    const catalog = await loadApprovedCatalog(
      attempt.questionnaire_version_id,
      attempt.locale || "en"
    );
    if (!catalog) {
      return { ok: false, error: "questionnaire_unavailable", status: 503 };
    }

    const responses = await listResponses(attempt.id);
    return {
      ok: true,
      session_kind: "in_progress",
      attempt: stripAttempt(attempt, responses),
      catalog: publicCatalog(catalog)
    };
  }

  async function saveAnswer(options) {
    const attempt = await resolveAttempt(options);
    if (!attempt || attempt.status !== "in_progress") {
      return { ok: false, error: "no_active_attempt", status: 404 };
    }
    if (attempt.expires_at && !attempt.user_id && new Date(attempt.expires_at) < new Date()) {
      await db
        .from("assessment_attempts")
        .update({ status: "expired", updated_at: new Date().toISOString() })
        .eq("id", attempt.id);
      return { ok: false, error: "attempt_expired", status: 410 };
    }

    const questionNumber = Number(options.questionNumber);
    if (!Number.isInteger(questionNumber) || questionNumber < 1 || questionNumber > 33) {
      return { ok: false, error: "invalid_question", status: 400 };
    }

    const isSkipped = !!options.skipped;
    const optionValue = options.optionValue == null ? null : String(options.optionValue);

    const catalog = await loadApprovedCatalog(
      attempt.questionnaire_version_id,
      attempt.locale || "en"
    );
    if (!catalog) {
      return { ok: false, error: "questionnaire_unavailable", status: 503 };
    }

    const question = (catalog.questions || []).find(function (q) {
      return q.number === questionNumber;
    });
    if (!question) {
      return { ok: false, error: "invalid_question", status: 400 };
    }

    if (!isSkipped) {
      if (!optionValue) {
        return { ok: false, error: "missing_answer", status: 400 };
      }
      const allowed = question.options.some(function (o) {
        return o.value === optionValue;
      });
      if (!allowed) {
        return { ok: false, error: "invalid_option", status: 400 };
      }
    }

    const stamp = new Date().toISOString();
    const row = {
      attempt_id: attempt.id,
      user_id: attempt.user_id || null,
      question_number: questionNumber,
      option_value: isSkipped ? null : optionValue,
      is_skipped: isSkipped,
      answered_at: stamp,
      updated_at: stamp
    };

    const nextQ = Math.min(33, Math.max(1, options.currentQuestionNumber != null
      ? Number(options.currentQuestionNumber)
      : questionNumber));

    // One round trip: the three writes are independent, so run them together.
    // (Was 4 sequential writes/reads plus 3 catalog reads per answer.)
    const results = await Promise.all([
      db.from("assessment_responses").upsert(row, {
        onConflict: "attempt_id,question_number"
      }),
      db
        .from("assessment_attempts")
        .update({ current_question_number: nextQ, updated_at: stamp })
        .eq("id", attempt.id),
      // Per-answer events go to the anonymous analytics table only (no user or
      // attempt id), not to assessment_events.
      track(isSkipped ? "question_skipped" : "question_answered", attempt.id, questionNumber)
    ]);
    if (results[0] && results[0].error) throw results[0].error;
    if (results[1] && results[1].error) throw results[1].error;
    // The event log is best-effort; a failed audit row must not lose an answer.

    // responses[] is intentionally not re-read: the client keeps its own copy.
    return {
      ok: true,
      attempt: stripAttempt(
        Object.assign({}, attempt, {
          current_question_number: nextQ,
          updated_at: stamp
        }),
        []
      )
    };
  }

  async function setCurrentQuestion(options) {
    const attempt = await resolveAttempt(options);
    if (!attempt || attempt.status !== "in_progress") {
      return { ok: false, error: "no_active_attempt", status: 404 };
    }
    const n = Number(options.questionNumber);
    if (!Number.isInteger(n) || n < 1 || n > 33) {
      return { ok: false, error: "invalid_question", status: 400 };
    }
    const stamp = new Date().toISOString();
    const { error } = await db
      .from("assessment_attempts")
      .update({ current_question_number: n, updated_at: stamp })
      .eq("id", attempt.id);
    if (error) throw error;
    return {
      ok: true,
      attempt: stripAttempt(
        Object.assign({}, attempt, { current_question_number: n, updated_at: stamp }),
        []
      )
    };
  }

  async function getActiveScoringVersion() {
    const { data, error } = await db
      .from("scoring_versions")
      .select("*")
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("status", "approved")
      .order("approved_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  /**
   * Score once per attempt (server only). Stores domain_scores with scoring_version_id.
   * Does not build a result page payload beyond stored scores + caption.
   */
  async function completeAndScore(options) {
    let attempt = null;
    if (options.attemptId && UUID_RE.test(String(options.attemptId))) {
      const { data, error } = await db
        .from("assessment_attempts")
        .select("*")
        .eq("id", options.attemptId)
        .eq("assessment_key", ASSESSMENT_KEY)
        .maybeSingle();
      if (error) throw error;
      attempt = data;
      if (
        attempt &&
        !canAccessAttempt(attempt, options.userId || null, options.guestToken || null)
      ) {
        return { ok: false, error: "forbidden", status: 403 };
      }
    } else {
      attempt = await resolveAttempt(options);
    }
    if (!attempt) {
      return { ok: false, error: "no_attempt", status: 404 };
    }
    if (attempt.expires_at && !attempt.user_id && new Date(attempt.expires_at) < new Date()) {
      await db
        .from("assessment_attempts")
        .update({ status: "expired", updated_at: new Date().toISOString() })
        .eq("id", attempt.id);
      return { ok: false, error: "attempt_expired", status: 410 };
    }

    // Signed-in member holding the guest cookie: attach the attempt to the account.
    if (options.userId && !attempt.user_id) {
      attempt = await attachAttemptToMember(
        attempt,
        options.userId,
        options.guestToken || null
      );
    }

    // Idempotent: if already scored, return stored row without recomputing.
    const { data: existingScores } = await db
      .from("assessment_scores")
      .select("*")
      .eq("attempt_id", attempt.id)
      .maybeSingle();
    if (existingScores) {
      // Heal an attempt that has a score but never reached "completed".
      if (attempt.status === "in_progress") {
        await finalizeCompleted(attempt.id, existingScores.computed_at);
      }
      return {
        ok: true,
        already_scored: true,
        attempt_id: attempt.id,
        scoring_version_id: existingScores.scoring_version_id,
        domain_scores: existingScores.domain_scores,
        caption:
          (existingScores.metadata && existingScores.metadata.caption) || DEFAULT_CAPTION
      };
    }

    const scoringVersion = await getActiveScoringVersion();
    if (!scoringVersion) {
      return { ok: false, error: "scoring_unavailable", status: 503 };
    }

    const { data: questions, error: qErr } = await db
      .from("questions")
      .select("question_number, domain_key, question_kind, is_scored, reverse_score, option_group")
      .eq("questionnaire_version_id", attempt.questionnaire_version_id)
      .order("sort_order", { ascending: true });
    if (qErr) throw qErr;

    const { data: optionsRows, error: oErr } = await db
      .from("answer_options")
      .select("option_group, value, score, excludes_from_scoring")
      .eq("questionnaire_version_id", attempt.questionnaire_version_id);
    if (oErr) throw oErr;

    const optionScoreMap = Object.assign({}, DEFAULT_OPTION_SCORES);
    (optionsRows || []).forEach(function (o) {
      if (o.option_group !== "frequency_14d") return;
      if (o.excludes_from_scoring || o.score == null) {
        optionScoreMap[o.value] = null;
      } else {
        optionScoreMap[o.value] = Number(o.score);
      }
    });

    const responses = await listResponses(attempt.id);
    const bands =
      (scoringVersion.band_definitions && scoringVersion.band_definitions.bands) ||
      DEFAULT_BANDS;
    const caption =
      (scoringVersion.band_definitions && scoringVersion.band_definitions.caption) ||
      (scoringVersion.rules && scoringVersion.rules.caption) ||
      DEFAULT_CAPTION;

    const scored = scoreAttempt({
      questions: questions || [],
      responses: responses,
      optionScoreMap: optionScoreMap,
      bands: bands,
      caption: caption
    });

    const now = new Date().toISOString();
    let { data: scoreRow, error: sErr } = await db
      .from("assessment_scores")
      .insert({
        attempt_id: attempt.id,
        user_id: attempt.user_id || null,
        scoring_version_id: scoringVersion.id,
        domain_scores: scored.domain_scores,
        computed_at: now,
        metadata: {
          caption: scored.caption,
          store_decimals: 2,
          display_decimals: 1,
          overall_score: null
        }
      })
      .select("*")
      .single();
    let wasRace = false;
    if (sErr) {
      if (!isUniqueViolation(sErr)) throw sErr;
      // A parallel request scored this attempt first: use its row.
      const { data: winner, error: wErr } = await db
        .from("assessment_scores")
        .select("*")
        .eq("attempt_id", attempt.id)
        .maybeSingle();
      if (wErr || !winner) throw sErr;
      scoreRow = winner;
      wasRace = true;
    }

    // The score exists: now mark completed. Never ignore a failure here, or the
    // attempt would stay "in_progress" with a score behind it.
    await finalizeCompleted(attempt.id, now);

    if (!wasRace) {
      await recordEvent(attempt.id, attempt.user_id, "score", {
        scoring_version_id: scoringVersion.id
      });
      await track("checkin_completed", attempt.id, null);
    }

    return {
      ok: true,
      already_scored: wasRace,
      attempt_id: attempt.id,
      scoring_version_id: scoreRow.scoring_version_id,
      domain_scores: scoreRow.domain_scores,
      caption:
        (scoreRow.metadata && scoreRow.metadata.caption) || scored.caption
    };
  }

  async function finalizeCompleted(attemptId, at) {
    const now = at || new Date().toISOString();
    const { error } = await db
      .from("assessment_attempts")
      .update({ status: "completed", completed_at: now, updated_at: new Date().toISOString() })
      .eq("id", attemptId)
      .eq("status", "in_progress");
    if (error) throw error;
  }

  function canAccessAttempt(attempt, userId, guestToken) {
    if (!attempt) return false;
    if (userId && attempt.user_id && attempt.user_id === userId) return true;
    if (guestToken && attempt.guest_token_hash) {
      return attempt.guest_token_hash === hashGuestToken(guestToken);
    }
    // Member may access a guest attempt they just attached in the same request path.
    return false;
  }

  async function scoreExists(attemptId) {
    try {
      const { data } = await db
        .from("assessment_scores")
        .select("id")
        .eq("attempt_id", attemptId)
        .maybeSingle();
      return !!data;
    } catch (_err) {
      return false;
    }
  }

  async function getResult(options) {
    const attemptId = String(options.attemptId || "");
    if (!UUID_RE.test(attemptId)) {
      return {
        ok: false,
        error: "not_found",
        reason: "invalid_attempt_id",
        attemptFound: false,
        hasScore: false,
        status: 404
      };
    }

    let { data: attempt, error } = await db
      .from("assessment_attempts")
      .select(
        "id, assessment_key, questionnaire_version_id, user_id, guest_token_hash, status, completed_at, locale"
      )
      .eq("id", attemptId)
      .eq("assessment_key", ASSESSMENT_KEY)
      .maybeSingle();
    if (error) throw error;
    if (!attempt) {
      return {
        ok: false,
        error: "not_found",
        reason: "attempt_not_found",
        attemptFound: false,
        hasScore: false,
        status: 404
      };
    }
    if (!canAccessAttempt(attempt, options.userId || null, options.guestToken || null)) {
      return {
        ok: false,
        error: "forbidden",
        reason: options.guestToken || options.userId ? "identity_mismatch" : "no_identity",
        attemptFound: true,
        hasScore: await scoreExists(attempt.id),
        status: 403
      };
    }
    if (options.userId && !attempt.user_id) {
      attempt = await attachAttemptToMember(
        attempt,
        options.userId,
        options.guestToken || null
      );
    }

    let scoreRow = null;
    const { data: existingScore } = await db
      .from("assessment_scores")
      .select("id, scoring_version_id, domain_scores, metadata, computed_at")
      .eq("attempt_id", attempt.id)
      .maybeSingle();
    scoreRow = existingScore || null;

    if (!scoreRow) {
      if (attempt.status !== "completed" && attempt.status !== "in_progress") {
        return {
          ok: false,
          error: "not_ready",
          reason: "not_ready",
          attemptFound: true,
          hasScore: false,
          status: 409
        };
      }
      const scored = await completeAndScore({
        attemptId: attempt.id,
        userId: options.userId || null,
        guestToken: options.guestToken || null
      });
      if (!scored.ok) {
        return {
          ok: false,
          error: scored.error || "scoring_unavailable",
          reason: scored.error || "scoring_unavailable",
          attemptFound: true,
          hasScore: false,
          status: scored.status || 503
        };
      }
      scoreRow = {
        scoring_version_id: scored.scoring_version_id,
        domain_scores: scored.domain_scores,
        metadata: { caption: scored.caption }
      };
    }

    const { data: version } = await db
      .from("questionnaire_versions")
      .select("domain_labels_i18n")
      .eq("id", attempt.questionnaire_version_id)
      .maybeSingle();

    const { data: templates } = await db
      .from("interpretation_templates")
      .select("template_key, domain_key, band_key, status, body_i18n")
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("status", "approved");

    const { data: obsRules } = await db
      .from("observation_rules")
      .select("rule_key, status, match_json, body_i18n, sort_order")
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("status", "approved")
      .order("sort_order", { ascending: true });

    const responses = await listResponses(attempt.id);

    const { data: practices } = await db
      .from("practices")
      .select(
        "id, slug, title, summary, duration_seconds, publication_status, access_level, metadata"
      )
      .eq("publication_status", "published");
    const member = await loadPracticeAccessMember(db, options.userId || attempt.user_id || null);
    const openPractices = filterPublishedOpenPractices(practices || [], member);

    const { data: lessons } = await db
      .from("learning_items")
      .select("id, slug, title, summary, is_published, metadata, item_kind")
      .eq("is_published", true);

    const { data: pricing } = await db
      .from("report_pricing")
      .select("product_sku, amount_paise, currency, is_active")
      .eq("assessment_key", ASSESSMENT_KEY)
      .maybeSingle();

    let product = null;
    if (pricing && pricing.product_sku) {
      const { data: prod } = await db
        .from("products")
        .select("sku, is_published, title")
        .eq("sku", pricing.product_sku)
        .maybeSingle();
      product = prod || null;
    }

    const result = buildPublicResult({
      attempt: attempt,
      scoreRow: scoreRow,
      domainLabels: (version && version.domain_labels_i18n) || {},
      interpretationTemplates: templates || [],
      observationRules: obsRules || [],
      responses: responses,
      practices: openPractices,
      lessons: lessons || [],
      reportPricing: pricing,
      product: product,
      signedIn: !!options.userId,
      member: member,
      allowTestCheckout: isTestAppEnv(env)
    });

    return { ok: true, result: result };
  }

  /**
   * Attach unattached guest attempts (matching cookie hash) to the signed-in member.
   */
  async function attachGuestAttemptsToUser(userId, guestToken) {
    if (!userId || !guestToken) {
      return { ok: true, attached: 0 };
    }
    const hash = hashGuestToken(guestToken);
    const now = new Date().toISOString();
    const { data, error } = await db
      .from("assessment_attempts")
      .update({
        user_id: userId,
        attached_at: now,
        updated_at: now,
        expires_at: null
      })
      .eq("guest_token_hash", hash)
      .is("user_id", null)
      .eq("assessment_key", ASSESSMENT_KEY)
      .select("id");
    if (error) throw error;

    const ids = (data || []).map(function (r) {
      return r.id;
    });
    if (ids.length) {
      await db
        .from("assessment_responses")
        .update({ user_id: userId })
        .in("attempt_id", ids)
        .is("user_id", null);
      await db
        .from("assessment_scores")
        .update({ user_id: userId })
        .in("attempt_id", ids)
        .is("user_id", null);
      for (let i = 0; i < ids.length; i += 1) {
        await recordEvent(ids[i], userId, "attach", {});
      }
    }
    return { ok: true, attached: ids.length, attempt_ids: ids };
  }

  return {
    ASSESSMENT_KEY,
    hashGuestToken,
    startAttempt,
    startNewAttempt,
    startOverAttempt,
    getSession,
    getRetakeIntervalDays,
    saveAnswer,
    setCurrentQuestion,
    completeAndScore,
    getResult,
    attachGuestAttemptsToUser,
    getActiveVersion,
    getActiveScoringVersion,
    loadApprovedCatalog
  };
}

module.exports = { createCheckinService, pickApprovedLocale, clearCatalogCache };
