"use strict";

/**
 * Home journey entry cards driven by module_status.
 * Never show prices. Owned products use Continue — never Buy.
 */

const ENTRY_MODULES = [
  {
    module_key: "checkin",
    title: "Life Reset Check-in",
    copy: "Free self-reflection. Not a medical diagnostic assessment.",
    href: "/app/assessment/",
    enquiry_href: "/contact/index.html",
    ownership: "none"
  },
  {
    module_key: "experts",
    title: "Yoga & Ayurveda",
    copy: "Guidance pathways when experts are verified.",
    href: "/app/experts/",
    enquiry_href: "/contact/index.html",
    ownership: "none"
  },
  {
    module_key: "academy",
    title: "Academy & Courses",
    copy: "Courses when published. Details appear before any payment.",
    href: "/app/academy/",
    enquiry_href: "/contact/index.html",
    ownership: "course"
  },
  {
    module_key: "mentorship",
    title: "Personal Mentorship",
    copy: "Enquiry-based mentorship. Purchase is never compulsory.",
    href: "/app/mentorship/",
    enquiry_href: "/contact/index.html",
    ownership: "mentorship"
  },
  {
    module_key: "programs",
    title: "Programs",
    copy: "Program details when published.",
    href: "/app/programs/",
    enquiry_href: "/contact/index.html",
    ownership: "program"
  },
  {
    module_key: "daily",
    title: "CureSoulLife Daily",
    copy: "Optional paid level. Free membership never becomes Daily Member automatically.",
    href: "/app/membership/",
    enquiry_href: "/contact/index.html",
    ownership: "daily"
  }
];

const STATUS_LABELS = {
  available: "Available",
  coming_soon: "Coming soon",
  enquiry: "Enquiry",
  maintenance: "Coming soon",
  disabled: "Coming soon"
};

function normalizeStatus(raw) {
  const s = String(raw || "coming_soon").toLowerCase();
  if (s === "available" || s === "coming_soon" || s === "enquiry") return s;
  if (s === "maintenance" || s === "disabled") return s;
  return "coming_soon";
}

function resolveCta(opts) {
  const status = normalizeStatus(opts.status);
  const owned = !!opts.owned;

  if (owned) {
    return {
      label: "Continue",
      action: "continue",
      href: opts.href,
      enabled: true
    };
  }

  if (status === "enquiry") {
    return {
      label: "Enquiry",
      action: "enquiry",
      href: opts.enquiry_href || opts.href,
      enabled: true
    };
  }

  if (status === "coming_soon" || status === "maintenance" || status === "disabled") {
    return {
      label: "Coming soon",
      action: "coming_soon",
      href: opts.href,
      enabled: false
    };
  }

  // available + not owned — never Buy, never price
  return {
    label: "Open",
    action: "open",
    href: opts.href,
    enabled: true
  };
}

/**
 * @param {object} ownership
 * @param {boolean} ownership.has_course
 * @param {boolean} ownership.has_program
 * @param {boolean} ownership.has_mentorship
 * @param {boolean} ownership.is_daily_member
 */
function ownedForModule(def, ownership) {
  const o = ownership || {};
  if (def.ownership === "course") return !!o.has_course;
  if (def.ownership === "program") return !!o.has_program;
  if (def.ownership === "mentorship") return !!o.has_mentorship;
  if (def.ownership === "daily") return !!o.is_daily_member;
  return false;
}

/**
 * @param {Array} moduleRows from store.listModuleStatuses or per-key gets
 * @param {object} ownership
 */
function buildEntryCards(moduleRows, ownership) {
  const byKey = {};
  (moduleRows || []).forEach(function (row) {
    if (row && row.module_key) byKey[row.module_key] = row;
  });

  return ENTRY_MODULES.map(function (def) {
    const row = byKey[def.module_key];
    const status = normalizeStatus(row && row.status);
    const owned = ownedForModule(def, ownership);
    const cta = resolveCta({
      status: status,
      owned: owned,
      href: def.href,
      enquiry_href: def.enquiry_href
    });

    return {
      module_key: def.module_key,
      title: (row && row.label) || def.title,
      copy: def.copy,
      href: def.href,
      status: status,
      status_label: STATUS_LABELS[status] || "Coming soon",
      owned: owned,
      cta: cta
      // intentionally no price / fee fields
    };
  });
}

module.exports = {
  ENTRY_MODULES,
  STATUS_LABELS,
  normalizeStatus,
  resolveCta,
  ownedForModule,
  buildEntryCards
};
