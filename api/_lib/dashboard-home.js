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

const INACTIVE_DAYS = 30;

const SECTION_KEYS = [
  "welcome",
  "continue_practice",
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

function summarizeLearning(row) {
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary || null,
    item_kind: row.item_kind || "article",
    href: "/app/learn/"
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

  const todayBlock = await safe(function () {
    return resolveTodayPractice(store, today, member, signedIn);
  }, null);
  const todayPractice = todayBlock && todayBlock.practice ? todayBlock.practice : null;

  const recommendedBlock = await safe(function () {
    return buildRecommendations(store, {
      userId: signedIn ? userId : null,
      member: member,
      weekAgoIso: weekAgoIso
    });
  }, null);
  const recommended =
    recommendedBlock && recommendedBlock.items ? recommendedBlock.items : [];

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
    const progressRows = await safe(function () {
      return store.listContentProgressForUser
        ? store.listContentProgressForUser(userId, { limit: 20, incompleteOnly: true })
        : [];
    }, []);
    for (let i = 0; i < (progressRows || []).length; i += 1) {
      const row = progressRows[i];
      let title = row.content_key;
      let href = "/app/practices/";
      if (row.content_kind === "practice" && store.getPracticeBySlug) {
        const p = await safe(function () {
          return store.getPracticeBySlug(row.content_key);
        }, null);
        if (!memberMayOpenPractice(member, p)) {
          continue;
        }
        title = p.title;
        href = playerHref(p.slug);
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
      } else if (
        (row.content_kind === "learning_item" ||
          row.content_kind === "article" ||
          row.content_kind === "module") &&
        store.getLearningItemBySlug
      ) {
        const l = await safe(function () {
          return store.getLearningItemBySlug(row.content_key);
        }, null);
        if (!l || l.is_published !== true || row.declared_completed_at) {
          continue;
        }
        title = l.title;
        href =
          l.item_kind === "module"
            ? "/app/learn/module/?m=" + encodeURIComponent(String(l.slug || ""))
            : "/app/learn/";
      }
      continueItems.push({
        content_kind: row.content_kind,
        content_key: row.content_key,
        title: title,
        progress_pct: Number(row.progress_pct) || 0,
        position_seconds: row.position_seconds == null ? null : Number(row.position_seconds),
        href: href
      });
    }
    hasJourney = continueItems.length > 0;

    if (!hasJourney && store.listSavedItemsForUser) {
      const saved = await safe(function () {
        return store.listSavedItemsForUser(userId, { limit: 1 });
      }, []);
      if (saved && saved.length) hasJourney = true;
    }

    weeklyEvents = await safe(function () {
      return store.listMemberActivitySince
        ? store.listMemberActivitySince(userId, weekAgoIso, { limit: 12 })
        : [];
    }, []);
    weeklyEvents = (weeklyEvents || []).map(function (ev) {
      return {
        event_type: ev.event_type,
        subject_kind: ev.subject_kind || null,
        subject_key: ev.subject_key || null,
        occurred_at: ev.occurred_at || null
      };
    });

    const appointments = await safe(function () {
      return store.listUpcomingAppointmentsForMember
        ? store.listUpcomingAppointmentsForMember(userId, {
            limit: 1,
            // Include an appointment that started earlier today so it can pin to the top.
            nowIso: startOfUtcDay(nowDate).toISOString()
          })
        : [];
    }, []);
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
        href: "/app/experts/"
      };
    }

    const enrollments = await safe(function () {
      return store.listCourseEnrollmentsForUser
        ? store.listCourseEnrollmentsForUser(userId, { status: "active", limit: 5 })
        : [];
    }, []);
    for (let i = 0; i < (enrollments || []).length; i += 1) {
      const en = enrollments[i];
      const product = store.getProductById
        ? await safe(function () {
            return store.getProductById(en.product_id);
          }, null)
        : null;
      const summary = summarizeProduct(product);
      if (summary) {
        courseOwned.push({
          enrollment_id: en.id,
          enrolled_at: en.enrolled_at || null,
          product: summary
        });
      }
    }

    const entitlementRows = await safe(function () {
      return store.listEntitlementsForUser ? store.listEntitlementsForUser(userId) : [];
    }, []);
    const { isEntitlementActive, isProductActive } = require("./entitlements");
    for (let i = 0; i < (entitlementRows || []).length; i += 1) {
      const row = entitlementRows[i];
      const product = store.getProductById
        ? await safe(function () {
            return store.getProductById(row.product_id);
          }, null)
        : null;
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

    const programEnrollments = await safe(function () {
      return store.listProgramEnrollmentsForUser
        ? store.listProgramEnrollmentsForUser(userId, { status: "active", limit: 5 })
        : [];
    }, []);
    hasProgram = !!(programEnrollments && programEnrollments.length);

    const programProducts = await safe(function () {
      return store.listPublishedProductsByKind
        ? store.listPublishedProductsByKind("program", { limit: 3 })
        : [];
    }, []);
    programsUpcoming = (programProducts || [])
      .map(summarizeProduct)
      .filter(Boolean);
  } else {
    const programProducts = await safe(function () {
      return store.listPublishedProductsByKind
        ? store.listPublishedProductsByKind("program", { limit: 3 })
        : [];
    }, []);
    programsUpcoming = (programProducts || [])
      .map(summarizeProduct)
      .filter(Boolean);
  }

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

  const moduleRows = await safe(function () {
    return store.listModuleStatuses ? store.listModuleStatuses() : [];
  }, []);
  const entryCards = buildEntryCards(moduleRows, {
    has_course: courseOwned.length > 0,
    has_program: hasProgram,
    has_mentorship: hasMentorship,
    is_daily_member: isDailyMember
  });

  const sectionRows = await safe(function () {
    return store.listDashboardSections ? store.listDashboardSections() : [];
  }, []);
  sectionOrder = applySectionToggles(sectionOrder, sectionRows);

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

  let unread = 0;
  if (signedIn && store.countUnreadNotifications) {
    unread = await safe(function () {
      return store.countUnreadNotifications(userId);
    }, 0);
  }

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
