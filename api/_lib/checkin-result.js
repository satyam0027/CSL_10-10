"use strict";

/**
 * Build the public free-result payload (server only).
 * Never includes scoring rules, admin fields, other users, or Hindi drafts.
 */

const { formatScoreDisplayOneDecimal } = require("./checkin-scoring");
const {
  isPublishedPractice,
  memberMayOpenPractice,
  landingHref
} = require("./practice-visibility");
const { isMemberModule, moduleHref } = require("./learning-library-service");

const UNAVAILABLE_RESOURCE_TITLE = "No longer available";

const DOMAIN_ORDER = [
  "thinking",
  "emotional",
  "rest",
  "relationships",
  "intention",
  "decisions"
];

const DOMAIN_FALLBACK_NAMES = {
  thinking: "Thinking Patterns",
  emotional: "Emotional Patterns",
  rest: "Rest and Energy",
  relationships: "Relationships and Personal Boundaries",
  intention: "Intention to Action",
  decisions: "Decisions and Direction"
};

const Q31_TO_DOMAIN = {
  thinking: "thinking",
  emotions: "emotional",
  sleep_energy: "rest",
  relationships: "relationships",
  habits: "intention",
  direction: "decisions"
};

const Q33_FORMAT_TAGS = {
  guided_audio: ["guided_audio", "audio", "nidra", "meditation"],
  yoga_movement: ["yoga", "movement", "body"],
  learning_videos: ["video", "learning", "lesson"],
  reading: ["reading", "article", "learn"],
  expert_guidance: ["guidance", "expert"],
  self_paced: ["self_paced", "practice", "learn"]
};

const Q32_MAX_SECONDS = {
  m5: 5 * 60,
  m10: 10 * 60,
  m15_20: 20 * 60,
  m30_plus: 60 * 60,
  undecided: null
};

const SAFETY_MESSAGE =
  "If you are experiencing serious or lasting symptoms, please speak with a qualified health professional. This check-in is free reflection support and does not require any purchase.";

const DEFAULT_CAPTION =
  "A higher number means these experiences were reported on more days in the last 14 days. It is not a rating of health.";

function approvedText(i18nObj) {
  if (!i18nObj || typeof i18nObj !== "object") return null;
  const en = i18nObj.en;
  if (!en || !en.is_approved || en.text == null || String(en.text).trim() === "") {
    return null;
  }
  return String(en.text);
}

function pickApprovedLabel(block) {
  if (!block || typeof block !== "object") return null;
  const en = block.en;
  if (en && en.is_approved && en.name) return String(en.name);
  return null;
}

function responseMap(responses) {
  const map = {};
  (responses || []).forEach(function (r) {
    map[r.question_number] = r;
  });
  return map;
}

function matchObservationRule(rule, ctx) {
  const m = rule.match_json || {};
  const scores = ctx.domain_scores || {};

  if (m.requires_preference_q31) {
    const want = String(m.requires_preference_q31);
    if (ctx.q31 !== want) return false;
  }

  if (Array.isArray(m.any_domain_band) && m.any_domain_band.length) {
    const wanted = {};
    m.any_domain_band.forEach(function (b) {
      wanted[String(b)] = true;
    });
    let hit = false;
    Object.keys(scores).forEach(function (dk) {
      const row = scores[dk];
      if (row && wanted[row.band_key]) hit = true;
    });
    if (!hit) return false;
  }

  if (m.min_score_display != null) {
    const min = Number(m.min_score_display);
    let hit = false;
    Object.keys(scores).forEach(function (dk) {
      const row = scores[dk];
      if (row && row.status === "scored" && Number(row.score_display) >= min) hit = true;
    });
    if (!hit) return false;
  }

  if (m.domain_key && m.band_key) {
    const row = scores[m.domain_key];
    if (!row || row.band_key !== m.band_key) return false;
  }

  if (m.always === true) return true;

  // If no specific matcher keys (besides sort), treat as always once approved.
  const keys = Object.keys(m).filter(function (k) {
    return k !== "limit" && k !== "priority";
  });
  if (!keys.length) return true;

  return true;
}

function selectObservations(rules, ctx, limit) {
  const max = limit || 2;
  const approved = (rules || [])
    .filter(function (r) {
      return r.status === "approved";
    })
    .filter(function (r) {
      return matchObservationRule(r, ctx);
    })
    .filter(function (r) {
      return !!approvedText(r.body_i18n);
    })
    .sort(function (a, b) {
      return Number(a.sort_order || 0) - Number(b.sort_order || 0);
    });

  return approved.slice(0, max).map(function (r) {
    return {
      key: r.rule_key,
      text: approvedText(r.body_i18n)
    };
  });
}

function meaningForDomain(templates, domainKey, bandKey) {
  const list = templates || [];
  for (let i = 0; i < list.length; i += 1) {
    const t = list[i];
    if (t.status !== "approved") continue;
    if (t.domain_key && t.domain_key !== domainKey) continue;
    if (t.band_key && t.band_key !== bandKey) continue;
    const text = approvedText(t.body_i18n);
    if (text) return text;
  }
  // Generic fallbacks (English, not medical)
  if (bandKey === "insufficient") {
    return "Not enough answers were given in this area to show a score.";
  }
  if (bandKey === "low") {
    return "These experiences were reported less often in the last 14 days.";
  }
  if (bandKey === "mid") {
    return "Some recurring experiences were reported in this area.";
  }
  if (bandKey === "high") {
    return "These experiences were reported more often in the last 14 days.";
  }
  return null;
}

function tagsFromMetadata(metadata) {
  if (!metadata || typeof metadata !== "object") return [];
  const raw = metadata.tags || metadata.content_tags || [];
  if (!Array.isArray(raw)) return [];
  return raw
    .map(function (t) {
      return String(t || "")
        .trim()
        .toLowerCase();
    })
    .filter(Boolean);
}

function recommendResources(opts) {
  const practices = opts.practices || [];
  const lessons = opts.lessons || [];
  const domainScores = opts.domain_scores || {};
  const q31 = opts.q31;
  const q32 = opts.q32;
  const q33 = opts.q33;
  const maxSeconds = Q32_MAX_SECONDS[q32] != null ? Q32_MAX_SECONDS[q32] : null;

  const priorityDomain = Q31_TO_DOMAIN[q31] || null;
  const rankedDomains = Object.keys(domainScores)
    .filter(function (dk) {
      return domainScores[dk] && domainScores[dk].status === "scored";
    })
    .sort(function (a, b) {
      return Number(domainScores[b].score_display) - Number(domainScores[a].score_display);
    });

  const preferredTags = Q33_FORMAT_TAGS[q33] || [];
  const domainTagBoost = [];
  if (priorityDomain) domainTagBoost.push(priorityDomain);
  rankedDomains.forEach(function (d) {
    if (domainTagBoost.indexOf(d) === -1) domainTagBoost.push(d);
  });

  function scoreItem(item, kind) {
    if (!item) return null;
    if (kind === "practice") {
      if (!isPublishedPractice(item)) return null;
      if (!memberMayOpenPractice(opts.member || null, item)) return null;
    } else if (!isMemberModule(item)) {
      return null;
    }
    const tags = tagsFromMetadata(item.metadata);
    let score = 0;
    preferredTags.forEach(function (t) {
      if (tags.indexOf(t) !== -1) score += 5;
    });
    domainTagBoost.forEach(function (d, idx) {
      const weight = Math.max(1, 6 - idx);
      if (tags.indexOf(d) !== -1) score += weight * 2;
      if (tags.indexOf("life_reset") !== -1) score += 1;
    });
    if (kind === "practice" && maxSeconds != null && item.duration_seconds != null) {
      const dur = Number(item.duration_seconds);
      if (Number.isFinite(dur) && dur > maxSeconds) score -= 3;
      else if (Number.isFinite(dur)) score += 2;
    }
    if (score <= 0 && preferredTags.length === 0 && domainTagBoost.length === 0) {
      score = 1; // allow general published free items as a quiet fallback
    }
    if (score <= 0) return null;
    return {
      kind: kind,
      id: item.id,
      slug: item.slug,
      title: item.title,
      summary: item.summary || null,
      href:
        kind === "practice"
          ? "/guided-practices/" + encodeURIComponent(item.slug) + "/"
          : moduleHref(item.slug),
      score: score
    };
  }

  const ranked = [];
  practices.forEach(function (p) {
    const row = scoreItem(p, "practice");
    if (row) ranked.push(row);
  });
  lessons.forEach(function (l) {
    const row = scoreItem(l, "lesson");
    if (row) ranked.push(row);
  });

  ranked.sort(function (a, b) {
    return b.score - a.score;
  });

  const out = [];
  const seen = {};
  ranked.forEach(function (r) {
    const key = r.kind + ":" + r.slug;
    if (seen[key]) return;
    seen[key] = true;
    out.push({
      kind: r.kind,
      slug: r.slug,
      title: r.title,
      summary: r.summary,
      href: r.href
    });
  });
  return out.slice(0, 6);
}

const LESSON_COLUMNS =
  "id,slug,title,summary,metadata,item_kind,publication_status,is_published,access_level";

/** Lessons a result may suggest: published free_member modules (re-checked by isMemberModule). */
function selectMemberModuleLessons(db) {
  return db
    .from("learning_items")
    .select(LESSON_COLUMNS)
    .eq("item_kind", "module")
    .eq("publication_status", "published")
    .eq("is_published", true)
    .eq("access_level", "free_member");
}

function resourceRefsFromItems(items) {
  return (items || [])
    .map(function (item) {
      return {
        kind: item && item.kind ? item.kind : "practice",
        slug: item && item.slug ? String(item.slug) : null,
        id: item && item.id ? String(item.id) : null
      };
    })
    .filter(function (ref) {
      return !!(ref.slug || ref.id);
    });
}

function findResourceRow(rows, ref) {
  for (let i = 0; i < (rows || []).length; i += 1) {
    const row = rows[i];
    if (!row) continue;
    if (ref.id && row.id && String(row.id) === String(ref.id)) return row;
    if (ref.slug && row.slug && String(row.slug) === String(ref.slug)) return row;
  }
  return null;
}

function unavailableResource(kind) {
  return {
    kind: kind || "practice",
    title: UNAVAILABLE_RESOURCE_TITLE,
    summary: null,
    href: null,
    available: false
  };
}

function refreshSuggestedResources(refs, practices, lessons, member) {
  return (refs || []).map(function (ref) {
    const kind = ref && ref.kind === "lesson" ? "lesson" : "practice";
    if (kind === "lesson") {
      const lesson = findResourceRow(lessons, ref || {});
      if (!lesson || !isMemberModule(lesson)) return unavailableResource("lesson");
      return {
        kind: "lesson",
        slug: lesson.slug,
        title: lesson.title,
        summary: lesson.summary || null,
        href: moduleHref(lesson.slug),
        available: true
      };
    }
    const practice = findResourceRow(practices, ref || {});
    if (!practice || !isPublishedPractice(practice) || !memberMayOpenPractice(member || null, practice)) {
      return unavailableResource("practice");
    }
    return {
      kind: "practice",
      slug: practice.slug,
      title: practice.title,
      summary: practice.summary || null,
      href: landingHref(practice.slug),
      available: true
    };
  });
}

function resourcesNeedRefresh(storedItems, refreshedItems) {
  return JSON.stringify(storedItems || []) !== JSON.stringify(refreshedItems || []);
}

function buildPublicDomains(domainScores, domainLabels, templates) {
  return DOMAIN_ORDER.map(function (key) {
    const raw = (domainScores && domainScores[key]) || null;
    const name =
      pickApprovedLabel(domainLabels && domainLabels[key]) || DOMAIN_FALLBACK_NAMES[key] || key;

    if (!raw || raw.status === "insufficient") {
      return {
        domain_key: key,
        name: name,
        status: "insufficient",
        score_display: null,
        score_label: null,
        score_max: 15,
        // Title shown once in the card; do not repeat as band_label.
        band_label: null,
        meaning: meaningForDomain(templates, key, "insufficient")
      };
    }

    const scoreLabel = formatScoreDisplayOneDecimal(raw.score_display);
    return {
      domain_key: key,
      name: name,
      status: "scored",
      score_display: raw.score_display,
      score_label: scoreLabel,
      score_max: 15,
      band_key: raw.band_key,
      band_label: raw.band_label,
      meaning: meaningForDomain(templates, key, raw.band_key)
    };
  });
}

function formatPricePaise(paise, currency) {
  const n = Number(paise);
  if (!Number.isFinite(n) || n < 0) return null;
  const major = n / 100;
  const cur = currency || "INR";
  if (cur === "INR") {
    return "₹" + (Number.isInteger(major) ? String(major) : major.toFixed(2));
  }
  return cur + " " + major.toFixed(2);
}

function buildPublicResult(opts) {
  const attempt = opts.attempt;
  const scoreRow = opts.scoreRow;
  const domainLabels = opts.domainLabels || {};
  const templates = opts.interpretationTemplates || [];
  const observationRules = opts.observationRules || [];
  const responses = opts.responses || [];
  const byQ = responseMap(responses);
  const q31 = byQ[31] && !byQ[31].is_skipped ? byQ[31].option_value : null;
  const q32 = byQ[32] && !byQ[32].is_skipped ? byQ[32].option_value : null;
  const q33 = byQ[33] && !byQ[33].is_skipped ? byQ[33].option_value : null;

  const domain_scores = (scoreRow && scoreRow.domain_scores) || {};
  const caption =
    (scoreRow && scoreRow.metadata && scoreRow.metadata.caption) || DEFAULT_CAPTION;

  const domains = buildPublicDomains(domain_scores, domainLabels, templates);
  const observations = selectObservations(
    observationRules,
    { domain_scores: domain_scores, q31: q31, q32: q32, q33: q33 },
    2
  );

  const recommendations = recommendResources({
    practices: opts.practices || [],
    lessons: opts.lessons || [],
    domain_scores: domain_scores,
    q31: q31,
    q32: q32,
    q33: q33,
    member: opts.member || null
  });

  const pricing = opts.reportPricing || null;
  const productPublished = !!(opts.product && opts.product.is_published);
  const pricingActive = !!(pricing && pricing.is_active);
  const hasPrice =
    pricing &&
    pricing.amount_paise != null &&
    Number(pricing.amount_paise) >= 1;
  // Production buy: published product + active pricing.
  // TEST (APP_ENV=test): allow checkout UI when price exists without publishing.
  const reportAvailable =
    (productPublished && pricingActive) ||
    (!!opts.allowTestCheckout && !!hasPrice);
  const priceLabel = pricing
    ? formatPricePaise(pricing.amount_paise, pricing.currency)
    : null;

  return {
    attempt_id: attempt.id,
    status: attempt.status,
    completed_at: attempt.completed_at || null,
    overall_score: null,
    caption: caption,
    safety_message: SAFETY_MESSAGE,
    domains: domains,
    observations: observations,
    recommendations: recommendations,
    preferences: {
      priority_area: q31,
      daily_time: q32,
      help_type: q33
    },
    report_offer: {
      available: reportAvailable,
      coming_soon: !reportAvailable,
      checkout_enabled: !!reportAvailable,
      price_label: priceLabel,
      currency: pricing ? pricing.currency : null,
      product_sku: pricing ? pricing.product_sku : null,
      amount_paise: pricing ? pricing.amount_paise : null
    },
    save_prompt: {
      signed_in: !!opts.signedIn,
      register_href: "/app/register/",
      login_href: "/app/login/"
    },
    continue_href: "/app/"
  };
}

/**
 * The one area a result emphasises: the area picked in question 31, otherwise
 * the highest scored area (ties keep DOMAIN_ORDER), the same order
 * recommendResources uses. Reads option values and scores only.
 */
function emphasisedArea(result) {
  const prefs = (result && result.preferences) || {};
  const chosen = Q31_TO_DOMAIN[prefs.priority_area];
  if (chosen) return chosen;
  let best = null;
  ((result && result.domains) || []).forEach(function (d) {
    if (!d || d.status !== "scored" || DOMAIN_ORDER.indexOf(d.domain_key) === -1) return;
    const score = Number(d.score_display);
    if (!Number.isFinite(score) || score <= 0) return;
    if (!best || score > best.score) best = { key: d.domain_key, score: score };
  });
  return best ? best.key : null;
}

/** Display name of an area: the result's approved label, else the fallback. */
function areaName(result, key) {
  const domains = (result && result.domains) || [];
  for (let i = 0; i < domains.length; i += 1) {
    if (domains[i] && domains[i].domain_key === key && domains[i].name) return String(domains[i].name);
  }
  return DOMAIN_FALLBACK_NAMES[key] || null;
}

module.exports = {
  DOMAIN_ORDER,
  DOMAIN_FALLBACK_NAMES,
  Q31_TO_DOMAIN,
  emphasisedArea,
  areaName,
  SAFETY_MESSAGE,
  buildPublicResult,
  buildPublicDomains,
  selectObservations,
  recommendResources,
  selectMemberModuleLessons,
  LESSON_COLUMNS,
  resourceRefsFromItems,
  refreshSuggestedResources,
  resourcesNeedRefresh,
  UNAVAILABLE_RESOURCE_TITLE,
  meaningForDomain,
  approvedText
};
