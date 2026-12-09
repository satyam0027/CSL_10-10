/**
 * Rule-based onboarding suggestions from interest tags. No AI.
 * Unpublished items are Coming Soon. Never diagnose or prescribe treatment.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLOnboardingSuggestions = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var INTERESTS = [
    { id: "better_sleep", label: "Better Sleep", tags: ["sleep"] },
    { id: "mental_clarity", label: "Mental Clarity", tags: ["clarity"] },
    { id: "stress_management", label: "Stress Management", tags: ["stress", "clarity", "sleep"] },
    { id: "physical_fitness", label: "Physical Fitness", tags: ["fitness"] },
    { id: "emotional_balance", label: "Emotional Balance", tags: ["emotional", "learning"] },
    { id: "yoga_ayurveda", label: "Yoga & Ayurveda", tags: ["yoga_ayurveda"] },
    { id: "relationships", label: "Relationships", tags: ["emotional", "learning"] },
    { id: "purpose_growth", label: "Purpose & Growth", tags: ["learning", "growth"] }
  ];

  /** Catalogue rows tagged for rule matching. published:false => Coming Soon */
  var CATALOGUE = [
    {
      id: "yoga-nidra",
      title: "Yoga Nidra",
      kind: "practice",
      tags: ["sleep"],
      href: "/practices/yoga-nidra/",
      published: false
    },
    {
      id: "sleep-body-scan",
      title: "Sleep Body Scan",
      kind: "practice",
      tags: ["sleep"],
      href: "/practices/sleep-body-scan/",
      published: false
    },
    {
      id: "inner-silence",
      title: "Inner Silence",
      kind: "practice",
      tags: ["clarity", "stress"],
      href: "/practices/inner-silence-meditation/",
      published: false
    },
    {
      id: "mental-clarity-practice",
      title: "Mental Clarity Practice",
      kind: "practice",
      tags: ["clarity", "stress"],
      href: "/practices/mental-clarity/",
      published: false
    },
    {
      id: "beginner-yoga",
      title: "Beginner Yoga",
      kind: "practice",
      tags: ["fitness", "yoga_ayurveda"],
      href: "/practices/",
      published: false
    },
    {
      id: "daily-movement",
      title: "Daily Movement",
      kind: "practice",
      tags: ["fitness"],
      href: "/practices/",
      published: false
    },
    {
      id: "reflection-modules",
      title: "Reflection modules",
      kind: "learning",
      tags: ["emotional", "learning", "growth"],
      href: "/app/learn/",
      published: false
    },
    {
      id: "learning-modules",
      title: "Learning modules",
      kind: "learning",
      tags: ["emotional", "learning", "growth"],
      href: "/app/learn/",
      published: false
    },
    {
      id: "lifestyle-library",
      title: "Lifestyle library",
      kind: "learning",
      tags: ["yoga_ayurveda"],
      href: "/app/learn/",
      published: false
    },
    {
      id: "expert-guidance",
      title: "Expert guidance",
      kind: "guidance",
      tags: ["yoga_ayurveda"],
      href: "/app/experts/",
      published: false
    }
  ];

  var DISCLAIMER =
    "These are learning suggestions based on the interests you select. They are not a diagnosis, medical advice or a treatment plan.";

  function interestById(id) {
    for (var i = 0; i < INTERESTS.length; i += 1) {
      if (INTERESTS[i].id === id) return INTERESTS[i];
    }
    return null;
  }

  function normalizeInterestIds(ids) {
    var out = [];
    var seen = {};
    (ids || []).forEach(function (raw) {
      var id = String(raw || "").trim();
      if (!interestById(id) || seen[id]) return;
      seen[id] = true;
      out.push(id);
    });
    return out;
  }

  function tagsForInterests(interestIds) {
    var tags = {};
    normalizeInterestIds(interestIds).forEach(function (id) {
      interestById(id).tags.forEach(function (tag) {
        tags[tag] = true;
      });
    });
    return Object.keys(tags);
  }

  function suggestForInterests(interestIds) {
    var wanted = {};
    tagsForInterests(interestIds).forEach(function (tag) {
      wanted[tag] = true;
    });
    if (!Object.keys(wanted).length) return [];

    var matched = [];
    CATALOGUE.forEach(function (item) {
      var hit = item.tags.some(function (tag) {
        return wanted[tag];
      });
      if (!hit) return;
      matched.push({
        id: item.id,
        title: item.title,
        kind: item.kind,
        href: item.href,
        published: !!item.published,
        status: item.published ? "available" : "coming_soon",
        status_label: item.published ? "Open" : "Coming Soon"
      });
    });
    return matched;
  }

  return {
    INTERESTS: INTERESTS.slice(),
    CATALOGUE: CATALOGUE.slice(),
    DISCLAIMER: DISCLAIMER,
    interestById: interestById,
    normalizeInterestIds: normalizeInterestIds,
    tagsForInterests: tagsForInterests,
    suggestForInterests: suggestForInterests
  };
});
