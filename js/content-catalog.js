/**
 * Content catalogue + access levels.
 * Changing a practice between open / free_member / daily_member / paid_product
 * is a data change here (or later a DB row) — not a code change in access().
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLContentCatalog = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var ACCESS_LEVELS = ["open", "free_member", "daily_member", "paid_product"];

  /**
   * First 10 public practices. Paths: /guided-practices/{slug}/
   * Open without login. Login only to save progress / history / resume / full library.
   * publish/verified/mediaUrl control Coming Soon vs player (Part 06 delivers audio).
   */
  var PRACTICES = [
    {
      id: "practice:yoga-nidra",
      slug: "yoga-nidra",
      title: "Yoga Nidra",
      minutes: 30,
      category: "Rest & Sleep",
      access_level: "open",
      published: false,
      verified: false,
      media_url: null
    },
    {
      id: "practice:deep-sleep-meditation",
      slug: "deep-sleep-meditation",
      title: "Deep Sleep Meditation",
      minutes: 30,
      category: "Rest & Sleep",
      access_level: "open",
      published: false,
      verified: false,
      media_url: null
    },
    {
      id: "practice:sleep-body-scan",
      slug: "sleep-body-scan",
      title: "Sleep Body Scan",
      minutes: 20,
      category: "Rest & Sleep",
      access_level: "open",
      published: false,
      verified: false,
      media_url: null
    },
    {
      id: "practice:nervous-system-reset",
      slug: "nervous-system-reset",
      title: "Nervous System Reset",
      minutes: 20,
      category: "Calm & Grounding",
      access_level: "open",
      published: false,
      verified: false,
      media_url: null
    },
    {
      id: "practice:grounding",
      slug: "grounding",
      title: "Grounding",
      minutes: 15,
      category: "Calm & Grounding",
      access_level: "open",
      published: false,
      verified: false,
      media_url: null
    },
    {
      id: "practice:progressive-muscle-relaxation",
      slug: "progressive-muscle-relaxation",
      title: "Progressive Muscle Relaxation",
      minutes: 20,
      category: "Calm & Grounding",
      access_level: "open",
      published: false,
      verified: false,
      media_url: null
    },
    {
      id: "practice:emotional-release",
      slug: "emotional-release",
      title: "Emotional Release",
      minutes: 25,
      category: "Calm & Grounding",
      access_level: "open",
      published: false,
      verified: false,
      media_url: null
    },
    {
      id: "practice:overthinking-reset",
      slug: "overthinking-reset",
      title: "Overthinking Reset",
      minutes: 20,
      category: "Awareness & Clarity",
      access_level: "open",
      published: false,
      verified: false,
      media_url: null
    },
    {
      id: "practice:inner-silence-meditation",
      slug: "inner-silence-meditation",
      title: "Inner Silence Meditation",
      minutes: 20,
      category: "Awareness & Clarity",
      access_level: "open",
      published: false,
      verified: false,
      media_url: null
    },
    {
      id: "practice:mental-clarity",
      slug: "mental-clarity",
      title: "Mental Clarity",
      minutes: 20,
      category: "Awareness & Clarity",
      access_level: "open",
      published: false,
      verified: false,
      media_url: null
    }
  ];

  /**
   * Features. Visitor = open without login.
   * Login only for save / buy / book / dashboard.
   */
  var FEATURES = [
    {
      id: "feature:checkin_basic_result",
      title: "Life Reset Check-in · Basic Result",
      access_level: "open",
      questions: 33
    },
    {
      id: "feature:save_practice",
      title: "Save Practice",
      access_level: "free_member"
    },
    {
      id: "feature:practice_history",
      title: "Practice history",
      access_level: "free_member"
    },
    {
      id: "feature:resume_practice",
      title: "Resume practice",
      access_level: "free_member"
    },
    {
      id: "feature:save_checkin_result",
      title: "Save check-in result",
      access_level: "free_member"
    },
    {
      id: "feature:dashboard",
      title: "Member dashboard",
      access_level: "free_member"
    },
    {
      id: "feature:book_expert",
      title: "Book expert",
      access_level: "free_member"
    },
    {
      id: "library:full",
      title: "Full practice library",
      access_level: "free_member"
    },
    {
      id: "membership:daily_member",
      title: "Daily Member",
      access_level: "daily_member",
      product_sku: "daily-member"
    },
    {
      id: "product:life-reset-report",
      title: "Life Reset detailed report",
      access_level: "paid_product",
      product_sku: "life-reset-report",
      price_minor: 29900,
      currency: "INR"
    }
  ];

  function allItems() {
    return PRACTICES.concat(FEATURES);
  }

  function getById(id) {
    var items = allItems();
    for (var i = 0; i < items.length; i += 1) {
      if (items[i].id === id) return Object.assign({}, items[i]);
    }
    return null;
  }

  function getPracticeBySlug(slug) {
    for (var i = 0; i < PRACTICES.length; i += 1) {
      if (PRACTICES[i].slug === slug) return Object.assign({}, PRACTICES[i]);
    }
    return null;
  }

  function isPlayable(practice) {
    return !!(
      practice &&
      practice.published &&
      practice.verified &&
      practice.media_url
    );
  }

  function publicPath(practice) {
    return "/guided-practices/" + practice.slug + "/";
  }

  return {
    ACCESS_LEVELS: ACCESS_LEVELS.slice(),
    PRACTICES: PRACTICES.map(function (p) {
      return Object.assign({}, p);
    }),
    FEATURES: FEATURES.map(function (f) {
      return Object.assign({}, f);
    }),
    allItems: allItems,
    getById: getById,
    getPracticeBySlug: getPracticeBySlug,
    isPlayable: isPlayable,
    publicPath: publicPath
  };
});
