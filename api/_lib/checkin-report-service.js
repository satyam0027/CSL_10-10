"use strict";

/**
 * Detailed Life Reset PDF: generate once, private storage, signed download.
 * Entitlement: paid product entitlement OR APP_ENV=test.
 * No AI. No checkout here (Step 7).
 */

const { isTestAppEnv } = require("./env");
const {
  filterPublishedOpenPractices,
  loadPracticeAccessMember
} = require("./practice-visibility");
const {
  resourceRefsFromItems,
  refreshSuggestedResources,
  resourcesNeedRefresh
} = require("./checkin-result");
const { isEntitlementActive } = require("./entitlements");
const { buildReportDocument } = require("./checkin-report-document");
const { renderPdf } = require("./checkin-report-pdf");
const {
  storageKeyForReport,
  uploadReportPdf,
  createSignedReportUrl,
  SIGNED_URL_SECONDS
} = require("./checkin-report-storage");

const ASSESSMENT_KEY = "life_reset";
const REPORT_KIND = "detailed";
const PRODUCT_SKU = "life-reset-detailed-report";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function createCheckinReportService(deps) {
  const db = deps.db;
  const env = deps.env || {};
  const checkin = deps.checkin;

  function canAccessAttempt(attempt, userId, guestToken) {
    if (!attempt) return false;
    if (userId && attempt.user_id && String(attempt.user_id) === String(userId)) {
      return true;
    }
    if (guestToken && checkin && typeof checkin.hashGuestToken === "function") {
      const hash = checkin.hashGuestToken(guestToken);
      return !!(attempt.guest_token_hash && attempt.guest_token_hash === hash);
    }
    return false;
  }

  async function loadAttempt(attemptId) {
    if (!attemptId || !UUID_RE.test(String(attemptId))) return null;
    const { data, error } = await db
      .from("assessment_attempts")
      .select(
        "id, assessment_key, user_id, guest_token_hash, status, completed_at, questionnaire_version_id, locale"
      )
      .eq("id", attemptId)
      .eq("assessment_key", ASSESSMENT_KEY)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function findReadyReport(attemptId) {
    const { data, error } = await db
      .from("reports")
      .select(
        "id, attempt_id, user_id, report_kind, status, order_id, unlocked_at, storage_key, metadata, created_at, updated_at"
      )
      .eq("attempt_id", attemptId)
      .eq("report_kind", REPORT_KIND)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function hasPaidEntitlement(userId) {
    if (!userId) return false;
    const { data: product } = await db
      .from("products")
      .select("id, sku")
      .eq("sku", PRODUCT_SKU)
      .maybeSingle();
    if (!product) return false;
    const { data: rows } = await db
      .from("product_entitlements")
      .select(
        "id, user_id, product_id, status, starts_at, ends_at, usage_limit, usage_count, source, purchase_reference"
      )
      .eq("user_id", userId)
      .eq("product_id", product.id);
    const list = rows || [];
    for (let i = 0; i < list.length; i += 1) {
      if (isEntitlementActive(list[i])) return true;
    }
    return false;
  }

  /**
   * Payment unlocks only the attempt on the paid order (not sibling attempts).
   */
  async function hasPaidOrderForAttempt(userId, attemptId) {
    if (!userId || !attemptId) return false;
    const { data: product } = await db
      .from("products")
      .select("id, sku")
      .eq("sku", PRODUCT_SKU)
      .maybeSingle();
    if (!product) return false;
    const { data: order } = await db
      .from("orders_payments")
      .select("id, user_id, attempt_id, product_id, status")
      .eq("user_id", userId)
      .eq("attempt_id", attemptId)
      .eq("product_id", product.id)
      .eq("status", "paid")
      .limit(1)
      .maybeSingle();
    return !!order;
  }

  /**
   * Generate if this attempt is unlocked / paid for this attempt.
   * APP_ENV=test still allows free PDF tooling, but paid unlock remains attempt-scoped.
   */
  async function assertMayGenerate(opts) {
    const userId = opts.userId || null;
    const attemptId = opts.attemptId || null;
    const existing = opts.existingReport || null;
    if (existing && existing.unlocked_at) {
      return { allowed: true, reason: "already_unlocked", syntheticMember: false };
    }
    if (userId && attemptId && (await hasPaidOrderForAttempt(userId, attemptId))) {
      return { allowed: true, reason: "paid_attempt_order", syntheticMember: false };
    }
    const testEnv = isTestAppEnv(env);
    if (testEnv) {
      return { allowed: true, reason: "test_env", syntheticMember: true };
    }
    return { allowed: false, reason: "payment_required", syntheticMember: false };
  }

  async function loadMemberDisplayName(userId) {
    if (!userId) return null;
    const { data } = await db
      .from("member_profiles")
      .select("display_name")
      .eq("user_id", userId)
      .maybeSingle();
    return data && data.display_name ? String(data.display_name) : null;
  }

  async function loadCatalogForReport(versionId) {
    const { data: questions, error: qErr } = await db
      .from("questions")
      .select(
        "question_number, domain_key, option_group, prompt_i18n, helper_i18n, is_scored, reverse_score"
      )
      .eq("questionnaire_version_id", versionId)
      .order("question_number", { ascending: true });
    if (qErr) throw qErr;

    const { data: options, error: oErr } = await db
      .from("answer_options")
      .select("option_group, value, label_i18n, sort_order")
      .eq("questionnaire_version_id", versionId)
      .order("sort_order", { ascending: true });
    if (oErr) throw oErr;

    const optionsByGroup = {};
    (options || []).forEach(function (o) {
      if (!optionsByGroup[o.option_group]) optionsByGroup[o.option_group] = [];
      optionsByGroup[o.option_group].push(o);
    });

    const { data: version } = await db
      .from("questionnaire_versions")
      .select("domain_labels_i18n")
      .eq("id", versionId)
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

    const { data: exercises } = await db
      .from("reflection_exercises")
      .select(
        "exercise_key, status, domain_key, title_i18n, body_i18n, sort_order, metadata"
      )
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("status", "approved")
      .order("sort_order", { ascending: true });

    const { data: plans } = await db
      .from("plan_templates")
      .select("plan_key, status, priority_key, days_json, body_i18n, metadata")
      .eq("assessment_key", ASSESSMENT_KEY)
      .eq("status", "approved");

    const { data: practices } = await db
      .from("practices")
      .select(
        "id, slug, title, summary, duration_seconds, publication_status, access_level, metadata"
      )
      .eq("publication_status", "published");

    const { data: lessons } = await db
      .from("learning_items")
      .select("id, slug, title, summary, is_published, metadata, item_kind")
      .eq("is_published", true);

    return {
      questions: questions || [],
      optionsByGroup: optionsByGroup,
      domainLabels: (version && version.domain_labels_i18n) || {},
      templates: templates || [],
      obsRules: obsRules || [],
      exercises: exercises || [],
      plans: plans || [],
      practices: practices || [],
      lessons: lessons || []
    };
  }

  async function listResponses(attemptId) {
    const { data, error } = await db
      .from("assessment_responses")
      .select("question_number, option_value, is_skipped")
      .eq("attempt_id", attemptId);
    if (error) throw error;
    return data || [];
  }

  async function getScoreRow(attemptId) {
    const { data, error } = await db
      .from("assessment_scores")
      .select("id, scoring_version_id, domain_scores, metadata, computed_at")
      .eq("attempt_id", attemptId)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  function publicReportStatus(row, entitlement) {
    if (!entitlement.allowed) {
      return {
        available: false,
        coming_soon: false,
        can_generate: false,
        status: "locked",
        reason: entitlement.reason || "payment_required",
        report_id: null,
        download_available: false
      };
    }
    if (row && row.status === "ready" && row.storage_key) {
      return {
        available: true,
        coming_soon: false,
        can_generate: false,
        status: "ready",
        reason: entitlement.reason,
        report_id: row.id,
        download_available: true
      };
    }
    if (row && row.status === "failed") {
      return {
        available: true,
        coming_soon: false,
        can_generate: true,
        status: "failed",
        reason: entitlement.reason,
        report_id: row.id,
        download_available: false
      };
    }
    if (row && row.status === "pending") {
      return {
        available: true,
        coming_soon: false,
        can_generate: true,
        status: "pending",
        reason: entitlement.reason,
        report_id: row.id,
        download_available: false
      };
    }
    return {
      available: true,
      coming_soon: false,
      can_generate: true,
      status: "not_generated",
      reason: entitlement.reason,
      report_id: null,
      download_available: false
    };
  }

  async function getReportStatus(options) {
    const attempt = await loadAttempt(options.attemptId);
    if (!attempt) return { ok: false, error: "not_found", status: 404 };
    if (!canAccessAttempt(attempt, options.userId || null, options.guestToken || null)) {
      return { ok: false, error: "forbidden", status: 403 };
    }
    const existing = await findReadyReport(attempt.id);
    const entitlement = await assertMayGenerate({
      userId: options.userId || attempt.user_id || null,
      attemptId: attempt.id,
      existingReport: existing
    });
    return {
      ok: true,
      attempt_id: attempt.id,
      report: publicReportStatus(existing, entitlement)
    };
  }

  async function loadPracticesForRefresh() {
    const { data, error } = await db
      .from("practices")
      .select(
        "id, slug, title, summary, duration_seconds, publication_status, access_level, metadata"
      );
    if (error) throw error;
    return data || [];
  }

  async function rebuildAndStoreReport(attempt, existing, entitlement, ownerUserId, resourceItems) {
    const now = new Date().toISOString();
    let scoreRow = await getScoreRow(attempt.id);
    if (!scoreRow) {
      throw Object.assign(new Error("scores_missing"), { code: "scores_missing" });
    }
    const responses = await listResponses(attempt.id);
    const catalog = await loadCatalogForReport(attempt.questionnaire_version_id);
    let memberName = null;
    if (!entitlement.syntheticMember && ownerUserId) {
      memberName = await loadMemberDisplayName(ownerUserId);
    }
    const member = await loadPracticeAccessMember(db, ownerUserId);
    const openPractices = filterPublishedOpenPractices(catalog.practices, member);
    const built = buildReportDocument({
      attempt: attempt,
      scoreRow: scoreRow,
      domainLabels: catalog.domainLabels,
      interpretationTemplates: catalog.templates,
      observationRules: catalog.obsRules,
      reflectionExercises: catalog.exercises,
      planTemplates: catalog.plans,
      questions: catalog.questions,
      optionsByGroup: catalog.optionsByGroup,
      responses: responses,
      practices: openPractices,
      lessons: catalog.lessons,
      member: member,
      memberName: memberName,
      reportId: existing.id,
      createdAt: existing.created_at || now,
      syntheticMember: entitlement.syntheticMember,
      includeHindiSmoke: true,
      resourceItems: resourceItems
    });
    const rendered = await renderPdf(built.document);
    const key = storageKeyForReport(attempt.id, existing.id);
    await uploadReportPdf(db, key, rendered.buffer);
    const refs = resourceRefsFromItems(built.document.resources.items);
    const meta = Object.assign({}, existing.metadata || {}, {
      entitlement_reason: entitlement.reason,
      placeholders: built.placeholders,
      pages: rendered.pages,
      bytes: rendered.buffer.length,
      generated_at: now,
      synthetic_member: entitlement.syntheticMember,
      ai: false,
      hindi_font: "NotoSansDevanagari-Regular.ttf",
      resource_refs: refs,
      resource_items: built.document.resources.items
    });
    const { data: updated, error: updErr } = await db
      .from("reports")
      .update({
        status: "ready",
        storage_key: key,
        user_id: ownerUserId || existing.user_id,
        unlocked_at: existing.unlocked_at || now,
        metadata: meta,
        updated_at: now
      })
      .eq("id", existing.id)
      .select("id, status, storage_key, metadata, created_at")
      .single();
    if (updErr) throw updErr;
    return { report: updated, built: built, rendered: rendered, key: key };
  }

  async function ensureFreshReadyReport(attempt, existing, entitlement, ownerUserId) {
    if (!existing || existing.status !== "ready" || !existing.storage_key) return existing;
    const member = await loadPracticeAccessMember(db, ownerUserId);
    const catalog = await loadCatalogForReport(attempt.questionnaire_version_id);
    const allPractices = await loadPracticesForRefresh();
    const storedRefs =
      existing.metadata && Array.isArray(existing.metadata.resource_refs)
        ? existing.metadata.resource_refs
        : null;
    if (!storedRefs) {
      const rebuilt = await rebuildAndStoreReport(
        attempt,
        existing,
        entitlement,
        ownerUserId,
        null
      );
      return rebuilt.report;
    }
    const refreshed = refreshSuggestedResources(
      storedRefs,
      allPractices,
      catalog.lessons,
      member
    );
    const storedItems =
      existing.metadata && Array.isArray(existing.metadata.resource_items)
        ? existing.metadata.resource_items
        : null;
    if (!resourcesNeedRefresh(storedItems, refreshed) && storedItems) {
      return existing;
    }
    const rebuilt = await rebuildAndStoreReport(
      attempt,
      existing,
      entitlement,
      ownerUserId,
      refreshed
    );
    return rebuilt.report;
  }

  async function createSignedDownload(options) {
    const attempt = await loadAttempt(options.attemptId);
    if (!attempt) return { ok: false, error: "not_found", status: 404 };
    if (!canAccessAttempt(attempt, options.userId || null, options.guestToken || null)) {
      return { ok: false, error: "forbidden", status: 403 };
    }
    const existing = await findReadyReport(attempt.id);
    const entitlement = await assertMayGenerate({
      userId: options.userId || attempt.user_id || null,
      attemptId: attempt.id,
      existingReport: existing
    });
    if (!entitlement.allowed) {
      return { ok: false, error: "payment_required", status: 402 };
    }
    if (!existing || existing.status !== "ready" || !existing.storage_key) {
      return { ok: false, error: "not_ready", status: 409 };
    }
    // Owner check: report.user_id matches session user when both set; guests via attempt access
    if (
      existing.user_id &&
      options.userId &&
      String(existing.user_id) !== String(options.userId)
    ) {
      return { ok: false, error: "forbidden", status: 403 };
    }
    const ownerUserId = options.userId || attempt.user_id || existing.user_id || null;
    const fresh = await ensureFreshReadyReport(attempt, existing, entitlement, ownerUserId);
    const signed = await createSignedReportUrl(
      db,
      fresh.storage_key,
      SIGNED_URL_SECONDS
    );
    if (!signed.url) {
      return { ok: false, error: "signed_url_failed", status: 503 };
    }
    return {
      ok: true,
      report_id: existing.id,
      attempt_id: attempt.id,
      download_url: signed.url,
      expires_in: signed.expires_in
    };
  }

  /**
   * Generate PDF once. If a ready report already exists, return it (never regenerate).
   */
  async function generateReport(options) {
    const attempt = await loadAttempt(options.attemptId);
    if (!attempt) return { ok: false, error: "not_found", status: 404 };
    if (!canAccessAttempt(attempt, options.userId || null, options.guestToken || null)) {
      return { ok: false, error: "forbidden", status: 403 };
    }
    if (attempt.status !== "completed") {
      // Ensure scored if possible
      if (checkin && typeof checkin.completeAndScore === "function") {
        const scored = await checkin.completeAndScore({
          attemptId: attempt.id,
          userId: options.userId || null,
          guestToken: options.guestToken || null
        });
        if (!scored.ok) {
          return {
            ok: false,
            error: scored.error || "not_ready",
            status: scored.status || 409
          };
        }
      } else {
        return { ok: false, error: "not_ready", status: 409 };
      }
    }

    let existing = await findReadyReport(attempt.id);
    const entitlement = await assertMayGenerate({
      userId: options.userId || attempt.user_id || null,
      attemptId: attempt.id,
      existingReport: existing
    });
    if (!entitlement.allowed) {
      return { ok: false, error: "payment_required", status: 402 };
    }

    if (existing && existing.status === "ready" && existing.storage_key) {
      const ownerUserId = options.userId || attempt.user_id || existing.user_id || null;
      const fresh = await ensureFreshReadyReport(attempt, existing, entitlement, ownerUserId);
      const signed = await createSignedReportUrl(db, fresh.storage_key, SIGNED_URL_SECONDS);
      return {
        ok: true,
        reused: true,
        report_id: fresh.id,
        attempt_id: attempt.id,
        status: "ready",
        placeholders: (fresh.metadata && fresh.metadata.placeholders) || [],
        download_url: signed.url,
        expires_in: signed.expires_in,
        pages: fresh.metadata && fresh.metadata.pages
      };
    }

    const ownerUserId = options.userId || attempt.user_id || null;
    const now = new Date().toISOString();

    if (!existing) {
      const insertRow = {
        attempt_id: attempt.id,
        user_id: ownerUserId,
        report_kind: REPORT_KIND,
        status: "pending",
        unlocked_at: now,
        storage_key: null,
        metadata: {
          entitlement_reason: entitlement.reason,
          generator: "checkin-report-service",
          ai: false
        },
        created_at: now,
        updated_at: now
      };
      const { data: inserted, error: insErr } = await db
        .from("reports")
        .insert(insertRow)
        .select("id, attempt_id, user_id, status, storage_key, metadata, unlocked_at, created_at")
        .single();
      if (insErr) throw insErr;
      existing = inserted;
    } else if (existing.status !== "pending") {
      await db
        .from("reports")
        .update({ status: "pending", unlocked_at: existing.unlocked_at || now, updated_at: now })
        .eq("id", existing.id);
    }

    try {
      let scoreRow = await getScoreRow(attempt.id);
      if (!scoreRow && checkin && typeof checkin.completeAndScore === "function") {
        const scored = await checkin.completeAndScore({
          attemptId: attempt.id,
          userId: options.userId || null,
          guestToken: options.guestToken || null
        });
        if (!scored.ok) {
          throw Object.assign(new Error(scored.error || "scoring_unavailable"), {
            code: scored.error
          });
        }
        scoreRow = {
          domain_scores: scored.domain_scores,
          metadata: { caption: scored.caption }
        };
      }
      if (!scoreRow) {
        throw Object.assign(new Error("scores_missing"), { code: "scores_missing" });
      }

      const responses = await listResponses(attempt.id);
      const catalog = await loadCatalogForReport(attempt.questionnaire_version_id);
      let memberName = null;
      if (!entitlement.syntheticMember && ownerUserId) {
        memberName = await loadMemberDisplayName(ownerUserId);
      }
      const member = await loadPracticeAccessMember(db, ownerUserId);
      const openPractices = filterPublishedOpenPractices(catalog.practices, member);

      const built = buildReportDocument({
        attempt: attempt,
        scoreRow: scoreRow,
        domainLabels: catalog.domainLabels,
        interpretationTemplates: catalog.templates,
        observationRules: catalog.obsRules,
        reflectionExercises: catalog.exercises,
        planTemplates: catalog.plans,
        questions: catalog.questions,
        optionsByGroup: catalog.optionsByGroup,
        responses: responses,
        practices: openPractices,
        lessons: catalog.lessons,
        member: member,
        memberName: memberName,
        reportId: existing.id,
        createdAt: now,
        syntheticMember: entitlement.syntheticMember,
        includeHindiSmoke: true
      });

      const rendered = await renderPdf(built.document);
      const key = storageKeyForReport(attempt.id, existing.id);
      await uploadReportPdf(db, key, rendered.buffer);

      const meta = Object.assign({}, existing.metadata || {}, {
        entitlement_reason: entitlement.reason,
        placeholders: built.placeholders,
        pages: rendered.pages,
        bytes: rendered.buffer.length,
        generated_at: now,
        synthetic_member: entitlement.syntheticMember,
        ai: false,
        hindi_font: "NotoSansDevanagari-Regular.ttf",
        resource_refs: resourceRefsFromItems(built.document.resources.items),
        resource_items: built.document.resources.items
      });

      const { data: updated, error: updErr } = await db
        .from("reports")
        .update({
          status: "ready",
          storage_key: key,
          user_id: ownerUserId || existing.user_id,
          unlocked_at: existing.unlocked_at || now,
          metadata: meta,
          updated_at: new Date().toISOString()
        })
        .eq("id", existing.id)
        .select("id, status, storage_key, metadata")
        .single();
      if (updErr) throw updErr;

      const signed = await createSignedReportUrl(db, key, SIGNED_URL_SECONDS);
      return {
        ok: true,
        reused: false,
        report_id: updated.id,
        attempt_id: attempt.id,
        status: "ready",
        placeholders: built.placeholders,
        pages: rendered.pages,
        download_url: signed.url,
        expires_in: signed.expires_in
      };
    } catch (err) {
      await db
        .from("reports")
        .update({
          status: "failed",
          metadata: Object.assign({}, existing.metadata || {}, {
            error_code: err && err.code ? String(err.code) : "generate_failed",
            failed_at: new Date().toISOString()
          }),
          updated_at: new Date().toISOString()
        })
        .eq("id", existing.id);
      throw err;
    }
  }

  return {
    PRODUCT_SKU,
    REPORT_KIND,
    getReportStatus,
    createSignedDownload,
    generateReport,
    assertMayGenerate,
    hasPaidEntitlement,
    hasPaidOrderForAttempt
  };
}

module.exports = { createCheckinReportService };
