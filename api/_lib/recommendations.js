"use strict";

/**
 * Rule-based Today + Recommended for You.
 * Uses featured_schedule, recommendation_map, interests, recent activity tags,
 * and (only with assessment_processing consent) assessment insight tags.
 * No external AI. Never diagnoses or promises treatment.
 */

const onboardingSuggestions = require("../../js/onboarding-suggestions.js");
const {
  memberMayOpenPractice,
  practiceHref
} = require("./practice-visibility");

const DISCLAIMER =
  "Suggestions are learning ideas from your interests and activity. They are not a diagnosis, medical advice or a treatment plan.";

const MIN_RECOMMENDATIONS = 3;
const MAX_RECOMMENDATIONS = 6;
const ORG_GENERAL_VALUES = ["general", "org_pick", "organisation", "org"];
const TODAY_DEFAULT_KEYS = ["today_default", "default_practice"];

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

function uniqueStrings(list) {
  const out = [];
  const seen = {};
  (list || []).forEach(function (raw) {
    const v = String(raw || "")
      .trim()
      .toLowerCase();
    if (!v || seen[v]) return;
    seen[v] = true;
    out.push(v);
  });
  return out;
}

function safeInsightTags(insights) {
  if (!insights || typeof insights !== "object") return [];
  // Only explicit non-clinical suggestion tags — never answers, scores, or diagnoses.
  const raw = insights.suggestion_tags || insights.content_tags || insights.tags || [];
  if (!Array.isArray(raw)) return [];
  return uniqueStrings(
    raw.filter(function (t) {
      const s = String(t || "").toLowerCase();
      if (!s) return false;
      if (/diagnos|disorder|disease|cure|treat|prescrib|medical|clinical|patholog/.test(s)) {
        return false;
      }
      return true;
    })
  );
}

function hasAcceptedConsent(latestByType, consentType) {
  const ev = latestByType && latestByType[consentType];
  return !!(ev && ev.action === "accepted");
}

async function safe(fn, fallback) {
  try {
    return await fn();
  } catch (_err) {
    return fallback;
  }
}

function durationLabel(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return null;
  const mins = Math.round(n / 60);
  if (mins < 1) return "< 1 min";
  return mins + " min";
}

function summarizePractice(row, member, signedIn) {
  if (!memberMayOpenPractice(member, row)) return null;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary || null,
    duration_seconds: row.duration_seconds == null ? null : Number(row.duration_seconds),
    duration_label: durationLabel(row.duration_seconds),
    href: practiceHref(row.slug, !!signedIn),
    tags: tagsFromMetadata(row.metadata)
  };
}

function summarizeLearning(row) {
  if (!row || row.is_published === false) return null;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary || null,
    item_kind: row.item_kind || "article",
    href: "/app/learn/",
    tags: tagsFromMetadata(row.metadata)
  };
}

function itemKey(kind, item) {
  return kind + ":" + (item.slug || item.id || "");
}

/**
 * Collect interest ids/tags from dashboard + onboarding prefs (skipped prefs => empty).
 */
function collectInterestSignals(prefRows) {
  const raw = [];
  (prefRows || []).forEach(function (row) {
    if (!row) return;
    if (Array.isArray(row.interests)) {
      row.interests.forEach(function (v) {
        raw.push(v);
      });
    }
    const value = row.preference_value;
    if (value && Array.isArray(value.interests)) {
      value.interests.forEach(function (v) {
        raw.push(v);
      });
    }
  });
  const interestIds = onboardingSuggestions.normalizeInterestIds(raw);
  const tags = uniqueStrings(
    raw.concat(onboardingSuggestions.tagsForInterests(interestIds))
  );
  return { interestIds: interestIds, tags: tags, hasInterests: tags.length > 0 };
}

async function resolveTodayPractice(store, todayIso, member, signedIn) {
  const featured = await safe(function () {
    return store.getFeaturedForDate ? store.getFeaturedForDate(todayIso) : null;
  }, null);

  if (featured && featured.practice_id && store.getPracticeById) {
    const practice = await safe(function () {
      return store.getPracticeById(featured.practice_id);
    }, null);
    const summary = summarizePractice(practice, member, signedIn);
    if (summary) {
      if (featured.headline) summary.headline = featured.headline;
      return {
        practice: summary,
        source: "featured_schedule",
        featured: {
          schedule_date: featured.schedule_date,
          headline: featured.headline || null
        },
        note: "Audio is not downloaded on this page."
      };
    }
  }

  // Org default via recommendation_map (today_default), then first published practice.
  const mapRows = await safe(function () {
    return store.listRecommendationMapActive
      ? store.listRecommendationMapActive({ limit: 40 })
      : store.listRecommendationTargets
        ? store.listRecommendationTargets({ interests: [], limit: 40 })
        : [];
  }, []);

  for (let i = 0; i < (mapRows || []).length; i += 1) {
    const row = mapRows[i];
    if (!row || row.target_kind !== "practice") continue;
    const keyHit =
      TODAY_DEFAULT_KEYS.indexOf(String(row.map_key || "").toLowerCase()) !== -1 ||
      (row.source_kind === "segment" &&
        TODAY_DEFAULT_KEYS.indexOf(String(row.source_value || "").toLowerCase()) !== -1);
    if (!keyHit) continue;
    const practice = store.getPracticeBySlug
      ? await safe(function () {
          return store.getPracticeBySlug(row.target_ref);
        }, null)
      : null;
    const summary = summarizePractice(practice, member, signedIn);
    if (summary) {
      return {
        practice: summary,
        source: "default_map",
        featured: null,
        note: "Audio is not downloaded on this page."
      };
    }
  }

  const listPublished = store.listPublishedLibraryPractices || store.listPublishedPractices;
  if (listPublished) {
    const list = await safe(function () {
      return listPublished.call(store, 20);
    }, []);
    for (let i = 0; i < (list || []).length; i += 1) {
      const summary = summarizePractice(list[i], member, signedIn);
      if (summary) {
        return {
          practice: summary,
          source: "default_published",
          featured: null,
          note: "Audio is not downloaded on this page."
        };
      }
    }
  }

  return null;
}

function scoreMapRow(row, signals) {
  let score = Number(row.weight) || 0;
  const kind = String(row.source_kind || "");
  const value = String(row.source_value || "")
    .trim()
    .toLowerCase();
  if (kind === "interest" && signals.interestSet[value]) score += 40;
  else if (kind === "tag" && signals.tagSet[value]) score += 35;
  else if (kind === "segment" && ORG_GENERAL_VALUES.indexOf(value) !== -1) score += 10;
  else if (kind === "other" && ORG_GENERAL_VALUES.indexOf(value) !== -1) score += 10;
  else score += 1;
  return score;
}

function reasonForMapRow(row, signals) {
  const kind = String(row.source_kind || "");
  const value = String(row.source_value || "")
    .trim()
    .toLowerCase();
  if (kind === "interest" && signals.interestSet[value]) return "interest";
  if (kind === "tag" && signals.tagSet[value]) {
    if (signals.assessmentTagSet[value]) return "assessment_tag";
    if (signals.activityTagSet[value]) return "activity";
    return "tag";
  }
  if (ORG_GENERAL_VALUES.indexOf(value) !== -1) return "org_pick";
  return "map";
}

async function resolveTargetItem(store, row, member, signedIn) {
  if (!row) return null;
  if (row.target_kind === "practice" && store.getPracticeBySlug) {
    const p = await safe(function () {
      return store.getPracticeBySlug(row.target_ref);
    }, null);
    const item = summarizePractice(p, member, signedIn);
    return item ? { kind: "practice", item: item } : null;
  }
  if (row.target_kind === "learning_item" && store.getLearningItemBySlug) {
    const l = await safe(function () {
      return store.getLearningItemBySlug(row.target_ref);
    }, null);
    const item = summarizeLearning(l);
    return item ? { kind: "learning_item", item: item } : null;
  }
  return null;
}

/**
 * Build 3–6 rule-based recommendations. No AI.
 */
async function buildRecommendations(store, opts) {
  const userId = opts && opts.userId;
  const signedIn = !!userId;
  const member = (opts && opts.member) || null;
  const weekAgoIso =
    (opts && opts.weekAgoIso) ||
    new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const prefRows = [];
  if (signedIn && store.getPreference) {
    const dash = await safe(function () {
      return store.getPreference(userId, "dashboard");
    }, null);
    const onboarding = await safe(function () {
      return store.getPreference(userId, "onboarding");
    }, null);
    if (dash) prefRows.push(dash);
    if (onboarding) prefRows.push(onboarding);
  }

  const interestSignals = collectInterestSignals(prefRows);
  const activityTags = [];
  const assessmentTags = [];

  if (signedIn) {
    const events = await safe(function () {
      return store.listMemberActivitySince
        ? store.listMemberActivitySince(userId, weekAgoIso, { limit: 20 })
        : [];
    }, []);
    for (let i = 0; i < (events || []).length; i += 1) {
      const ev = events[i];
      if (!ev) continue;
      if (ev.subject_kind === "practice" && ev.subject_key && store.getPracticeBySlug) {
        const p = await safe(function () {
          return store.getPracticeBySlug(ev.subject_key);
        }, null);
        tagsFromMetadata(p && p.metadata).forEach(function (t) {
          activityTags.push(t);
        });
      } else if (
        (ev.subject_kind === "learning_item" || ev.subject_kind === "learning") &&
        ev.subject_key &&
        store.getLearningItemBySlug
      ) {
        const l = await safe(function () {
          return store.getLearningItemBySlug(ev.subject_key);
        }, null);
        tagsFromMetadata(l && l.metadata).forEach(function (t) {
          activityTags.push(t);
        });
      }
      if (ev.subject_key) activityTags.push(String(ev.subject_key).toLowerCase());
    }

    const consentEvents = await safe(function () {
      return store.listConsentEvents ? store.listConsentEvents(userId) : [];
    }, []);
    const latestByType = {};
    (consentEvents || []).forEach(function (ev) {
      if (!ev || !ev.consent_type) return;
      if (!latestByType[ev.consent_type]) latestByType[ev.consent_type] = ev;
    });

    if (hasAcceptedConsent(latestByType, "assessment_processing")) {
      const assessment = await safe(function () {
        return store.getLatestAssessmentInsightsForSuggestions
          ? store.getLatestAssessmentInsightsForSuggestions(userId)
          : null;
      }, null);
      safeInsightTags(assessment && assessment.insights).forEach(function (t) {
        assessmentTags.push(t);
      });
    }
  }

  const allTags = uniqueStrings(
    interestSignals.tags.concat(activityTags).concat(assessmentTags)
  );
  const signals = {
    interestIds: interestSignals.interestIds,
    tags: allTags,
    hasInterests: interestSignals.hasInterests,
    interestSet: {},
    tagSet: {},
    activityTagSet: {},
    assessmentTagSet: {}
  };
  interestSignals.interestIds.forEach(function (id) {
    signals.interestSet[id] = true;
  });
  interestSignals.tags.forEach(function (t) {
    signals.interestSet[t] = true;
    signals.tagSet[t] = true;
  });
  allTags.forEach(function (t) {
    signals.tagSet[t] = true;
  });
  uniqueStrings(activityTags).forEach(function (t) {
    signals.activityTagSet[t] = true;
  });
  uniqueStrings(assessmentTags).forEach(function (t) {
    signals.assessmentTagSet[t] = true;
  });

  const mapRows = await safe(function () {
    return store.listRecommendationMapActive
      ? store.listRecommendationMapActive({ limit: 80 })
      : [];
  }, []);

  const scored = [];
  for (let i = 0; i < (mapRows || []).length; i += 1) {
    const row = mapRows[i];
    if (!row || !row.is_active) continue;
    const kind = String(row.source_kind || "");
    const value = String(row.source_value || "")
      .trim()
      .toLowerCase();

    let include = false;
    if (signals.hasInterests || allTags.length) {
      if (kind === "interest" && signals.interestSet[value]) include = true;
      if (kind === "tag" && signals.tagSet[value]) include = true;
    }
    // Organisation general picks always eligible as fillers / no-interest path.
    if (
      (kind === "segment" || kind === "other") &&
      ORG_GENERAL_VALUES.indexOf(value) !== -1
    ) {
      include = true;
    }
    // With no interests, also allow any active org/general map rows already covered,
    // and skip personal interest/tag rows that did not match.
    if (!include) continue;

    const resolved = await resolveTargetItem(store, row, member, signedIn);
    if (!resolved) continue;
    scored.push({
      score: scoreMapRow(row, signals),
      reason: reasonForMapRow(row, signals),
      kind: resolved.kind,
      item: resolved.item,
      map_key: row.map_key || null
    });
  }

  scored.sort(function (a, b) {
    return b.score - a.score;
  });

  const out = [];
  const seen = {};
  function pushRec(entry) {
    if (!entry || !entry.item) return;
    const key = itemKey(entry.kind, entry.item);
    if (seen[key]) return;
    seen[key] = true;
    out.push({
      kind: entry.kind,
      item: entry.item,
      reason: entry.reason || "map",
      // Safe, non-clinical copy only.
      reason_label:
        entry.reason === "interest"
          ? "Matched your interests"
          : entry.reason === "activity"
            ? "Related to recent activity"
            : entry.reason === "assessment_tag"
              ? "Related to your check-in themes"
              : entry.reason === "newest"
                ? "Newly published"
                : entry.reason === "org_pick"
                  ? "Organisation pick"
                  : "Suggested for you"
    });
  }

  scored.forEach(pushRec);

  // No interests (or still short): organisation general practices + newest content.
  if (!signals.hasInterests || out.length < MIN_RECOMMENDATIONS) {
    const newestPractices = await safe(function () {
      return store.listPublishedLibraryPractices
        ? store.listPublishedLibraryPractices(8)
        : store.listNewestPublishedPractices
          ? store.listNewestPublishedPractices(4)
          : store.listPublishedPractices
            ? store.listPublishedPractices(4)
            : [];
    }, []);
    (newestPractices || []).forEach(function (p) {
      const item = summarizePractice(p, member, signedIn);
      if (!item) return;
      pushRec({ kind: "practice", item: item, reason: signals.hasInterests ? "newest" : "org_pick" });
    });

    const newestLearning = await safe(function () {
      return store.listNewestPublishedLearningItems
        ? store.listNewestPublishedLearningItems(4)
        : [];
    }, []);
    (newestLearning || []).forEach(function (l) {
      const item = summarizeLearning(l);
      if (!item) return;
      pushRec({
        kind: "learning_item",
        item: item,
        reason: signals.hasInterests ? "newest" : "org_pick"
      });
    });
  }

  const items = out.slice(0, MAX_RECOMMENDATIONS);
  if (items.length < MIN_RECOMMENDATIONS && items.length === 0) {
    return null;
  }

  return {
    items: items,
    count: items.length,
    disclaimer: DISCLAIMER,
    used_assessment_tags: uniqueStrings(assessmentTags).length > 0,
    used_interests: signals.hasInterests,
    engine: "rule_map_v1"
  };
}

module.exports = {
  DISCLAIMER,
  MIN_RECOMMENDATIONS,
  MAX_RECOMMENDATIONS,
  tagsFromMetadata,
  safeInsightTags,
  collectInterestSignals,
  resolveTodayPractice,
  buildRecommendations
};
