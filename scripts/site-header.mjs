/** Shared site header markup. Keep full HTML in every page for SEO; sync with scripts/sync-header.mjs */

const mark = `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="11" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 19.5h16M11.5 19.5 16 13l4.5 6.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"/></svg>`;

const chevron = `<svg class="nav-chevron" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export const HEADER_START = "<!-- site-header:start -->";
export const HEADER_END = "<!-- site-header:end -->";

/** @typedef {{ href: string, label: string, currentIds?: string[] }} NavLink */
/** @typedef {{ id: string, label: string, currentIds: string[], links: NavLink[] }} NavGroup */

/** @type {NavGroup[]} */
export const NAV_GROUPS = [
  {
    id: "institution",
    label: "Institution",
    currentIds: ["about", "research", "community", "curesoullife"],
    links: [
      { href: "about/index.html", label: "About", currentIds: ["about"] },
      { href: "about/index.html#vision", label: "Vision & Mission" },
      { href: "about/index.html#philosophy", label: "Philosophy" },
      { href: "about/founder/index.html", label: "Founder", currentIds: ["about"] },
      { href: "research/index.html", label: "Research", currentIds: ["research"] },
      { href: "community/global-network/index.html", label: "Global Network", currentIds: ["community"] }
    ]
  },
  {
    id: "framework",
    label: "Our Framework",
    currentIds: ["transformation", "hos"],
    links: [
      { href: "human-transformation/index.html", label: "Human Transformation", currentIds: ["transformation"] },
      { href: "human-operating-system/index.html", label: "Human Operating System™", currentIds: ["hos"] },
      { href: "human-transformation/life-decoding/index.html", label: "Life Decoding", currentIds: ["transformation"] },
      { href: "programs/life-reset-check-in/index.html", label: "Life Reset Check-in", currentIds: ["programs"] }
    ]
  },
  {
    id: "learn",
    label: "Learn & Practice",
    currentIds: ["knowledge", "blog", "experiences"],
    links: [
      { href: "knowledge/index.html", label: "Knowledge Library", currentIds: ["knowledge"] },
      { href: "guided-practices/index.html", label: "Guided Practices", currentIds: ["experiences"] },
      { href: "yoga/index.html", label: "Yoga" },
      { href: "meditation/index.html", label: "Meditation" },
      { href: "ayurveda/index.html", label: "Ayurveda" },
      { href: "blog/index.html", label: "Blog", currentIds: ["blog"] }
    ]
  },
  {
    id: "guidance",
    label: "Guidance",
    currentIds: ["guidance"],
    links: [
      { href: "guidance/free-expert/index.html", label: "Free Expert Guidance" },
      { href: "guidance/yoga-expert/index.html", label: "Yoga Expert" },
      { href: "guidance/ayurveda-expert/index.html", label: "Ayurveda Expert" },
      { href: "personal-guidance/index.html", label: "Personal Guidance", currentIds: ["guidance"] },
      { href: "mentorship/index.html", label: "Mentorship" }
    ]
  },
  {
    id: "academy",
    label: "Academy",
    currentIds: ["academy"],
    links: [
      { href: "academy/index.html", label: "All Courses", currentIds: ["academy"] },
      { href: "academy/learning-pathways/index.html", label: "Learning Pathways", currentIds: ["academy"] },
      { href: "academy/human-operating-system-education/index.html", label: "Human Operating System™ Education", currentIds: ["academy"] }
    ]
  },
  {
    id: "programs",
    label: "Programs",
    currentIds: ["programs", "membership"],
    links: [
      { href: "programs/life-reset-7/index.html", label: "Life Reset 7", currentIds: ["programs"] },
      { href: "programs/inner-balance-transformation/index.html", label: "Inner Balance & Transformation", currentIds: ["programs"] },
      { href: "programs/life-reset-one-day/index.html", label: "Life Reset One-Day", currentIds: ["programs"] },
      { href: "membership/daily/index.html", label: "Daily Membership", currentIds: ["membership"] }
    ]
  }
];

function pfx(depth) {
  return "../".repeat(depth);
}

function resolve(depth, href) {
  return `${pfx(depth)}${href}`;
}

function isCurrent(current, ids = []) {
  return Boolean(current && ids.includes(current));
}

function linkAttrs(depth, link, current) {
  const href = resolve(depth, link.href);
  const active = isCurrent(current, link.currentIds);
  return `href="${href}"${active ? ` aria-current="page"` : ""}`;
}

function desktopDropdown(depth, group, current) {
  const openGroup = isCurrent(current, group.currentIds);
  const items = group.links
    .map((link) => `<a class="nav-sublink" ${linkAttrs(depth, link, current)}>${link.label}</a>`)
    .join("");
  return `
          <div class="nav-item" data-nav-item>
            <button class="nav-trigger" type="button" aria-expanded="false" aria-controls="nav-panel-${group.id}" aria-haspopup="true"${openGroup ? ` data-active="true"` : ""}>
              <span>${group.label}</span>${chevron}
            </button>
            <div class="nav-panel" id="nav-panel-${group.id}" hidden>
              ${items}
            </div>
          </div>`;
}

function mobileAccordion(depth, group, current) {
  const open = isCurrent(current, group.currentIds);
  const items = group.links
    .map((link) => `<a class="nav-sublink" ${linkAttrs(depth, link, current)}>${link.label}</a>`)
    .join("");
  return `
            <details class="nav-accordion"${open ? " open" : ""} data-nav-accordion>
              <summary>${group.label}${chevron}</summary>
              <div class="nav-accordion-panel">
                ${items}
              </div>
            </details>`;
}

/**
 * Full header HTML for a page at the given depth.
 * @param {number} depth
 * @param {string} current
 */
export function buildHeaderHtml(depth, current = "") {
  const home = resolve(depth, "index.html");
  const login = resolve(depth, "login/index.html");
  const register = resolve(depth, "register/index.html");
  const desktop = NAV_GROUPS.map((g) => desktopDropdown(depth, g, current)).join("");
  const mobile = NAV_GROUPS.map((g) => mobileAccordion(depth, g, current)).join("");

  return `${HEADER_START}
  <header class="site-header" data-header>
    <div class="header-inner">
      <a class="wordmark wordmark-compact" data-wordmark href="${home}" aria-label="CureSoulLife home">${mark}<span>CureSoulLife</span></a>
      <nav class="desktop-nav" aria-label="Primary" data-desktop-nav>
        ${desktop}
      </nav>
      <div class="header-auth" data-header-auth>
        <!-- After real auth exists, replace Login / Join Free with My Dashboard and Profile. -->
        <a class="header-login" href="${login}" data-ga-event="login">Login</a>
        <a class="btn btn-primary btn-small header-join" href="${register}" data-ga-event="join_free">Join Free</a>
      </div>
      <details class="nav-details" data-nav>
        <summary class="nav-toggle" aria-controls="mobile-nav" aria-expanded="false">
          <span class="menu-label">Menu</span>
          <span class="close-label">Close</span>
        </summary>
        <div class="mobile-panel" id="mobile-nav">
          <nav aria-label="Mobile" data-mobile-nav>
            ${mobile}
          </nav>
          <div class="mobile-auth">
            <!-- After real auth exists, replace Login / Join Free with My Dashboard and Profile. -->
            <a class="btn btn-secondary mobile-cta" href="${login}" data-ga-event="login">Login</a>
            <a class="btn btn-primary mobile-cta" href="${register}" data-ga-event="join_free">Join Free</a>
          </div>
        </div>
      </details>
    </div>
  </header>
${HEADER_END}`;
}

/** Remaining Coming Soon stubs still generated via comingSoonPage (login/register are dedicated pages). */
export const COMING_SOON_PAGES = [];
