"use strict";

/**
 * Admin content/scheduling settings: featured practice, announcements,
 * dashboard section toggles, recommendation map, module_status.
 * Admin role only (caller enforces permission). No prices on entry surfaces.
 */

const ALLOWED_MODULE_STATUS = {
  available: true,
  coming_soon: true,
  enquiry: true,
  maintenance: true,
  disabled: true
};

function safeIsoDate(value) {
  const s = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return s;
}

function createAdminSettingsService(deps) {
  const store = deps.store;

  async function overview() {
    const [
      modules,
      sections,
      featured,
      announcements,
      recommendations,
      practices
    ] = await Promise.all([
      store.listModuleStatuses ? store.listModuleStatuses() : [],
      store.listDashboardSections ? store.listDashboardSections() : [],
      store.listFeaturedSchedule
        ? store.listFeaturedSchedule({ from_date: new Date().toISOString().slice(0, 10), limit: 21 })
        : [],
      store.listAnnouncements ? store.listAnnouncements({ limit: 20 }) : [],
      store.listRecommendationMapAll ? store.listRecommendationMapAll({ limit: 100 }) : [],
      store.listPublishedPractices ? store.listPublishedPractices(40) : []
    ]);

    return {
      ok: true,
      modules: modules || [],
      sections: sections || [],
      featured: featured || [],
      announcements: announcements || [],
      recommendations: recommendations || [],
      practices: (practices || []).map(function (p) {
        return {
          id: p.id,
          slug: p.slug,
          title: p.title,
          is_published: !!p.is_published
        };
      })
    };
  }

  async function setFeatured(input) {
    const scheduleDate = safeIsoDate(input && input.schedule_date);
    if (!scheduleDate) {
      return { ok: false, status: 400, body: { ok: false, error: "invalid_date" } };
    }
    const practiceId = input.practice_id ? String(input.practice_id).trim() : null;
    const practiceSlug = input.practice_slug ? String(input.practice_slug).trim() : null;
    let resolvedPracticeId = practiceId;
    if (!resolvedPracticeId && practiceSlug && store.getPracticeBySlug) {
      const practice = await store.getPracticeBySlug(practiceSlug);
      resolvedPracticeId = practice && practice.id;
    }
    if (!resolvedPracticeId) {
      return { ok: false, status: 400, body: { ok: false, error: "practice_required" } };
    }

    const row = await store.upsertFeaturedSchedule({
      schedule_date: scheduleDate,
      practice_id: resolvedPracticeId,
      learning_item_id: input.learning_item_id || null,
      headline: input.headline ? String(input.headline).trim().slice(0, 200) : null,
      sort_order: Number.isFinite(Number(input.sort_order)) ? Number(input.sort_order) : 0,
      is_published: input.is_published !== false,
      metadata: Object.assign({}, input.metadata || {}, { admin: true })
    });

    return { ok: true, status: 200, body: { ok: true, featured: row } };
  }

  async function setAnnouncement(input) {
    const slug = String((input && input.slug) || "home-announcement")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .slice(0, 80);
    const title = String((input && input.title) || "").trim().slice(0, 160);
    const body = String((input && input.body) || "").trim().slice(0, 4000);
    if (!title) {
      return { ok: false, status: 400, body: { ok: false, error: "title_required" } };
    }

    const row = await store.upsertAnnouncement({
      slug: slug || "home-announcement",
      title: title,
      body: body,
      starts_at: input.starts_at || null,
      ends_at: input.ends_at || null,
      is_published: input.is_published !== false,
      audience: input.audience || "all_members",
      metadata: Object.assign({}, input.metadata || {}, { admin: true })
    });

    return { ok: true, status: 200, body: { ok: true, announcement: row } };
  }

  async function setSection(input) {
    const sectionKey = String((input && input.section_key) || "").trim();
    if (!sectionKey) {
      return { ok: false, status: 400, body: { ok: false, error: "section_key_required" } };
    }
    const row = await store.upsertDashboardSection({
      section_key: sectionKey,
      title: input.title ? String(input.title).trim().slice(0, 120) : sectionKey,
      sort_order: Number.isFinite(Number(input.sort_order)) ? Number(input.sort_order) : 0,
      is_enabled: input.is_enabled !== false && input.is_enabled !== "false",
      metadata: Object.assign({}, input.metadata || {}, { admin: true })
    });
    return { ok: true, status: 200, body: { ok: true, section: row } };
  }

  async function setRecommendation(input) {
    const mapKey = String((input && input.map_key) || "").trim();
    const sourceKind = String((input && input.source_kind) || "segment").trim();
    const sourceValue = String((input && input.source_value) || "").trim();
    const targetKind = String((input && input.target_kind) || "practice").trim();
    const targetRef = String((input && input.target_ref) || "").trim();
    if (!mapKey || !sourceValue || !targetRef) {
      return {
        ok: false,
        status: 400,
        body: { ok: false, error: "map_fields_required" }
      };
    }

    if (input.deactivate || input.is_active === false) {
      if (!store.deactivateRecommendationMap) {
        return { ok: false, status: 500, body: { ok: false, error: "store_unavailable" } };
      }
      const deactivated = await store.deactivateRecommendationMap({
        map_key: mapKey,
        source_kind: sourceKind,
        source_value: sourceValue,
        target_kind: targetKind,
        target_ref: targetRef
      });
      return { ok: true, status: 200, body: { ok: true, recommendation: deactivated } };
    }

    const row = await store.upsertRecommendationMap({
      map_key: mapKey,
      source_kind: sourceKind,
      source_value: sourceValue,
      target_kind: targetKind,
      target_ref: targetRef,
      weight: Number.isFinite(Number(input.weight)) ? Number(input.weight) : 0,
      is_active: input.is_active !== false,
      metadata: Object.assign({}, input.metadata || {}, { admin: true })
    });
    return { ok: true, status: 200, body: { ok: true, recommendation: row } };
  }

  async function setModuleStatus(input) {
    const moduleKey = String((input && input.module_key) || "").trim();
    const status = String((input && input.status) || "").trim().toLowerCase();
    if (!moduleKey) {
      return { ok: false, status: 400, body: { ok: false, error: "module_key_required" } };
    }
    if (!ALLOWED_MODULE_STATUS[status]) {
      return { ok: false, status: 400, body: { ok: false, error: "invalid_status" } };
    }
    const row = await store.upsertModuleStatus({
      module_key: moduleKey,
      status: status,
      label: input.label ? String(input.label).trim().slice(0, 120) : null,
      metadata: Object.assign({}, input.metadata || {}, { admin: true })
    });
    return { ok: true, status: 200, body: { ok: true, module: row } };
  }

  return {
    overview: overview,
    setFeatured: setFeatured,
    setAnnouncement: setAnnouncement,
    setSection: setSection,
    setRecommendation: setRecommendation,
    setModuleStatus: setModuleStatus
  };
}

module.exports = {
  createAdminSettingsService,
  ALLOWED_MODULE_STATUS
};
