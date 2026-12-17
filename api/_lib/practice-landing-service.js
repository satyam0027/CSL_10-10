"use strict";

const { publicTemplateFields } = require("./practice-template-fields");

const CATALOG = [
  { slug: "yoga-nidra", title: "Yoga Nidra", minutes: 30, category: "Rest & Sleep" },
  { slug: "deep-sleep-meditation", title: "Deep Sleep Meditation", minutes: 30, category: "Rest & Sleep" },
  { slug: "sleep-body-scan", title: "Sleep Body Scan", minutes: 20, category: "Rest & Sleep" },
  { slug: "nervous-system-reset", title: "Nervous System Reset", minutes: 20, category: "Calm & Grounding" },
  { slug: "grounding", title: "Grounding", minutes: 15, category: "Calm & Grounding" },
  { slug: "progressive-muscle-relaxation", title: "Progressive Muscle Relaxation", minutes: 20, category: "Calm & Grounding" },
  { slug: "emotional-release", title: "Emotional Release", minutes: 25, category: "Calm & Grounding" },
  { slug: "overthinking-reset", title: "Overthinking Reset", minutes: 20, category: "Awareness & Clarity" },
  { slug: "inner-silence-meditation", title: "Inner Silence Meditation", minutes: 20, category: "Awareness & Clarity" },
  { slug: "mental-clarity", title: "Mental Clarity", minutes: 20, category: "Awareness & Clarity" }
];

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PUBLIC_KEYS = [
  "slug",
  "title",
  "description",
  "duration_seconds",
  "category",
  "difficulty",
  "language",
  "preparation",
  "precautions",
  "template",
  "instructor",
  "equipment",
  "modifications",
  "evidence_note",
  "ayurveda_line"
];
const PUBLIC_DB_COLUMNS = [
  "slug",
  "title",
  "summary",
  "duration_seconds",
  "category",
  "difficulty",
  "language",
  "preparation",
  "precautions",
  "publication_status",
  "metadata"
];

function catalogBySlug(slug) {
  for (let i = 0; i < CATALOG.length; i += 1) {
    if (CATALOG[i].slug === slug) return CATALOG[i];
  }
  return null;
}

function parsePublicSlug(raw) {
  if (raw == null) return "";
  const slug = String(raw).trim();
  if (!slug) return "";
  if (slug.length > 80 || !SLUG_RE.test(slug)) return null;
  return slug;
}

function parsePublicView(raw) {
  if (raw == null) return "";
  const view = String(raw).trim();
  if (!view) return "";
  if (view === "list" || view === "sitemap") return view;
  return null;
}

function publicLandingFields(row) {
  const source = row || {};
  return {
    slug: source.slug || "",
    title: source.title || "",
    description: source.summary || source.description || "",
    duration_seconds: source.duration_seconds != null ? Number(source.duration_seconds) : null,
    category: source.category || "",
    difficulty: source.difficulty || "",
    language: source.language || "en",
    preparation: source.preparation || "",
    precautions: source.precautions || "",
    ...publicTemplateFields(source)
  };
}

function listCard(row, catalog) {
  const published = !!(row && String(row.publication_status || "") === "published");
  const minutes =
    published && row && row.duration_seconds
      ? Math.max(1, Math.round(Number(row.duration_seconds) / 60))
      : catalog
        ? catalog.minutes
        : row && row.duration_seconds
          ? Math.max(1, Math.round(Number(row.duration_seconds) / 60))
          : null;
  return {
    slug: (row && row.slug) || (catalog && catalog.slug) || "",
    title: (published && row && row.title) || (catalog && catalog.title) || "",
    minutes: minutes,
    published: published
  };
}

function createPracticeLandingService(store) {
  async function resolveLanding(rawSlug) {
    const slug = parsePublicSlug(rawSlug);
    if (!slug) {
      return { kind: "unknown", status: 404, slug: "" };
    }
    const published =
      store && store.getPublishedPracticeLanding ? await store.getPublishedPracticeLanding(slug) : null;
    if (published && String(published.publication_status || "") === "published") {
      return {
        kind: "published",
        status: 200,
        practice: publicLandingFields(published)
      };
    }
    const catalog = catalogBySlug(slug);
    if (catalog) {
      return {
        kind: "coming_soon",
        status: 200,
        slug: slug,
        title: catalog.title,
        minutes: catalog.minutes,
        category: catalog.category
      };
    }
    const statusRow =
      store && store.getPracticeLandingStatus ? await store.getPracticeLandingStatus(slug) : null;
    if (statusRow && statusRow.slug) {
      return {
        kind: "coming_soon",
        status: 200,
        slug: slug,
        title: "Guided practice",
        minutes: null,
        category: ""
      };
    }
    return { kind: "unknown", status: 404, slug: slug };
  }

  async function listPublicCards() {
    const rows =
      store && store.listPublishedPracticeLandings ? await store.listPublishedPracticeLandings(200) : [];
    const bySlug = {};
    for (let i = 0; i < (rows || []).length; i += 1) {
      const row = rows[i];
      if (row && row.slug && String(row.publication_status || "") === "published") {
        bySlug[row.slug] = row;
      }
    }
    const cards = [];
    const seen = {};
    for (let i = 0; i < CATALOG.length; i += 1) {
      const catalog = CATALOG[i];
      seen[catalog.slug] = true;
      cards.push(listCard(bySlug[catalog.slug], catalog));
    }
    for (let i = 0; i < (rows || []).length; i += 1) {
      const row = rows[i];
      if (!row || !row.slug || seen[row.slug]) continue;
      if (String(row.publication_status || "") !== "published") continue;
      cards.push(listCard(row, null));
    }
    return cards;
  }

  async function listPublishedSitemapSlugs() {
    const rows =
      store && store.listPublishedPracticeLandingSlugs
        ? await store.listPublishedPracticeLandingSlugs(200)
        : [];
    const slugs = [];
    for (let i = 0; i < (rows || []).length; i += 1) {
      const slug = parsePublicSlug(rows[i] && rows[i].slug);
      if (slug && String(rows[i].publication_status || "") === "published") slugs.push(slug);
    }
    return slugs;
  }

  return {
    resolveLanding: resolveLanding,
    listPublicCards: listPublicCards,
    listPublishedSitemapSlugs: listPublishedSitemapSlugs
  };
}

module.exports = {
  CATALOG,
  PUBLIC_KEYS,
  PUBLIC_DB_COLUMNS,
  parsePublicSlug,
  parsePublicView,
  publicLandingFields,
  createPracticeLandingService
};
