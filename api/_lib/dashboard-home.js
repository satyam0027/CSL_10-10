"use strict";

/**
 * First-screen Home dashboard payload.
 * Persona comes from enrollments / appointments / membership / activity — not roles.
 * Preferences are optional; skipped prefs still yield a complete dashboard.
 * Today + Recommended use rule-based helpers (no external AI).
 */

const {
  resolveTodayPractice,
  buildRecommendations,
  DISCLAIMER: RECOMMENDATION_DISCLAIMER
} = require("./recommendations");
const { buildEntryCards } = require("./entry-cards");
const { buildMemberAccessContext } = require("./member-access-context");
const { memberMayOpenPractice, playerHref } = require("./practice-visibility");
const { createLearningLibraryService } = require("./learning-library-service");

const INACTIVE_DAYS = 30;

const SECTION_KEYS = [
  "welcome",
  "continue_practice",
  "continue_learning",
  "today_practice",
  "continue_journey",
  "upcoming_session",
  "explore_journey",
  "recommended",
  "entry_cards",
  "announcement",
  "weekly_activity",
  "my_learning",
  "upcoming_programs",
  "install_pwa"
];

/** Default section order per persona (install_pwa always last; client may hide). */
const PERSONA_ORDERS = {
  first_time: [
    "welcome",
    "continue_practice",
    "continue_learning",
    "explore_journey",
    "today_practice",
    "entry_cards",
    "recommended",
    "announcement",
    "continue_journey",
    "upcoming_session",
    "weekly_activity",
    "my_learning",
    "upcoming_programs",
    "install_pwa"
  ],
  returning: [
    "welcome",
    "continue_practice",
    "continue_learning",
    "continue_journey",
    "today_practice",
    "recommended",
    "weekly_activity",
    "entry_cards",
    "announcement",
    "explore_journey",
    "upcoming_session",
    "my_learning",
    "upcoming_programs",
    "install_pwa"
  ],
  course_customer: [
    "welcome",
    "continue_practice",
    "continue_learning",
    "my_learning",
    "continue_journey",
    "today_practice",
    "recommended",
    "weekly_activity",
    "entry_cards",
    "announcement",
    "upcoming_programs",
    "upcoming_session",
    "explore_journey",
    "install_pwa"
  ],
  consultation_customer: [
    "welcome",
    "continue_practice",
    "continue_learning",
    "upcoming_session",
    "today_practice",
    "continue_journey",
    "recommended",
    "entry_cards",
    "announcement",
    "weekly_activity",
    "explore_journey",
    "my_learning",
    "upcoming_programs",
    "install_pwa"
  ],
  daily_member: [
    "welcome",
    "continue_practice",
    "continue_learning",
    "today_practice",
    "continue_journey",
    "recommended",
    "weekly_activity",
    "entry_cards",
    "announcement",
    "my_learning",
    "upcoming_session",
    "upcoming_programs",
    "explore_journey",
    "install_pwa"
  ],
  inactive: [
    "welcome",
    "continue_practice",
    "continue_learning",
    "continue_journey",
    "today_practice",
    "explore_journey",
    "entry_cards",
    "recommended",
    "announcement",
    "weekly_activity",
    "upcoming_session",
    "my_learning",
    "upcoming_programs",
    "install_pwa"
  ],
  visitor: [
    "welcome",
    "today_practice",
    "explore_journey",
    "entry_cards",
    "recommended",
    "announcement",
    "install_pwa",
    "continue_practice",
    "continue_learning",
    "continue_journey",
    "upcoming_session",
    "weekly_activity",
    "my_learning",
    "upcoming_programs"
  ]
};

function applySectionToggles(order, sectionRows) {
  if (!sectionRows || !sectionRows.length) return order.slice();
  const disabled = {};
  for (let i = 0; i < sectionRows.length; i += 1) {
    const row = sectionRows[i];
    if (row && row.section_key && row.is_enabled === false) {
      disabled[row.section_key] = true;
    }
  }
  // welcome always stays; install_pwa client-gated
  return order.filter(function (key) {
    if (key === "welcome") return true;
    return !disabled[key];
  });
}

function startOfUtcDay(d) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function isoDateUtc(d) {
  return startOfUtcDay(d).toISOString().slice(0, 10);
}

function isSameUtcDay(a, b) {
  return isoDateUtc(a) === isoDateUtc(b);
}

function daysSince(iso, nowMs) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return (nowMs - t) / (24 * 60 * 60 * 1000);
}

function durationLabel(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return null;
  const mins = Math.round(n / 60);
  if (mins < 1) return "< 1 min";
  return mins + " min";
}

function summarizePractice(row) {
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary || null,
    duration_seconds: row.duration_seconds == null ? null : Number(row.duration_seconds),
    duration_label: durationLabel(row.duration_seconds),
    href: "/guided-practices/" + encodeURIComponent(row.slug) + "/"
  };
}

function summarizeProduct(row) {
  if (!row) return null;
  return {
    id: row.id,
    sku: row.sku,
    title: row.title,
    product_kind: row.product_kind,
    href:
      row.product_kind === "program"
        ? "/app/programs/"
        : row.product_kind === "membership"
          ? "/app/membership/"
          : "/app/academy/"
  };
}

function detectPersona(ctx) {
  if (!ctx.signed_in) return "visitor";
  if (ctx.inactive) return "inactive";
  if (ctx.has_upcoming_appointment) return "consultation_customer";
  if (ctx.has_course) return "course_customer";
  if (ctx.is_daily_member) return "daily_member";
  if (ctx.has_journey) return "returning";
  return "first_time";
}

function orderForPersona(persona, appointmentIsToday) {
  const base = (PERSONA_ORDERS[persona] || PERSONA_ORDERS.returning).slice();
  if (appointmentIsToday) {
    const idx = base.indexOf("upcoming_session");
    if (idx > 1) {
      base.splice(idx, 1);
      base.splice(1, 0, "upcoming_session");
    } else if (idx === -1) {
      base.splice(1, 0, "upcoming_session");
    }
  }
  return base;
}

function welcomeCopy(persona, displayName) {
  const name = String(displayName || "").trim();
  if (persona === "inactive") {
    return {
      display_name: name || null,
      headline: name ? "Welcome back, " + name + "." : "Welcome back.",
      blurb: "Continue at your own pace.",
      tone: "calm"
    };
  }
  if (persona === "visitor") {
    return {
      display_name: null,
      headline: "Begin with yourself.",
      blurb: "A little time for yourself, every day.",
      tone: "guest"
    };
  }
  if (persona === "first_time") {
    return {
      display_name: name || null,
      headline: name ? "Welcome, " + name + "." : "Welcome.",
      blurb: "Start gently. There is no rush.",
      tone: "welcome"
    };
  }
  return {
    display_name: name || null,
    headline: name ? "Welcome back, " + name + "." : "Welcome back.",
    blurb: "A little time for yourself, every day.",
    tone: "welcome"
  };
}

async function safe(fn, fallback) {
  try {
    return await fn();
  } catch (_err) {
    return fallback;
  }
}

/**
 * @param {object} store
 * @param {{ user?: object, profile?: object, signed_in: boolean }} session
 * @param {number} [nowMs]
 */
async function buildHomeDashboard(store, session, nowMs) {
  const now = nowMs == null ? Date.now() : nowMs;
  const nowDate = new Date(now);
  const today = isoDateUtc(nowDate);
  const weekAgoIso = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
  const signedIn = !!(session && session.signed_in && session.user && session.user.id);
  const user = signedIn ? session.user : null;
  const profile = signedIn ? session.profile || null : null;
  const userId = user ? user.id : null;
  const member = signedIn
    ? await safe(function () {
        return buildMemberAccessContext(store, user);
      }, null)
    : null;

  // Everything below depends only on the session and `member`, so it is read in
  // parallel: one round for these reads, one for the per-row lookups after them.
  // The Continue learning card and the recommendations share one module index read.
  let moduleIndexRead = null;
  function listPublishedModuleIndex(limit) {
    if (!moduleIndexRead) moduleIndexRead = Promise.resolve(store.listPublishedModuleIndex(limit));
    return moduleIndexRead;
  }
  const sharedIndex = store.listPublishedModuleIndex ? listPublishedModuleIndex : null;
  const learning = createLearningLibraryService(store, { listPublishedModuleIndex: sharedIndex });
  const reads = await Promise.all([
    safe(function () {
      return resolveTodayPractice(store, today, member, signedIn);
    }, null),
    safe(function () {
      return buildRecommendations(store, {
        userId: signedIn ? userId : null,
        member: member,
        weekAgoIso: weekAgoIso,
        listPublishedModuleIndex: sharedIndex
      });
    }, null),
    signedIn && store.listContentProgressForUser
      ? safe(function () {
          return store.listContentProgressForUser(userId, { limit: 20, incompleteOnly: true });
        }, [])
      : [],
    signedIn && store.listSavedItemsForUser
      ? safe(function () {
          return store.listSavedItemsForUser(userId, { limit: 1 });
        }, [])
      : [],
    signedIn && store.listMemberActivitySince
      ? safe(function () {
          return store.listMemberActivitySince(userId, weekAgoIso, { limit: 12 });
        }, [])
      : [],
    signedIn && store.listUpcomingAppointmentsForMember
      ? safe(function () {
          return store.listUpcomingAppointmentsForMember(userId, {
            limit: 1,
            // Include an appointment that started earlier today so it can pin to the top.
            nowIso: startOfUtcDay(nowDate).toISOString()
          });
        }, [])
      : [],
    signedIn && store.listCourseEnrollmentsForUser
      ? safe(function () {
          return store.listCourseEnrollmentsForUser(userId, { status: "active", limit: 5 });
        }, [])
      : [],
    signedIn && store.listEntitlementsForUser
      ? safe(function () {
          return store.listEntitlementsForUser(userId);
        }, [])
      : [],
    signedIn && store.listProgramEnrollmentsForUser
      ? safe(function () {
          return store.listProgramEnrollmentsForUser(userId, { status: "active", limit: 5 });
        }, [])
      : [],
    store.listPublishedProductsByKind
      ? safe(function () {
          return store.listPublishedProductsByKind("program", { limit: 3 });
        }, [])
      : [],
    // Continue learning card (published modules plus this member's own rows) and
    // the published slugs, so weekly activity never names an unpublished module.
    signedIn && store.listPublishedModuleIndex
      ? safe(function () {
          return learning.homeLearningForMember(userId);
        }, null)
      : null,
    store.listModuleStatuses
      ? safe(function () {
          return store.listModuleStatuses();
        }, [])
      : [],
    store.listDashboardSections
      ? safe(function () {
          return store.listDashboardSections();
        }, [])
      : [],
    signedIn && store.countUnreadNotifications
      ? safe(function () {
          return store.countUnreadNotifications(userId);
        }, 0)
      : 0
  ]);

  const todayBlock = reads[0];
  const todayPractice = todayBlock && todayBlock.practice ? todayBlock.practice : null;
  const recommendedBlock = reads[1];
  const recommended =
    recommendedBlock && recommendedBlock.items ? recommendedBlock.items : [];
  const homeLearning = reads[10];
  const continueLearning = homeLearning ? homeLearning.continue_learning : null;
  // If the learning tables cannot be read, learning events are left out of weekly activity.
  const publishedSlugs = homeLearning ? homeLearning.published_slugs : new Set();
  const moduleRows = reads[11];
  const sectionRows = reads[12];
  const unreadCount = reads[13];

  let continueItems = [];
  let continuePractice = null;
  let weeklyEvents = [];
  let upcomingSession = null;
  let courseOwned = [];
  let programsUpcoming = [];
  let isDailyMember = false;
  let hasProgram = false;
  let hasMentorship = false;
  let hasJourney = false;

  if (signedIn) {
    const progressRows = reads[2] || [];
    const savedProbe = reads[3] || [];
    const enrollments = reads[6] || [];
    const entitlementRows = reads[7] || [];
    const programEnrollments = reads[8] || [];

    // Second round: practice and product lookups, all at once.
    const practiceRows = progressRows.filter(function (row) {
      return row.content_kind === "practice";
    });
    const lookups = await Promise.all([
      Promise.all(
        practiceRows.map(function (row) {
          return store.getPracticeBySlug
            ? safe(function () {
                return store.getPracticeBySlug(row.content_key);
              }, null)
            : null;
        })
      ),
      Promise.all(
        enrollments.map(function (en) {
          return store.getProductById
            ? safe(function () {
                return store.getProductById(en.product_id);
              }, null)
            : null;
        })
      ),
      Promise.all(
        entitlementRows.map(function (row) {
          return store.getProductById
            ? safe(function () {
                return store.getProductById(row.product_id);
              }, null)
            : null;
        })
      )
    ]);

    // Learning rows are not listed here: the Continue learning card covers modules,
    // and other learning items have no member page to continue on.
    practiceRows.forEach(function (row, i) {
      const p = lookups[0][i];
      if (!memberMayOpenPractice(member, p)) return;
      const href = playerHref(p.slug);
      if (!continuePractice) {
        continuePractice = {
          slug: p.slug,
          title: p.title,
          duration_seconds: p.duration_seconds == null ? null : Number(p.duration_seconds),
          duration_label: durationLabel(p.duration_seconds),
          progress_pct: Number(row.progress_pct) || 0,
          href: href
        };
      }
      continueItems.push({
        content_kind: row.content_kind,
        content_key: row.content_key,
        title: p.title,
        progress_pct: Number(row.progress_pct) || 0,
        position_seconds: row.position_seconds == null ? null : Number(row.position_seconds),
        href: href
      });
    });
    hasJourney =
      continueItems.length > 0 ||
      !!(continueLearning && continueLearning.mode !== "start") ||
      savedProbe.length > 0;

    weeklyEvents = (reads[4] || [])
      .filter(function (ev) {
        if (ev.subject_kind !== "learning_item" && ev.subject_kind !== "lesson") return true;
        return publishedSlugs.has(String(ev.subject_key || ""));
      })
      .map(function (ev) {
        return {
          event_type: ev.event_type,
          subject_kind: ev.subject_kind || null,
          subject_key: ev.subject_key || null,
          occurred_at: ev.occurred_at || null
        };
      });

    const appointments = reads[5] || [];
    if (appointments && appointments[0]) {
      const appt = appointments[0];
      const start = appt.scheduled_start ? new Date(appt.scheduled_start) : null;
      upcomingSession = {
        id: appt.id,
        status: appt.status,
        scheduled_start: appt.scheduled_start || null,
        scheduled_end: appt.scheduled_end || null,
        timezone: appt.timezone || null,
        is_today: !!(start && Number.isFinite(start.getTime()) && isSameUtcDay(start, nowDate)),
        href: "/app/appointments/detail/?id=" + encodeURIComponent(appt.id)
      };
    }

    for (let i = 0; i < enrollments.length; i += 1) {
      const en = enrollments[i];
      const summary = summarizeProduct(lookups[1][i]);
      if (summary) {
        courseOwned.push({
          enrollment_id: en.id,
          enrolled_at: en.enrolled_at || null,
          product: summary
        });
      }
    }

    const { isEntitlementActive, isProductActive } = require("./entitlements");
    for (let i = 0; i < entitlementRows.length; i += 1) {
      const row = entitlementRows[i];
      const product = lookups[2][i];
      if (!product || !isProductActive(product)) continue;
      if (!isEntitlementActive(row, now)) continue;
      if (product.product_kind === "membership" && /daily/i.test(product.sku || "")) {
        isDailyMember = true;
      }
      if (
        product.product_kind === "mentorship" ||
        /mentor/i.test(product.sku || "") ||
        /mentor/i.test(product.title || "")
      ) {
        hasMentorship = true;
      }
    }

    hasProgram = programEnrollments.length > 0;
  }
  programsUpcoming = (reads[9] || []).map(summarizeProduct).filter(Boolean);

  const inactiveDays = signedIn ? daysSince(user.last_login_at || user.created_at, now) : null;
  const inactive = signedIn && inactiveDays != null && inactiveDays >= INACTIVE_DAYS;

  const persona = detectPersona({
    signed_in: signedIn,
    inactive: inactive,
    has_upcoming_appointment: !!upcomingSession,
    has_course: courseOwned.length > 0,
    is_daily_member: isDailyMember,
    has_journey: hasJourney
  });

  const appointmentIsToday = !!(upcomingSession && upcomingSession.is_today);
  let sectionOrder = orderForPersona(persona, appointmentIsToday);
  const displayName = (profile && profile.display_name) || null;
  const welcome = welcomeCopy(persona, displayName);

  const entryCards = buildEntryCards(moduleRows || [], {
    has_course: courseOwned.length > 0,
    has_program: hasProgram,
    has_mentorship: hasMentorship,
    is_daily_member: isDailyMember
  });

  sectionOrder = applySectionToggles(sectionOrder, sectionRows || []);

  const audience = isDailyMember ? "daily_member" : signedIn ? "free_member" : null;
  const announcements = await safe(function () {
    return store.listActiveAnnouncements
      ? store.listActiveAnnouncements({
          nowIso: new Date(now).toISOString(),
          audience: audience,
          limit: 1
        })
      : [];
  }, []);
  const announcement =
    announcements && announcements[0]
      ? {
          slug: announcements[0].slug,
          title: announcements[0].title,
          body: announcements[0].body || ""
        }
      : null;

  // Explore: relevant for first-time, inactive, and visitors — not empty filler for active journey types.
  const showExplore =
    persona === "first_time" ||
    persona === "inactive" ||
    persona === "visitor" ||
    (!continueItems.length && !courseOwned.length && !upcomingSession);

  const sections = {
    welcome: welcome,
    today_practice: todayBlock
      ? {
          practice: todayPractice,
          source: todayBlock.source || null,
          note: todayBlock.note || "Audio is not downloaded on this page."
        }
      : null,
    continue_practice: continuePractice,
    // null when no module is published (the card is hidden).
    continue_learning: continueLearning || null,
    continue_journey: continueItems.length
      ? { items: continueItems }
      : null,
    upcoming_session: upcomingSession,
    explore_journey: showExplore
      ? {
          links: [
            {
              key: "practices",
              title: "Practices",
              href: "/app/practices/",
              copy: "Audio-first practices when published."
            },
            {
              key: "learn",
              title: "Life Learning",
              href: "/app/learn/",
              copy: "Free reading when entries are published."
            },
            {
              key: "experts",
              title: "Yoga & Ayurveda",
              href: "/app/experts/",
              copy: "Guidance pathways when experts are verified."
            }
          ]
        }
      : null,
    recommended: recommended.length
      ? {
          items: recommended.slice(0, 6),
          disclaimer:
            (recommendedBlock && recommendedBlock.disclaimer) ||
            RECOMMENDATION_DISCLAIMER,
          engine: (recommendedBlock && recommendedBlock.engine) || "rule_map_v1",
          used_assessment_tags: !!(
            recommendedBlock && recommendedBlock.used_assessment_tags
          )
        }
      : null,
    entry_cards: {
      cards: entryCards,
      note: "Status comes from settings. Owned items show Continue. Prices are never shown here."
    },
    announcement: announcement,
    weekly_activity: weeklyEvents.length
      ? { events: weeklyEvents.slice(0, 8) }
      : null,
    my_learning: courseOwned.length ? { courses: courseOwned } : null,
    upcoming_programs: programsUpcoming.length ? { programs: programsUpcoming } : null,
    // Client decides visibility from browser install support.
    install_pwa: { client_gated: true }
  };

  const unread = signedIn ? unreadCount || 0 : 0;

  return {
    ok: true,
    signed_in: signedIn,
    persona: persona,
    section_order: sectionOrder,
    sections: sections,
    unread_notifications: unread,
    member: signedIn
      ? {
          display_name: displayName,
          display_id: user.display_id || null,
          member_type: isDailyMember ? "daily_member" : "free_member"
        }
      : null,
    meta: {
      generated_at: new Date(now).toISOString(),
      preferences_optional: true,
      first_screen_only: true
    }
  };
}

module.exports = {
  SECTION_KEYS,
  PERSONA_ORDERS,
  detectPersona,
  orderForPersona,
  welcomeCopy,
  buildHomeDashboard,
  applySectionToggles,
  INACTIVE_DAYS
};
