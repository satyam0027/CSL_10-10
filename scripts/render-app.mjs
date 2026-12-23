import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { stampServiceWorker } from "./sw-cache-stamp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appRoot = path.join(root, "app");

const routes = [
  { file: "index.html", page: "dashboard", title: "Dashboard", nav: "home", heading: "Begin with yourself.", blurb: "A little time for yourself, every day.", home: true },
  { file: "practices/index.html", page: "practices", title: "Practices", nav: "practice", heading: "Practices", blurb: "Audio-first practices for rest, grounding and clearer attention. Free content never shows a payment screen. Audio is not downloaded on this page.", practices: true },
  { file: "practices/history/index.html", page: "practiceHistory", title: "Practice history", nav: "practice", heading: "Practice history", blurb: "Your private list of practices you started or saved. Only you can see this.", practiceHistory: true },
  { file: "learn/index.html", page: "learn", title: "Learning", nav: "learn", heading: "Life Learning", blurb: "Published learning stays free to read. No payment screen appears for free content.", learnLibrary: true },
  { file: "learn/module/index.html", page: "learnModule", title: "Learning module", nav: "learn", heading: "Learning module", blurb: "", learnModule: true },
  { file: "learn/pathway/index.html", page: "learnPathway", title: "Learning pathway", nav: "learn", heading: "Learning pathway", blurb: "", learnPathway: true },
  { file: "assessment/index.html", page: "checkin", title: "Life Check-in", nav: "home", heading: "Life Reset Check-in", blurb: "A free self-reflection tool. Coming Soon. Not a medical diagnostic assessment." },
  { file: "assessment/result/index.html", page: "checkinResult", title: "Check-in Result", nav: "home", heading: "Your Life Reset Check-in", blurb: "Free basic result. Not a medical or diagnostic assessment." },
  { file: "experts/index.html", page: "experts", title: "Experts", nav: "experts", heading: "Yoga & Ayurveda", blurb: "Free initial guidance pathways when experts are verified. Booking is never compulsory." },
  { file: "academy/index.html", page: "academy", title: "Academy", nav: "learn", heading: "Academy & Courses", blurb: "Proposed courses. Paid items show details and total fee before any payment. Owned courses show Continue Learning." },
  { file: "mentorship/index.html", page: "mentorship", title: "Mentorship", nav: "home", heading: "Personal Mentorship", blurb: "Founder-led mentorship when enrolment opens. Buying is never compulsory." },
  { file: "programs/index.html", page: "programs", title: "Programs", nav: "home", heading: "Programs", blurb: "Developed programs. Owned items show Access Program. Registration is closed until published." },
  { file: "membership/index.html", page: "membership", title: "Membership", nav: "profile", heading: "CureSoulLife Daily", blurb: "Free membership never becomes paid automatically. Optional paid tiers, if any, will show fees clearly first." },
  { file: "progress/index.html", page: "progress", title: "My Progress", nav: "home", heading: "My Progress", blurb: "Private progress from real playback. No health score and no public leaderboard.", progress: true },
  { file: "payments/index.html", page: "payments", title: "Payments", nav: "profile", heading: "Payments", blurb: "Payment history only when a real payment system exists. Free content never routes here." },
  { file: "account/index.html", page: "account", title: "My Account", nav: "profile", heading: "My Account", blurb: "Private account overview — not a public profile. Name, member type and Member ID stay with you.", account: true },
  { file: "login/index.html", page: "login", title: "Sign in", nav: "profile", heading: "Welcome back.", blurb: "Continue with a one-time email code. Shared with /login/.", auth: true },
  { file: "register/index.html", page: "register", title: "Join Free", nav: "profile", heading: "Begin with yourself.", blurb: "Free to join. No payment required. Shared with /register/.", auth: true },
  { file: "onboarding/index.html", page: "onboarding", title: "Welcome", nav: "home", heading: "Welcome", blurb: "Skippable setup after your first signup. Suggestions use content tags, not AI.", onboarding: true },
  { file: "offline.html", page: "offline", title: "Offline", nav: "home", heading: "You are offline", blurb: "The member shell needs a network connection for now. No personal data was cached for offline use." }
];

const icons = {
  home: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  practice: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 9.5v5l4.5-2.5L10 9.5z" fill="currentColor"/></svg>`,
  learn: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5c2.2-1.2 4.4-1.8 8-1.8s5.8.6 8 1.8v11c-2.2-1.1-4.4-1.7-8-1.7s-5.8.6-8 1.7v-11z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 4.7v11" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`,
  experts: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M5.5 19.5c.8-3.4 3.2-5 6.5-5s5.7 1.6 6.5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  profile: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="10" r="2.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7.2 17.2c1.2-1.7 2.8-2.5 4.8-2.5s3.6.8 4.8 2.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  search: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m16 16 3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  bell: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16.5V11a6 6 0 1 1 12 0v5.5l1.2 1.5H4.8L6 16.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M10 19a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  menu: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  lang: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4.5 12h15M12 4a14 14 0 0 1 0 16M12 4a14 14 0 0 0 0 16" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`
};

function depthOf(file) {
  return file.split("/").length - 1;
}

/**
 * Root-absolute /app/ prefix so nested pretty URLs
 * (e.g. /app/assessment/result/<id>/) still load CSS/JS correctly.
 * Do not use ../ relative asset paths in the shell.
 */
function pfx(_depth) {
  return "/app/";
}

/** Exactly five primary destinations — same set as the mobile tab bar. */
const primaryNav = [
  ["home", "tab.home", "Home", "index.html", icons.home],
  ["practice", "tab.practice", "Practice", "practices/index.html", icons.practice],
  ["learn", "tab.learn", "Learn", "learn/index.html", icons.learn],
  ["experts", "tab.experts", "Experts", "experts/index.html", icons.experts],
  ["profile", "tab.profile", "Profile", "account/index.html", icons.profile]
];

function sideNav(depth, active) {
  const base = pfx(depth);
  return `
  <aside class="app-sidebar" id="app-sidebar" data-app-sidebar data-i18n-aria="shell.memberNav" aria-label="Member navigation">
    <div class="app-sidebar-head">
      <a class="app-brand" href="${base}index.html" data-i18n-aria="shell.brandHome" aria-label="CureSoulLife dashboard">
        <img src="/assets/app/icon-192.png" width="28" height="28" alt="">
        <span class="app-brand-text">CureSoulLife</span>
      </a>
      <button type="button" class="app-icon-btn app-sidebar-close" data-sidebar-close data-i18n-aria="shell.closeMenu" aria-label="Close menu">${icons.menu}</button>
    </div>
    <nav class="app-side-nav" data-i18n-aria="shell.appSections" aria-label="App sections">
      ${primaryNav
        .map(
          ([key, i18nKey, label, href, icon]) =>
            `<a class="app-side-link${active === key ? " is-active" : ""}" href="${base}${href}" data-i18n-aria="${i18nKey}" data-i18n-title="${i18nKey}" aria-label="${label}" title="${label}"${active === key ? ` aria-current="page"` : ""}>${icon}<span data-i18n="${i18nKey}">${label}</span></a>`
        )
        .join("")}
    </nav>
    <p class="app-side-note" data-i18n="shell.sideNote">Member shell</p>
  </aside>
  <div class="app-sidebar-backdrop" data-sidebar-backdrop hidden></div>`;
}

function topBar(depth) {
  const base = pfx(depth);
  return `
  <header class="app-topbar">
    <div class="app-topbar-inner">
      <div class="app-topbar-start">
        <button type="button" class="app-icon-btn app-sidebar-open" data-sidebar-open data-i18n-aria="shell.openMenu" aria-label="Open menu" aria-controls="app-sidebar" aria-expanded="false">${icons.menu}</button>
        <a class="app-brand app-brand-mobile" href="${base}index.html" data-i18n-aria="shell.brandMobile" aria-label="CureSoulLife home">
          <img src="/assets/app/icon-192.png" width="28" height="28" alt="">
          <span class="app-brand-text">CureSoulLife</span>
        </a>
      </div>
      <form class="app-search" role="search" data-app-search onsubmit="return false;">
        <label class="visually-hidden" for="app-search-input" data-i18n="shell.search">Search</label>
        <span class="app-search-icon" aria-hidden="true">${icons.search}</span>
        <input id="app-search-input" type="search" name="q" placeholder="Search" data-i18n-placeholder="shell.search" autocomplete="off" disabled>
      </form>
      <div class="app-topbar-actions">
        <label class="app-lang">
          <span class="visually-hidden" data-i18n="shell.language">Language</span>
          <span class="app-lang-icon" aria-hidden="true">${icons.lang}</span>
          <select data-app-lang data-i18n-aria="shell.language" aria-label="Language">
            <option value="en">EN</option>
            <option value="hi">HI</option>
          </select>
        </label>
        <div class="app-notif-menu" data-app-notif-menu>
          <button type="button" class="app-icon-btn app-notif-btn" data-app-notifications data-i18n-aria="shell.notifications" aria-label="Notifications" aria-expanded="false" aria-haspopup="true">
            ${icons.bell}
            <span class="app-notif-badge" data-notif-badge hidden aria-hidden="true">0</span>
          </button>
          <div class="app-notif-panel" data-notif-panel hidden role="dialog" aria-label="Notification Centre">
            <div class="app-notif-panel-head">
              <h2 class="app-notif-panel-title" data-i18n="notifications.title">Notifications</h2>
              <button type="button" class="app-btn app-btn-quiet app-notif-mark-all" data-notif-mark-all data-i18n="notifications.markAll">Mark all read</button>
            </div>
            <p class="app-note app-notif-safe" data-i18n="notifications.safeNote">Titles stay brief. They never include Member ID, health details or codes.</p>
            <div class="app-notif-list" data-notif-list>
              <p class="app-note" data-notif-empty data-i18n="notifications.empty">No notifications yet.</p>
            </div>
          </div>
        </div>
        <div class="app-profile-menu" data-app-profile-menu>
          <button type="button" class="app-profile-chip" data-profile-menu-toggle aria-expanded="false" aria-haspopup="menu" data-i18n-aria="shell.profile" aria-label="Profile">
            <span class="app-avatar" data-profile-avatar aria-hidden="true">CS</span>
            <span class="app-profile-label" data-profile-name data-i18n="shell.profile">Profile</span>
          </button>
          <div class="app-profile-dropdown" data-profile-menu-panel role="menu" hidden>
            <a class="app-profile-item" role="menuitem" href="${base}account/index.html" data-i18n="shell.menuAccount">My Account</a>
            <a class="app-profile-item" role="menuitem" href="${base}membership/index.html" data-i18n="shell.menuMembership">Membership</a>
            <a class="app-profile-item" role="menuitem" href="${base}login/index.html" data-shell-sign-in data-i18n="shell.signIn">Sign in</a>
            <button type="button" class="app-profile-item" role="menuitem" data-shell-sign-out data-i18n="shell.signOut" hidden>Sign out</button>
          </div>
        </div>
      </div>
    </div>
  </header>`;
}

function bottomNav(depth, active) {
  const base = pfx(depth);
  return `
  <nav class="app-tabbar" data-i18n-aria="shell.primaryNav" aria-label="Primary">
    ${primaryNav
      .map(
        ([key, i18nKey, label, href, icon]) =>
          `<a class="app-tab${active === key ? " is-active" : ""}" href="${base}${href}"${active === key ? ` aria-current="page"` : ""}>${icon}<span data-i18n="${i18nKey}">${label}</span></a>`
      )
      .join("")}
  </nav>`;
}

function contentLangLine(langs = ["en"]) {
  const parts = langs.map((code) => {
    const label = code === "hi" ? "Hindi" : "English";
    return `<span data-i18n="contentLang.${code}">${label}</span>`;
  }).join('<span aria-hidden="true">, </span>');
  return `<p class="app-content-lang"><span data-i18n="contentLang.label">Content language</span>: ${parts}</p>`;
}

function spokenLangLine(langs = ["en"]) {
  const parts = langs.map((code) => {
    const label = code === "hi" ? "Hindi" : "English";
    return `<span data-i18n="expertLang.${code}">${label}</span>`;
  }).join('<span aria-hidden="true">, </span>');
  return `<p class="app-expert-lang"><span data-i18n="expertLang.label">Languages spoken</span>: ${parts}</p>`;
}

function accessMeta(kind) {
  const map = {
    free: `<div class="app-access-meta"><span class="app-pill app-pill-free" data-i18n="common.free">Free</span></div>`,
    soon: `<div class="app-access-meta"><span class="app-pill app-pill-soon" data-i18n="common.comingSoon">Coming Soon</span><span class="app-pill app-pill-free" data-i18n="common.free">Free</span></div>`,
    paid: `<div class="app-access-meta"><span class="app-pill app-pill-soon" data-i18n="common.comingSoon">Coming Soon</span><span class="app-pill app-pill-paid" data-i18n="common.paid">Paid</span></div>`,
    owned: `<div class="app-access-meta"><span class="app-pill app-pill-owned" data-i18n="common.owned">Owned</span></div>`,
    membership: `<div class="app-access-meta"><span class="app-pill app-pill-free" data-i18n="common.freeMembership">Free membership</span></div>`
  };
  return map[kind] || "";
}

function accessCard({ title, titleKey, copy, copyKey, kind = "soon", href = "", cta = "", ctaKey = "", fee = "", feeKey = "common.notPublished", facts = [], contentLangs = null, spoken = null, spokenLangs = null }) {
  const ctaLabel = cta || (kind === "owned" ? "Continue Learning" : kind === "paid" ? "View details" : kind === "membership" ? "View membership" : "Coming Soon");
  const ctaI18n = ctaKey || (kind === "owned" ? "common.continueLearning" : kind === "paid" ? "common.viewDetails" : kind === "membership" ? "common.viewMembership" : kind === "soon" || kind === "free" ? (cta === "Open" ? "common.open" : "common.comingSoon") : "common.comingSoon");
  const titleAttr = titleKey ? ` data-i18n="${titleKey}"` : "";
  const copyAttr = copyKey ? ` data-i18n="${copyKey}"` : "";

  const action = (() => {
    if (kind === "free" || kind === "soon") {
      return href
        ? `<a class="app-btn app-btn-quiet" href="${href}" data-i18n="${ctaI18n}">${ctaLabel}</a>`
        : `<button type="button" class="app-btn app-btn-quiet" disabled data-i18n="${ctaI18n}">${ctaLabel}</button>`;
    }
    if (kind === "owned") {
      return href
        ? `<a class="app-btn" href="${href}" data-i18n="${ctaI18n}">${ctaLabel}</a>`
        : `<button type="button" class="app-btn" disabled data-i18n="${ctaI18n}">${ctaLabel}</button>`;
    }
    if (kind === "paid") {
      return `<div class="app-access-actions">
        ${href ? `<a class="app-btn app-btn-quiet" href="${href}" data-i18n="${ctaI18n}">${ctaLabel}</a>` : `<button type="button" class="app-btn app-btn-quiet" disabled data-i18n="${ctaI18n}">${ctaLabel}</button>`}
        <button type="button" class="app-btn" disabled data-i18n="common.payComingSoon">Pay Coming Soon</button>
      </div>`;
    }
    if (kind === "membership") {
      return href
        ? `<a class="app-btn app-btn-quiet" href="${href}" data-i18n="${ctaI18n}">${ctaLabel}</a>`
        : `<button type="button" class="app-btn app-btn-quiet" disabled data-i18n="${ctaI18n}">${ctaLabel}</button>`;
    }
    return "";
  })();

  return `<article class="app-access-card" data-access="${kind}">
    ${accessMeta(kind)}
    <h3${titleAttr}>${title}</h3>
    <p${copyAttr}>${copy}</p>
    ${contentLangs ? contentLangLine(contentLangs) : ""}
    ${spokenLangs ? spokenLangLine(spokenLangs) : (spoken ? `<p class="app-expert-lang" data-i18n="${spoken.key}">${spoken.text}</p>` : "")}
    ${fee ? `<p class="app-fee"><span data-i18n="common.totalFee">Total fee</span><strong data-i18n="${feeKey}">${fee}</strong></p>` : ""}
    ${facts.length ? `<ul class="app-facts">${facts.map((f) => typeof f === "string" ? `<li>${f}</li>` : `<li data-i18n="${f.key}">${f.text}</li>`).join("")}</ul>` : ""}
    ${kind === "paid" ? `<p class="app-note" data-i18n="common.buyingNeverCompulsory">Buying is never compulsory. Free membership never becomes paid automatically.</p>` : ""}
    ${kind === "free" || kind === "soon" ? `<p class="app-note" data-i18n="common.freeNeverPayScreen">Free content never shows a payment screen.</p>` : ""}
    <div class="app-card-actions">${action}</div>
  </article>`;
}

function accessRulesNote() {
  return `<aside class="app-rules" data-i18n-aria="rules.title" aria-label="Access rules">
    <h2 class="visually-hidden" data-i18n="rules.title">Access rules</h2>
    <ul>
      <li data-i18n="rules.1">Free content never shows a payment screen.</li>
      <li data-i18n="rules.2">Paid items show details and total fee before payment.</li>
      <li data-i18n="rules.3">Owned items show Continue Learning or Access Program.</li>
      <li data-i18n="rules.4">Free membership never becomes paid automatically.</li>
      <li data-i18n="rules.5">Buying is never compulsory.</li>
    </ul>
  </aside>`;
}

const playerIcons = {
  collapse: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14l6-6 6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  heart: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19s-7-4.4-7-9.2A3.9 3.9 0 0 1 12 7a3.9 3.9 0 0 1 7 2.8C19 14.6 12 19 12 19z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  back: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 7.5v9L5.5 12 11 7.5zM18.5 7.5v9L13 12l5.5-4.5z" fill="currentColor"/></svg>`,
  play: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7.5v9l8-4.5-8-4.5z" fill="currentColor"/></svg>`,
  pause: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7h3v10H8V7zm5 0h3v10h-3V7z" fill="currentColor"/></svg>`,
  forward: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 7.5v9L18.5 12 13 7.5zM5.5 7.5v9L11 12 5.5 7.5z" fill="currentColor"/></svg>`
};

function playerArtwork() {
  return `<div class="aplay-art" role="img" data-i18n-aria="player.artworkAlt" aria-label="Abstract practice artwork. Not a photograph of the founder.">
    <svg viewBox="0 0 160 160" aria-hidden="true">
      <rect width="160" height="160" rx="20" fill="#12362D"/>
      <circle cx="80" cy="78" r="36" fill="none" stroke="#E8C782" stroke-width="2"/>
      <path d="M48 112c10-18 24-28 32-28s22 10 32 28" fill="none" stroke="#789587" stroke-width="2" stroke-linecap="round"/>
      <circle cx="80" cy="70" r="10" fill="none" stroke="#F7F3E8" stroke-width="1.6"/>
    </svg>
  </div>`;
}

function playerChrome({ state = "idle", collapsed = false } = {}) {
  const labels = {
    idle: { pill: "Preview · Idle", pillKey: "player.pillIdle", time: "0:00", end: "30:00", progress: "0", seekLabel: "Seek preview at start. Not playing.", seekKey: "player.seekIdle" },
    resume: { pill: "Preview · Resume", pillKey: "player.pillResume", time: "12:40", end: "30:00", progress: "42", seekLabel: "Seek preview mid-session. Not playing.", seekKey: "player.seekResume" },
    complete: { pill: "Preview · Completed", pillKey: "player.pillComplete", time: "30:00", end: "30:00", progress: "100", seekLabel: "Seek preview at end. Not playing.", seekKey: "player.seekComplete" }
  };
  const s = labels[state] || labels.idle;
  const transportIcon = state === "complete" ? playerIcons.pause : playerIcons.play;
  const transportLabel = state === "complete" ? "Pause unavailable" : "Play unavailable";
  const transportKey = state === "complete" ? "player.pauseUnavailable" : "player.playUnavailable";
  return `<div class="aplay${collapsed ? " is-collapsed" : ""}" data-preview-state="${state}" aria-disabled="true">
    <div class="aplay-top">
      <button type="button" class="aplay-icon" disabled data-i18n-aria="player.collapse" aria-label="Collapse player">${playerIcons.collapse}</button>
      <p class="aplay-preview-pill" data-i18n="${s.pillKey}">${s.pill}</p>
      <button type="button" class="aplay-icon" disabled data-i18n-aria="player.favourite" aria-label="Save or favourite">${playerIcons.heart}</button>
    </div>
    ${collapsed ? "" : playerArtwork()}
    <div class="aplay-copy">
      ${collapsed ? `<div class="aplay-mini-art" aria-hidden="true"></div>` : ""}
      <div class="aplay-copy-text">
        <h3 class="aplay-title" data-i18n="practices.yogaNidra">Yoga Nidra</h3>
        <p class="aplay-duration" data-i18n="player.durationAudio">Duration 30 min · Audio</p>
        ${contentLangLine(["en"])}
      </div>
    </div>
    <div class="aplay-seek">
      <label class="visually-hidden" for="aplay-seek-${state}${collapsed ? "-c" : ""}" data-i18n="${s.seekKey}">${s.seekLabel}</label>
      <input id="aplay-seek-${state}${collapsed ? "-c" : ""}" class="aplay-range" type="range" min="0" max="100" value="${s.progress}" disabled data-i18n-aria="${s.seekKey}" aria-valuetext="${s.seekLabel}">
      <div class="aplay-times"><span>${s.time}</span><span>${s.end}</span></div>
    </div>
    <div class="aplay-transport" role="group" data-i18n-aria="player.transport" aria-label="Transport controls preview">
      <button type="button" class="aplay-icon" disabled data-i18n-aria="player.back" aria-label="Back 15 seconds">${playerIcons.back}</button>
      <button type="button" class="aplay-play" disabled data-i18n-aria="${transportKey}" aria-label="${transportLabel}">${transportIcon}</button>
      <button type="button" class="aplay-icon" disabled data-i18n-aria="player.forward" aria-label="Forward 15 seconds">${playerIcons.forward}</button>
    </div>
    <div class="aplay-tools">
      <label class="aplay-tool"><span data-i18n="player.timer">Timer</span>
        <select disabled data-i18n-aria="player.timerPreview" aria-label="Timer preview"><option data-i18n="player.off">Off</option><option>10 min</option><option>20 min</option><option selected>30 min</option></select>
      </label>
      <label class="aplay-tool"><span data-i18n="player.speed">Speed</span>
        <select disabled data-i18n-aria="player.speedPreview" aria-label="Speed preview"><option>0.75×</option><option selected>1×</option><option>1.25×</option><option>1.5×</option></select>
      </label>
      <label class="aplay-tool"><span data-i18n="player.audio">Audio</span>
        <select disabled data-i18n-aria="player.audioPreview" aria-label="Audio route preview"><option selected data-i18n="player.speaker">Speaker</option><option data-i18n="player.headphones">Headphones</option></select>
      </label>
    </div>
    <p class="aplay-footnote" data-i18n="player.footnote">Preview only. No audio file, no autoplay, no playback.</p>
  </div>`;
}

function playerPreviewLayout() {
  return `
    <section class="app-player-preview" aria-labelledby="player-preview-title">
      <div class="app-access-meta"><span class="app-pill app-pill-soon" data-i18n="common.preview">Preview</span><span class="app-pill app-pill-free" data-i18n="common.noPlayback">No playback</span></div>
      <h2 id="player-preview-title" data-i18n="player.layoutTitle">Player layout</h2>
      <p class="app-note" data-i18n="player.layoutNote">Visual layout only. Controls are disabled. There is no audio element, no autoplay, and no founder photograph.</p>
      <div class="aplay-board">
        ${playerChrome({ state: "idle" })}
        ${playerChrome({ state: "resume" })}
        ${playerChrome({ state: "complete" })}
      </div>
      <h3 class="aplay-subhead" data-i18n="player.collapsedChrome">Collapsed chrome</h3>
      ${playerChrome({ state: "resume", collapsed: true })}
    </section>`;
}

function dashboardBody(base) {
  return `
    <div class="app-home" data-home-dashboard data-home-base="${base}">
      <p class="app-home-status" data-home-status role="status" data-i18n="dashboard.loading">Loading your home…</p>
      <div class="app-home-stack" data-home-stack>
        <section class="app-home-section app-home-welcome" data-home-section="welcome" hidden>
          <p class="app-eyebrow" data-i18n="shell.eyebrow">Member shell · Coming Soon</p>
          <h1 data-home-welcome-headline data-i18n="dashboard.heading">Begin with yourself.</h1>
          <p class="app-lede" data-home-welcome-blurb data-i18n="dashboard.blurb">A little time for yourself, every day.</p>
        </section>

        <section class="app-home-section app-panel" data-home-section="continue_practice" aria-labelledby="continue-practice-title" hidden>
          <h2 id="continue-practice-title" data-i18n="dashboard.continuePractice">Continue your practice</h2>
          <p class="app-lede" data-home-continue-practice-title></p>
          <p class="app-note" data-home-continue-practice-meta></p>
          <div class="app-card-actions">
            <a class="app-btn" data-home-continue-practice-link href="${base}practices/player/index.html" data-i18n="practices.continue">Continue</a>
          </div>
        </section>

        <section class="app-home-section app-panel" data-home-section="continue_learning" aria-labelledby="continue-learning-title" hidden>
          <h2 id="continue-learning-title"><span data-home-learning-heading="continue" data-i18n="dashboard.learningContinue">Continue learning</span><span data-home-learning-heading="start" hidden data-i18n="dashboard.learningStart">Start learning</span><span data-home-learning-heading="all_done" hidden data-i18n="dashboard.learningAllDone">You have completed every module</span></h2>
          <p class="app-lede" data-home-learning-title></p>
          <p class="app-note" data-home-learning-meta></p>
          <p class="app-note" data-home-learning-done-note hidden data-i18n="dashboard.learningAllDoneNote">New modules appear in the library when they are published.</p>
          <div class="app-card-actions">
            <a class="app-btn" data-home-learning-link href="${base}learn/index.html"><span data-home-learning-cta="continue" data-i18n="dashboard.learningContinueCta">Continue</span><span data-home-learning-cta="start" hidden data-i18n="dashboard.learningStartCta">Start</span><span data-home-learning-cta="all_done" hidden data-i18n="dashboard.learningLibraryCta">Open the library</span></a>
          </div>
        </section>

        <section class="app-home-section app-today" data-home-section="today_practice" aria-labelledby="today-title" hidden>
          <div class="app-today-copy">
            <p class="app-eyebrow" data-i18n="dashboard.todayEyebrow">Today's Practice</p>
            <h2 id="today-title" data-home-today-title data-i18n="dashboard.todayTitle">Yoga Nidra</h2>
            <p class="app-lede" data-home-today-meta data-i18n="dashboard.todayMeta">Free when published. Audio is not downloaded on this page.</p>
            ${contentLangLine(["en"])}
          </div>
          <div class="app-card-actions">
            <a class="app-btn" data-home-today-link href="${base}practices/index.html" data-i18n="dashboard.openPractices">Open Practices</a>
          </div>
        </section>

        <section class="app-home-section app-panel" data-home-section="continue_journey" aria-labelledby="continue-journey-title" hidden>
          <h2 id="continue-journey-title" data-i18n="dashboard.continueJourney">Continue Your Journey</h2>
          <ul class="app-home-list" data-home-continue-list></ul>
        </section>

        <section class="app-home-section app-panel" data-home-section="upcoming_session" aria-labelledby="upcoming-session-title" hidden>
          <h2 id="upcoming-session-title" data-i18n="dashboard.upcomingSession">Upcoming Session</h2>
          <p class="app-lede" data-home-session-meta></p>
          <div class="app-card-actions">
            <a class="app-btn" data-home-session-link href="${base}experts/index.html" data-i18n="dashboard.viewExperts">View Yoga &amp; Ayurveda</a>
          </div>
        </section>

        <section class="app-home-section app-dash" data-home-section="explore_journey" aria-labelledby="explore-title" hidden>
          <h2 id="explore-title" data-i18n="dashboard.exploreJourney">Explore Your Journey</h2>
          <div class="app-dash-grid" data-home-explore-grid></div>
        </section>

        <section class="app-home-section app-panel" data-home-section="recommended" aria-labelledby="recommended-title" hidden>
          <h2 id="recommended-title" data-i18n="dashboard.recommended">Recommended for You</h2>
          <ul class="app-home-list" data-home-recommended-list></ul>
          <p class="app-note" data-home-recommended-disclaimer data-i18n="dashboard.recommendedDisclaimer">Suggestions are learning ideas from your interests and activity. They are not a diagnosis, medical advice or a treatment plan.</p>
        </section>

        <section class="app-home-section app-panel" data-home-section="announcement" aria-labelledby="home-announcement-title" hidden>
          <h2 id="home-announcement-title" data-home-announcement-title data-i18n="dashboard.announcement">Announcement</h2>
          <p class="app-lede" data-home-announcement-body></p>
        </section>

        <section class="app-home-section app-dash" data-home-section="entry_cards" aria-labelledby="entry-cards-title" hidden>
          <h2 id="entry-cards-title" data-i18n="dashboard.entryCards">Your journey</h2>
          <p class="app-note" data-i18n="dashboard.entryCardsNote">Status comes from settings. If you already have access, Continue appears instead of Open. Prices are never shown here.</p>
          <div class="app-dash-grid app-entry-grid" data-home-entry-grid></div>
        </section>

        <section class="app-home-section app-panel" data-home-section="weekly_activity" aria-labelledby="weekly-activity-title" hidden>
          <h2 id="weekly-activity-title" data-i18n="dashboard.weeklyActivity">My Weekly Activity</h2>
          <ul class="app-home-list app-home-list-compact" data-home-weekly-list></ul>
          <div class="app-card-actions">
            <a class="app-btn app-btn-quiet" href="${base}progress/index.html" data-i18n="dashboard.openProgress">Open My Progress</a>
          </div>
        </section>

        <section class="app-home-section app-panel" data-home-section="my_learning" aria-labelledby="my-learning-title" hidden>
          <h2 id="my-learning-title" data-i18n="dashboard.myLearning">My Learning</h2>
          <ul class="app-home-list" data-home-learning-list></ul>
        </section>

        <section class="app-home-section app-panel" data-home-section="upcoming_programs" aria-labelledby="upcoming-programs-title" hidden>
          <h2 id="upcoming-programs-title" data-i18n="dashboard.upcomingPrograms">Upcoming Programs</h2>
          <ul class="app-home-list" data-home-programs-list></ul>
          <div class="app-card-actions">
            <a class="app-btn app-btn-quiet" href="${base}programs/index.html" data-i18n="dashboard.browsePrograms">Browse Programs</a>
          </div>
        </section>

        <section class="app-home-section app-install" data-home-section="install_pwa" data-install-panel hidden aria-labelledby="install-title">
          <h2 id="install-title" data-i18n="install.title">Install</h2>
          <p data-i18n="install.copy">Installing is optional. The member shell works fully in the browser without installing.</p>
          <p class="app-note" data-i18n="install.https">This shell works over HTTPS only. It does not store personal data on this device for install.</p>
          <div class="app-install-iab" data-install-iab hidden>
            <p data-i18n="install.iabCopy">You are in an in-app browser. Open this page in Safari or Chrome to install.</p>
            <p class="app-note" data-i18n="install.iabSteps">Use the menu (⋯ or Open in Browser) in YouTube, Instagram or Facebook, then choose your system browser.</p>
          </div>
          <div class="app-access-actions">
            <button type="button" class="app-btn" data-install-app data-i18n="install.btn">Install</button>
            <button type="button" class="app-btn app-btn-quiet" data-install-show-steps data-i18n="install.showSteps">Show install steps</button>
          </div>
          <div class="app-install-manual" data-install-manual hidden>
            <details class="app-install-steps" data-install-platform="ios">
              <summary data-i18n="install.iosTitle">iPhone</summary>
              <ol>
                <li data-i18n="install.ios1">Open this page in Safari.</li>
                <li data-i18n="install.ios2">Tap Share.</li>
                <li data-i18n="install.ios3">Choose Add to Home Screen, then Add.</li>
              </ol>
            </details>
            <details class="app-install-steps" data-install-platform="android">
              <summary data-i18n="install.androidTitle">Android</summary>
              <ol>
                <li data-i18n="install.android1">Open this page in Chrome.</li>
                <li data-i18n="install.android2">Open the browser menu.</li>
                <li data-i18n="install.android3">Choose Install app or Add to Home screen.</li>
              </ol>
            </details>
            <details class="app-install-steps" data-install-platform="desktop">
              <summary data-i18n="install.desktopTitle">Desktop</summary>
              <ol>
                <li data-i18n="install.desktop1">Open this page in Chrome or Edge.</li>
                <li data-i18n="install.desktop2">Use the install icon in the address bar, or the browser menu Install option.</li>
              </ol>
            </details>
          </div>
        </section>
      </div>
    </div>`;
}

function installPanel(titleId = "install-title") {
  return `
    <section class="app-install" data-install-panel aria-labelledby="${titleId}">
      <h2 id="${titleId}" data-i18n="install.title">Install</h2>
      <p data-i18n="install.copy">Installing is optional. The member shell works fully in the browser without installing.</p>
      <p class="app-note" data-i18n="install.https">This shell works over HTTPS only. It does not store personal data on this device for install.</p>
      <div class="app-install-iab" data-install-iab hidden>
        <p data-i18n="install.iabCopy">You are in an in-app browser. Open this page in Safari or Chrome to install.</p>
        <p class="app-note" data-i18n="install.iabSteps">Use the menu (⋯ or Open in Browser) in YouTube, Instagram or Facebook, then choose your system browser.</p>
      </div>
      <div class="app-access-actions">
        <button type="button" class="app-btn" data-install-app data-i18n="install.btn">Install</button>
        <button type="button" class="app-btn app-btn-quiet" data-install-show-steps data-i18n="install.showSteps">Show install steps</button>
      </div>
      <div class="app-install-manual" data-install-manual hidden>
        <details class="app-install-steps" data-install-platform="ios">
          <summary data-i18n="install.iosTitle">iPhone</summary>
          <ol>
            <li data-i18n="install.ios1">Open this page in Safari.</li>
            <li data-i18n="install.ios2">Tap Share.</li>
            <li data-i18n="install.ios3">Choose Add to Home Screen, then Add.</li>
          </ol>
        </details>
        <details class="app-install-steps" data-install-platform="android">
          <summary data-i18n="install.androidTitle">Android</summary>
          <ol>
            <li data-i18n="install.android1">Open this page in Chrome.</li>
            <li data-i18n="install.android2">Open the browser menu.</li>
            <li data-i18n="install.android3">Choose Install app or Add to Home screen.</li>
          </ol>
        </details>
        <details class="app-install-steps" data-install-platform="desktop">
          <summary data-i18n="install.desktopTitle">Desktop</summary>
          <ol>
            <li data-i18n="install.desktop1">Open this page in Chrome, Edge or a Chromium browser.</li>
            <li data-i18n="install.desktop2">Use the install icon in the address bar, or the browser menu Install app item.</li>
            <li data-i18n="install.desktop3">Confirm Install. You can keep using the site in a normal tab without installing.</li>
          </ol>
        </details>
      </div>
    </section>`;
}

function installSuggest() {
  return `
    <aside class="app-install-suggest" data-install-suggest hidden role="status">
      <div class="app-install-suggest-inner">
        <p data-i18n="install.suggestCopy">You can install CureSoulLife for quicker return visits. It is optional — everything works in the browser.</p>
        <div class="app-install-suggest-actions">
          <button type="button" class="app-btn" data-install-suggest-action data-i18n="install.btn">Install</button>
          <button type="button" class="app-btn app-btn-quiet" data-install-suggest-dismiss data-i18n="install.dismiss">Not now</button>
        </div>
      </div>
    </aside>`;
}

function splashMarkup(base) {
  return `
  <div class="app-splash" data-app-splash>
    <div class="app-splash-inner">
      <img class="app-splash-symbol" src="/assets/app/icon-192.png" width="72" height="72" alt="">
      <p class="app-splash-wordmark">CureSoulLife</p>
    </div>
  </div>`;
}

function pageBody(route, base) {
  switch (route.file) {
    case "index.html":
      return dashboardBody(base);
    case "practices/index.html":
      return `
    <p class="app-note"><a href="${base}practices/history/index.html" data-i18n="practiceHistory.open">Practice history</a></p>
    <section class="app-list app-practice-library" data-practice-library aria-labelledby="practice-list-title">
      <h2 id="practice-list-title" data-i18n="practices.library">Practice library</h2>
      <form class="app-library-filters" data-library-filters role="search" onsubmit="return false;">
        <div class="app-library-field app-library-search">
          <label for="library-search" data-i18n="practices.searchLabel">Search practices</label>
          <input id="library-search" type="search" autocomplete="off" spellcheck="false" data-i18n-placeholder="practices.searchPlaceholder" placeholder="Title, description or category">
        </div>
        <div class="app-library-field">
          <label for="library-category" data-i18n="practices.filterCategory">Category</label>
          <select id="library-category"><option value="" data-i18n="practices.filterAll">All</option></select>
        </div>
        <div class="app-library-field">
          <label for="library-length" data-i18n="practices.filterLength">Length</label>
          <select id="library-length">
            <option value="" data-i18n="practices.filterAll">All</option>
            <option value="under10" data-i18n="practices.lengthUnder10">Under 10 min</option>
            <option value="10to20" data-i18n="practices.length10to20">10–20 min</option>
            <option value="20plus" data-i18n="practices.length20plus">20+ min</option>
          </select>
        </div>
        <div class="app-library-field">
          <label for="library-difficulty" data-i18n="practices.filterDifficulty">Difficulty</label>
          <select id="library-difficulty">
            <option value="" data-i18n="practices.filterAll">All</option>
            <option value="beginner" data-i18n="practices.difficultyBeginner">Beginner</option>
            <option value="intermediate" data-i18n="practices.difficultyIntermediate">Intermediate</option>
            <option value="advanced" data-i18n="practices.difficultyAdvanced">Advanced</option>
          </select>
        </div>
        <div class="app-library-field">
          <label for="library-language" data-i18n="practices.filterLanguage">Language</label>
          <select id="library-language"><option value="" data-i18n="practices.filterAll">All</option></select>
        </div>
      </form>
      <p class="app-note" data-library-live role="status" aria-live="polite"></p>
      <p class="app-note" data-library-loading data-i18n="practices.loading">Loading practices…</p>
      <div class="app-panel" data-library-empty hidden><p data-i18n="practices.emptyPublished">No practices are published yet.</p></div>
      <div class="app-panel" data-library-filtered hidden>
        <p data-i18n="practices.noFilterResults">No practices match these filters.</p>
        <button type="button" class="app-btn" data-library-clear data-i18n="practices.clearFilters">Clear filters</button>
      </div>
      <div class="app-panel" data-library-error hidden>
        <p data-i18n="practices.loadError">The practice library could not load.</p>
        <button type="button" class="app-btn" data-library-retry data-i18n="practices.retry">Try again</button>
      </div>
      <div class="app-access-grid" data-library-grid hidden></div>
      <div class="visually-hidden" data-library-i18n aria-hidden="true">
        <span data-i18n="practices.filterAll">All</span>
        <span data-i18n="practices.lengthUnder10">Under 10 min</span>
        <span data-i18n="practices.length10to20">10–20 min</span>
        <span data-i18n="practices.length20plus">20+ min</span>
        <span data-i18n="practices.difficultyBeginner">Beginner</span>
        <span data-i18n="practices.difficultyIntermediate">Intermediate</span>
        <span data-i18n="practices.difficultyAdvanced">Advanced</span>
        <span data-i18n="practices.difficultyAny">Any level</span>
        <span data-i18n="practices.categoryAny">Category</span>
        <span data-i18n="practices.durationMinutes">{n} min</span>
        <span data-i18n="practices.durationUnknown">Duration not set</span>
        <span data-i18n="practices.continue">Continue</span>
        <span data-i18n="practices.progressLabel">Saved progress</span>
        <span data-i18n="practices.favourite">Favourite</span>
        <span data-i18n="practices.favourited">Favourited</span>
        <span data-i18n="practices.unfavourite">Remove from favourites</span>
        <span data-i18n="practices.emptyPublished">No practices are published yet.</span>
        <span data-i18n="practices.noFilterResults">No practices match these filters.</span>
        <span data-i18n="practices.resultsAnnounced">{n} practices shown.</span>
        <span data-i18n="practices.loadError">The practice library could not load.</span>
        <span data-i18n="contentLang.en">English</span>
        <span data-i18n="contentLang.hi">Hindi</span>
      </div>
    </section>`;
    case "practices/history/index.html":
      return `
    <div class="app-practice-history" data-practice-history>
      <p class="app-note" data-history-status role="status" aria-live="polite" data-i18n="practiceHistory.loading">Loading your practice history…</p>
      <div class="app-history-filters" role="group" data-i18n-aria="practiceHistory.filtersLabel" aria-label="History filters">
        <button type="button" class="app-btn app-btn-quiet is-active" data-history-filter="all" aria-pressed="true" data-i18n="practiceHistory.filterAll">All</button>
        <button type="button" class="app-btn app-btn-quiet" data-history-filter="in_progress" aria-pressed="false" data-i18n="practiceHistory.filterInProgress">In progress</button>
        <button type="button" class="app-btn app-btn-quiet" data-history-filter="completed" aria-pressed="false" data-i18n="practiceHistory.filterCompleted">Completed</button>
        <button type="button" class="app-btn app-btn-quiet" data-history-filter="saved" aria-pressed="false" data-i18n="practiceHistory.filterSaved">Saved</button>
      </div>
      <div class="app-panel" data-history-empty hidden>
        <p data-history-empty-copy data-i18n="practiceHistory.emptyAll">No practice history yet. Start a practice and it will appear here.</p>
      </div>
      <div class="app-panel" data-history-error hidden>
        <p data-i18n="practiceHistory.loadError">Your practice history could not load.</p>
        <button type="button" class="app-btn" data-history-retry data-i18n="practices.retry">Try again</button>
      </div>
      <ul class="app-history-list" data-history-list hidden></ul>
    </div>`;
    case "learn/index.html":
      return `
    <section class="app-list learn-pathways" data-learn-pathways hidden aria-labelledby="learn-pathways-title">
      <h2 id="learn-pathways-title" data-i18n="learn.pathways">Pathways</h2>
      <p class="app-note" data-i18n="learn.pathwaysNote">Short series of modules to follow in order.</p>
      <div class="app-access-grid learn-grid" data-learn-pathway-grid></div>
    </section>
    ${accessRulesNote()}
    <section class="app-list learn-library" data-learn-library aria-labelledby="learn-library-title">
      <h2 id="learn-library-title" data-i18n="learn.library">Learning library</h2>
      <p class="learn-count" data-learn-count hidden></p>
      <div class="learn-chips" role="group" data-learn-domains data-i18n-aria="learn.domainsLabel" aria-label="Knowledge domains">
        <button type="button" class="learn-chip" data-learn-domain="" aria-pressed="true" data-i18n="learn.domainAll">All</button>
      </div>
      <div class="learn-tabs" role="group" data-i18n-aria="learn.tabsLabel" aria-label="Show modules">
        <button type="button" class="learn-tab" data-learn-tab="all" aria-pressed="true" data-i18n="learn.tabAll">All</button>
        <button type="button" class="learn-tab" data-learn-tab="in_progress" aria-pressed="false" data-i18n="learn.tabInProgress">In progress</button>
        <button type="button" class="learn-tab" data-learn-tab="saved" aria-pressed="false" data-i18n="learn.tabSaved">Saved</button>
        <button type="button" class="learn-tab" data-learn-tab="completed" aria-pressed="false" data-i18n="learn.tabCompleted">Completed</button>
      </div>
      <form class="app-library-filters learn-filters" data-learn-filters role="search" onsubmit="return false;">
        <div class="app-library-field app-library-search">
          <label for="learn-search" data-i18n="learn.searchLabel">Search the library</label>
          <input id="learn-search" type="search" autocomplete="off" spellcheck="false" data-i18n-placeholder="learn.searchPlaceholder" placeholder="Title, summary or domain">
        </div>
        <div class="app-library-field">
          <label for="learn-language" data-i18n="learn.filterLanguage">Language</label>
          <select id="learn-language">
            <option value="" data-i18n="learn.filterAll">All</option>
            <option value="en" data-i18n="contentLang.en">English</option>
            <option value="hi" data-i18n="contentLang.hi">Hindi</option>
          </select>
        </div>
        <div class="app-library-field">
          <label for="learn-time" data-i18n="learn.filterTime">Time</label>
          <select id="learn-time">
            <option value="" data-i18n="learn.filterAll">All</option>
            <option value="under10" data-i18n="learn.timeUnder10">Under 10 min</option>
            <option value="10to20" data-i18n="learn.time10to20">10–20 min</option>
            <option value="over20" data-i18n="learn.timeOver20">Over 20 min</option>
          </select>
        </div>
      </form>
      <p class="app-note" data-learn-live role="status" aria-live="polite"></p>
      <p class="app-note" data-learn-loading data-i18n="learn.loading">Loading the library…</p>
      <div class="app-panel" data-learn-empty hidden>
        <p data-i18n="learn.preparing">The library is being prepared.</p>
        <p class="app-note" data-i18n="learn.preparingNote">Modules appear here when they are published.</p>
      </div>
      <div class="app-panel" data-learn-tab-empty hidden>
        <p data-learn-tab-empty-copy></p>
      </div>
      <div class="app-panel" data-learn-filtered hidden>
        <p data-i18n="learn.noFilterResults">No modules match these filters.</p>
        <button type="button" class="app-btn" data-learn-clear data-i18n="learn.clearFilters">Clear filters</button>
      </div>
      <div class="app-panel" data-learn-error hidden>
        <p data-i18n="learn.loadError">The learning library could not load.</p>
        <button type="button" class="app-btn" data-learn-retry data-i18n="learn.retry">Try again</button>
      </div>
      <div class="app-access-grid learn-grid" data-learn-grid hidden></div>
      <div class="visually-hidden" data-learn-i18n aria-hidden="true">
        <span data-i18n="learn.countLine">{x} of {n} available completed</span>
        <span data-i18n="learn.minutes">{n} min</span>
        <span data-i18n="learn.minutesUnknown">Time not set</span>
        <span data-i18n="learn.mediaNone">Reading</span>
        <span data-i18n="learn.mediaYoutube">Video</span>
        <span data-i18n="learn.mediaHosted">Audio or video</span>
        <span data-i18n="learn.progressNotStarted">Not started</span>
        <span data-i18n="learn.progressInProgress">In progress</span>
        <span data-i18n="learn.progressCompleted">Completed</span>
        <span data-i18n="learn.save">Save</span>
        <span data-i18n="learn.saved">Saved</span>
        <span data-i18n="learn.saveLabel">Save: {title}</span>
        <span data-i18n="learn.unsaveLabel">Remove from saved: {title}</span>
        <span data-i18n="learn.saveFailed">That change could not be saved. Please try again.</span>
        <span data-i18n="learn.emptyInProgress">Nothing in progress yet. Open a module to begin.</span>
        <span data-i18n="learn.emptySaved">No saved modules yet. Use Save on a module to keep it here.</span>
        <span data-i18n="learn.emptyCompleted">No completed modules yet.</span>
        <span data-i18n="learn.preparing">The library is being prepared.</span>
        <span data-i18n="learn.noFilterResults">No modules match these filters.</span>
        <span data-i18n="learn.resultsAnnounced">{n} modules shown.</span>
        <span data-i18n="learn.loadError">The learning library could not load.</span>
        <span data-i18n="learn.pathwayCount">{x} of {n} completed</span>
        <span data-i18n="contentLang.en">English</span>
        <span data-i18n="contentLang.hi">Hindi</span>
      </div>
    </section>`;
    case "learn/module/index.html":
      return `
    <article class="learn-module" data-learn-module aria-busy="true">
      <p class="learn-module-back"><a class="learn-module-link" href="/app/learn/" data-i18n="learnModule.back">Back to the learning library</a></p>
      <div data-module-loading>
        <h1 data-i18n="learnModule.heading">Learning module</h1>
        <p class="app-note" role="status" data-i18n="learnModule.loading">Loading the module…</p>
      </div>
      <div class="app-panel" data-module-not-found hidden>
        <h1 data-i18n="learnModule.notFoundTitle">This module is not available</h1>
        <p data-i18n="learnModule.notFound">It may not be published yet, or the address may be wrong.</p>
        <p><a class="app-btn" href="/app/learn/" data-i18n="learnModule.back">Back to the learning library</a></p>
      </div>
      <div class="app-panel" data-module-error hidden>
        <h1 data-i18n="learnModule.errorTitle">The module could not load</h1>
        <p data-i18n="learnModule.loadError">Please check your connection and try again.</p>
        <button type="button" class="app-btn" data-module-retry data-i18n="learnModule.retry">Try again</button>
      </div>
      <div class="learn-module-body" data-module-content hidden>
        <header class="learn-module-header">
          <p class="app-eyebrow" data-module-domain></p>
          <h1 data-module-title></h1>
          <p class="app-lede" data-module-summary></p>
          <p class="learn-module-partof" data-module-partof hidden><span data-i18n="learnModule.partOf">Part of:</span> <span data-module-partof-links></span></p>
          <ul class="learn-module-facts" data-module-facts></ul>
          <ul class="learn-module-types" data-module-types data-i18n-aria="learnModule.typesLabel" aria-label="Kind of knowledge"></ul>
          <p class="learn-module-note" data-module-perspective hidden data-i18n="learnModule.perspectiveNote">Parts of this module share a perspective (traditional wisdom, philosophy or the founder's view). It is offered for reflection and is not scientific proof.</p>
          <p class="learn-module-byline" data-module-byline></p>
          <p class="learn-module-note" data-i18n="learnModule.generalNote">This is general learning, not medical, psychological or financial advice.</p>
        </header>
        <section class="learn-module-section" data-module-media hidden aria-labelledby="module-media-title">
          <h2 id="module-media-title" data-i18n="learnModule.mediaTitle">Watch</h2>
          <div class="learn-module-video" data-module-video></div>
          <p><a class="learn-module-link" data-module-youtube-link href="https://www.youtube.com/" target="_blank" rel="noopener noreferrer" data-i18n="learnModule.openYoutube">Open on YouTube</a></p>
        </section>
        <section class="learn-module-section" data-module-lesson hidden aria-labelledby="module-lesson-title">
          <h2 id="module-lesson-title" data-i18n="learnModule.lessonTitle">Lesson</h2>
          <div class="learn-module-prose" data-module-written></div>
        </section>
        <section class="learn-module-section" data-module-insights hidden aria-labelledby="module-insights-title">
          <h2 id="module-insights-title" data-i18n="learnModule.insightsTitle">Key insights</h2>
          <ul class="learn-module-list" data-module-insight-list></ul>
        </section>
        <section class="learn-module-section" data-module-reflection hidden aria-labelledby="module-reflection-title">
          <h2 id="module-reflection-title" data-i18n="learnModule.reflectionTitle">Reflection</h2>
          <p class="learn-module-note" data-i18n="learnModule.reflectionPrivacy">Your answers stay on this device and are not saved.</p>
          <div class="learn-module-questions" data-module-questions></div>
          <div class="learn-module-actions">
            <button type="button" class="app-btn app-btn-quiet" data-module-print data-i18n="learnModule.print">Print</button>
            <button type="button" class="app-btn app-btn-quiet" data-module-copy data-i18n="learnModule.copy">Copy</button>
          </div>
          <p class="app-note" role="status" aria-live="polite" data-module-reflection-status></p>
        </section>
        <section class="learn-module-section" data-module-action hidden aria-labelledby="module-action-title">
          <h2 id="module-action-title" data-i18n="learnModule.actionTitle">Daily action</h2>
          <p data-module-daily-action></p>
        </section>
        <section class="learn-module-section" data-module-references hidden aria-labelledby="module-references-title">
          <h2 id="module-references-title" data-i18n="learnModule.referencesTitle">References</h2>
          <ol class="learn-module-list" data-module-reference-list></ol>
        </section>
        <section class="learn-module-section" data-module-practices hidden aria-labelledby="module-practices-title">
          <h2 id="module-practices-title" data-i18n="learnModule.practicesTitle">Related practice</h2>
          <ul class="learn-module-links" data-module-practice-list></ul>
        </section>
        <section class="learn-module-section" data-module-related hidden aria-labelledby="module-related-title">
          <h2 id="module-related-title" data-i18n="learnModule.relatedTitle">Related modules</h2>
          <ul class="learn-module-links" data-module-related-list></ul>
        </section>
        <nav class="learn-module-nav" data-module-nav hidden data-i18n-aria="learnModule.navLabel" aria-label="Previous and next module">
          <a class="learn-module-link" data-module-prev hidden href="/app/learn/"></a>
          <a class="learn-module-link" data-module-next hidden href="/app/learn/"></a>
        </nav>
        <section class="learn-module-section learn-module-member" aria-labelledby="module-member-title">
          <h2 id="module-member-title" data-i18n="learnModule.memberTitle">Your progress</h2>
          <p data-module-progress-line></p>
          <div class="learn-module-actions">
            <button type="button" class="app-btn app-btn-quiet learn-save" data-module-save aria-pressed="false"></button>
            <button type="button" class="app-btn" data-module-complete aria-pressed="false"></button>
          </div>
          <p class="app-note" role="status" aria-live="polite" data-module-status></p>
        </section>
      </div>
      <div class="visually-hidden" data-learn-i18n aria-hidden="true">
        <span data-i18n="learn.minutes">{n} min</span>
        <span data-i18n="learn.minutesUnknown">Time not set</span>
        <span data-i18n="learn.progressNotStarted">Not started</span>
        <span data-i18n="learn.progressInProgress">In progress</span>
        <span data-i18n="learn.progressCompleted">Completed</span>
        <span data-i18n="learn.save">Save</span>
        <span data-i18n="learn.saved">Saved</span>
        <span data-i18n="learn.saveFailed">That change could not be saved. Please try again.</span>
        <span data-i18n="contentLang.en">English</span>
        <span data-i18n="contentLang.hi">Hindi</span>
        <span data-i18n="learnModule.moduleCode">Module {code}</span>
        <span data-i18n="learnModule.languageLine">Language: {language}</span>
        <span data-i18n="learnModule.byAuthor">Written by {name}</span>
        <span data-i18n="learnModule.byReviewer">Reviewed by {name}</span>
        <span data-i18n="learnModule.byExpert">Expert review: {name} ({type})</span>
        <span data-i18n="learnModule.byExpertNoType">Expert review: {name}</span>
        <span data-i18n="learnModule.lastReviewed">Last reviewed {date}</span>
        <span data-i18n="learnModule.expert.psychology">psychology</span>
        <span data-i18n="learnModule.expert.medical">medical</span>
        <span data-i18n="learnModule.expert.financial">financial</span>
        <span data-i18n="learnModule.expert.yoga">yoga</span>
        <span data-i18n="learnModule.expert.ayurveda">ayurveda</span>
        <span data-i18n="learnModule.expert.other">other</span>
        <span data-i18n="learnModule.type.established_science">Established science</span>
        <span data-i18n="learnModule.type.emerging_research">Emerging research</span>
        <span data-i18n="learnModule.type.ancient_wisdom">Ancient wisdom</span>
        <span data-i18n="learnModule.type.philosophical_interpretation">Philosophical interpretation</span>
        <span data-i18n="learnModule.type.founder_perspective">Founder perspective</span>
        <span data-i18n="learnModule.type.expert_experience">Expert experience</span>
        <span data-i18n="learnModule.type.practical_exercise">Practical exercise</span>
        <span data-i18n="learnModule.videoTitle">Video: {title}</span>
        <span data-i18n="learnModule.printHeading">Reflection notes: {title}</span>
        <span data-i18n="learnModule.copied">Copied. Your answers are still only on this device.</span>
        <span data-i18n="learnModule.copyUnavailable">Copy is not available here. Select the text and copy it yourself.</span>
        <span data-i18n="learnModule.nothingToCopy">There are no answers to copy yet.</span>
        <span data-i18n="learnModule.markCompleted">Mark as completed</span>
        <span data-i18n="learnModule.markNotCompleted">Mark as not completed</span>
        <span data-i18n="learnModule.completedLine">You marked this module as completed.</span>
        <span data-i18n="learnModule.notCompletedLine">This module is not marked as completed.</span>
        <span data-i18n="learnModule.completedNow">Marked as completed.</span>
        <span data-i18n="learnModule.notCompletedNow">Marked as not completed.</span>
        <span data-i18n="learnModule.savedNow">Saved to your library.</span>
        <span data-i18n="learnModule.unsavedNow">Removed from saved.</span>
        <span data-i18n="learnModule.actionFailed">That change could not be saved. Please try again.</span>
        <span data-i18n="learnModule.previous">Previous: {title}</span>
        <span data-i18n="learnModule.next">Next: {title}</span>
      </div>
      <div class="learn-print-sheet" data-module-print-sheet hidden></div>
    </article>`;
    case "learn/pathway/index.html":
      return `
    <article class="learn-module learn-pathway" data-learn-pathway aria-busy="true">
      <p class="learn-module-back"><a class="learn-module-link" href="/app/learn/" data-i18n="learnPathway.back">Back to the learning library</a></p>
      <div data-pathway-loading>
        <h1 data-i18n="learnPathway.heading">Learning pathway</h1>
        <p class="app-note" role="status" data-i18n="learnPathway.loading">Loading the pathway…</p>
      </div>
      <div class="app-panel" data-pathway-not-found hidden>
        <h1 data-i18n="learnPathway.notFoundTitle">This pathway is not available</h1>
        <p data-i18n="learnPathway.notFound">It may not be published yet, or the address may be wrong.</p>
        <p><a class="app-btn" href="/app/learn/" data-i18n="learnPathway.back">Back to the learning library</a></p>
      </div>
      <div class="app-panel" data-pathway-error hidden>
        <h1 data-i18n="learnPathway.errorTitle">The pathway could not load</h1>
        <p data-i18n="learnPathway.loadError">Please check your connection and try again.</p>
        <button type="button" class="app-btn" data-pathway-retry data-i18n="learnPathway.retry">Try again</button>
      </div>
      <div class="learn-module-body" data-pathway-content hidden>
        <header class="learn-module-header">
          <p class="app-eyebrow" data-i18n="learnPathway.eyebrow">Pathway</p>
          <h1 data-pathway-title></h1>
          <p class="app-lede" data-pathway-summary></p>
          <div class="learn-pathway-progress">
            <p id="pathway-progress-line" data-pathway-progress-line></p>
            <progress class="learn-pathway-bar" data-pathway-progress max="1" value="0" aria-labelledby="pathway-progress-line"></progress>
          </div>
          <p class="learn-pathway-continue" data-pathway-continue-wrap hidden><a class="app-btn" data-pathway-continue href="/app/learn/"></a></p>
          <p class="app-note" data-pathway-done hidden data-i18n="learnPathway.allDone">You have completed every module in this pathway.</p>
          <p class="learn-module-note" data-i18n="learnModule.generalNote">This is general learning, not medical, psychological or financial advice.</p>
        </header>
        <section class="learn-module-section" aria-labelledby="pathway-modules-title">
          <h2 id="pathway-modules-title" data-i18n="learnPathway.modulesTitle">Modules in this pathway</h2>
          <ol class="learn-pathway-list" data-pathway-list></ol>
        </section>
      </div>
      <div class="visually-hidden" data-learn-i18n aria-hidden="true">
        <span data-i18n="learn.minutes">{n} min</span>
        <span data-i18n="learn.minutesUnknown">Time not set</span>
        <span data-i18n="learn.progressNotStarted">Not started</span>
        <span data-i18n="learn.progressInProgress">In progress</span>
        <span data-i18n="learn.progressCompleted">Completed</span>
        <span data-i18n="contentLang.en">English</span>
        <span data-i18n="contentLang.hi">Hindi</span>
        <span data-i18n="learnPathway.progressLine">{x} of {n} completed</span>
        <span data-i18n="learnPathway.continue">Continue: {title}</span>
        <span data-i18n="learnPathway.step">Step {n}</span>
      </div>
    </article>`;
    case "assessment/index.html":
      return `
    ${accessRulesNote()}
    <section class="checkin-flow" data-checkin-flow aria-labelledby="checkin-flow-title">
      <p class="checkin-soon-pill"><span class="app-pill app-pill-soon" data-i18n="common.comingSoon">Coming Soon</span></p>
      <h2 id="checkin-flow-title" data-i18n="checkin.heading">Life Reset Check-in</h2>
      <p class="checkin-medical" data-i18n="checkin.medicalNote">This is a self-reflection tool. It is not a medical or diagnostic assessment.</p>
      <p class="checkin-status" data-checkin-status role="status" aria-live="polite"></p>

      <div class="checkin-intro" data-checkin-intro>
        <p data-i18n="checkin.introCopy">Think about the last 14 days and answer based on what actually happened. You can go back, skip a question, or choose Not applicable. Answers are saved privately on the server so you can refresh and continue.</p>
        <button type="button" class="app-btn checkin-start" data-checkin-start data-i18n="checkin.start">Continue check-in</button>
        <p class="checkin-soon-note" data-i18n="checkin.soonNote">Home still shows Coming Soon until the full flow is confirmed. No scores are shown while you answer.</p>
      </div>

      <div class="checkin-completed" data-checkin-completed hidden>
        <h3 data-i18n="checkin.completedTitle">Check-in complete</h3>
        <p data-checkin-completed-copy>You completed this check-in.</p>
        <div class="checkin-completed-actions">
          <a class="app-btn" data-checkin-view-result href="#">View your result</a>
          <a class="app-btn app-btn-quiet" href="/app/assessment/history/">Check-in history</a>
          <button type="button" class="app-btn app-btn-quiet" data-checkin-start-new data-i18n="checkin.startNew">Start a new check-in</button>
        </div>
        <p class="checkin-status" data-checkin-retake-msg role="status" aria-live="polite"></p>
      </div>

      <div class="checkin-panel" data-checkin-panel hidden>
        <div class="checkin-progress-wrap" aria-hidden="false">
          <div class="checkin-progress-track">
            <div class="checkin-progress-bar" data-checkin-progress role="progressbar" aria-valuemin="1" aria-valuemax="33" aria-valuenow="1"></div>
          </div>
          <p class="checkin-progress-label" data-checkin-progress-label>Question 1 of 33</p>
        </div>
        <p class="checkin-domain" data-checkin-domain></p>
        <p class="checkin-helper" data-checkin-helper></p>
        <h3 class="checkin-prompt" data-checkin-prompt></h3>
        <div class="checkin-options" data-checkin-options role="group" aria-label="Answer options"></div>
        <div class="checkin-nav">
          <button type="button" class="app-btn app-btn-quiet" data-checkin-back data-i18n="checkin.back">Back</button>
          <button type="button" class="app-btn app-btn-quiet" data-checkin-skip data-i18n="checkin.skip">Skip</button>
        </div>
        <p class="checkin-start-over-wrap">
          <button type="button" class="checkin-start-over-link" data-checkin-start-over>Start over</button>
        </p>
      </div>

      <div class="checkin-done" data-checkin-done hidden tabindex="-1">
        <h3 data-i18n="checkin.doneTitle">Questions complete</h3>
        <p data-i18n="checkin.doneCopy">Preparing your free result…</p>
      </div>
    </section>`;
    case "assessment/result/index.html":
      return `
    <p class="checkin-status" data-result-status role="status" aria-live="polite">Loading your result…</p>
    <section class="checkin-result" data-checkin-result hidden aria-labelledby="checkin-result-title">
      <h2 id="checkin-result-title">Your six life areas</h2>
      <p class="checkin-result-caption" data-result-caption></p>
      <div class="checkin-result-domains" data-result-domains></div>

      <section class="checkin-result-block" aria-labelledby="checkin-obs-title">
        <h2 id="checkin-obs-title">Observations</h2>
        <div data-result-observations></div>
      </section>

      <section class="checkin-result-block checkin-learn" data-result-learn hidden aria-labelledby="checkin-learn-title">
        <h2 id="checkin-learn-title" data-i18n="checkinLearn.title">Learn more about this area</h2>
        <p class="checkin-learn-because" data-result-learn-because></p>
        <ul class="checkin-learn-list" data-result-learn-list></ul>
        <p class="app-note" data-i18n="checkinLearn.note">Optional learning modules. They are not a diagnosis or medical advice.</p>
        <div hidden data-result-learn-i18n>
          <span data-i18n="checkinLearn.because">Because you looked at: {area}</span>
          <span data-i18n="checkinLearn.area.thinking">Thinking Patterns</span>
          <span data-i18n="checkinLearn.area.emotional">Emotional Patterns</span>
          <span data-i18n="checkinLearn.area.rest">Rest and Energy</span>
          <span data-i18n="checkinLearn.area.relationships">Relationships and Personal Boundaries</span>
          <span data-i18n="checkinLearn.area.intention">Intention to Action</span>
          <span data-i18n="checkinLearn.area.decisions">Decisions and Direction</span>
          <span data-i18n="learn.minutes">{n} min</span>
          <span data-i18n="contentLang.en">English</span>
          <span data-i18n="contentLang.hi">Hindi</span>
        </div>
      </section>

      <section class="checkin-result-block" aria-labelledby="checkin-res-title">
        <h2 id="checkin-res-title">Suggested free practices</h2>
        <div data-result-resources></div>
      </section>

      <aside class="checkin-result-safety" data-result-safety role="note"></aside>

      <section class="checkin-result-block" data-result-report></section>

      <section class="checkin-result-block" data-result-save>
        <h2 class="visually-hidden">Save your result</h2>
      </section>

      <p class="checkin-result-actions">
        <a class="app-btn" data-result-continue href="/app/">Continue with free journey</a>
        <a class="app-btn app-btn-quiet" href="/app/assessment/history/">Check-in history</a>
      </p>
    </section>`;
    case "experts/index.html":
      return `
    ${accessRulesNote()}
    <section class="app-list" aria-labelledby="experts-template-title">
      <h2 id="experts-template-title" data-i18n="experts.pathways">Guidance pathways</h2>
      <div class="app-access-grid">
        ${accessCard({ title: "Yoga & Wellness Guidance", titleKey: "experts.yoga", copy: "Free initial guidance when experts are verified.", copyKey: "experts.yogaCopy", kind: "soon", cta: "Request Coming Soon", ctaKey: "experts.requestSoon", spokenLangs: ["en", "hi"] })}
        ${accessCard({ title: "Ayurveda & Lifestyle Guidance", titleKey: "experts.ayurveda", copy: "Free initial guidance when experts are verified.", copyKey: "experts.ayurvedaCopy", kind: "soon", cta: "Request Coming Soon", ctaKey: "experts.requestSoon", spokenLangs: ["en", "hi"] })}
      </div>
      <div class="app-desktop-only">
        <section class="app-panel" aria-labelledby="expert-empty-title">
          <h2 id="expert-empty-title" data-i18n="experts.emptyTitle">Expert Guidance</h2>
          <div class="app-empty" role="status"><p data-i18n="experts.empty">No expert profiles or bookings are published in this shell.</p></div>
        </section>
      </div>
    </section>`;
    case "academy/index.html":
      return `
    ${accessRulesNote()}
    <section class="app-list" aria-labelledby="academy-template-title">
      <h2 id="academy-template-title" data-i18n="academy.templates">Course templates</h2>
      <div class="app-access-grid">
        ${accessCard({
          title: "Human Operating System™ Foundation",
          titleKey: "academy.hos",
          copy: "Proposed course. Details and total fee appear before any payment.",
          copyKey: "academy.hosCopy",
          kind: "paid",
          fee: "Not published",
          facts: [
            { key: "academy.factSyllabus", text: "Syllabus: Not published" },
            { key: "academy.factEnrolment", text: "Enrolment: Closed" }
          ],
          cta: "View details",
          ctaKey: "common.viewDetails",
          contentLangs: ["en"]
        })}
        ${accessCard({
          title: "Owned course example",
          titleKey: "academy.ownedExample",
          copy: "When a course is owned, the primary action is Continue Learning — not payment.",
          copyKey: "academy.ownedCopy",
          kind: "owned",
          cta: "Continue Learning",
          ctaKey: "common.continueLearning",
          facts: [
            { key: "academy.factOwned", text: "Access: Owned" },
            { key: "academy.factPayHidden", text: "Payment screen: Hidden" }
          ],
          contentLangs: ["en", "hi"]
        })}
        ${accessCard({
          title: "Free orientation reading",
          titleKey: "academy.freeOrient",
          copy: "Free Academy orientation never shows a payment screen.",
          copyKey: "academy.freeOrientCopy",
          kind: "soon",
          cta: "Read Coming Soon",
          ctaKey: "learn.readSoon",
          contentLangs: ["en"]
        })}
      </div>
    </section>`;
    case "mentorship/index.html":
      return `
    ${accessRulesNote()}
    <section class="app-list" aria-labelledby="mentorship-template-title">
      <h2 id="mentorship-template-title" data-i18n="mentorship.template">Mentorship template</h2>
      <div class="app-access-grid">
        ${accessCard({
          title: "Personal Mentorship with Sarvesh Mishra",
          titleKey: "mentorship.cardTitle",
          copy: "Enquiry-based. If a fee is published later, details and total fee appear before payment.",
          copyKey: "mentorship.cardCopy",
          kind: "paid",
          fee: "Not published",
          facts: [
            { key: "mentorship.factEnrolment", text: "Enrolment: Closed" },
            { key: "mentorship.factBuying", text: "Buying: Never compulsory" }
          ],
          cta: "View details",
          ctaKey: "common.viewDetails",
          spokenLangs: ["en", "hi"]
        })}
      </div>
    </section>`;
    case "programs/index.html":
      return `
    ${accessRulesNote()}
    <section class="app-list" aria-labelledby="programs-template-title">
      <h2 id="programs-template-title" data-i18n="programs.templates">Program templates</h2>
      <div class="app-access-grid">
        ${accessCard({
          title: "Life Reset 7",
          titleKey: "programs.lifeReset7",
          copy: "7-day online guided experience. Registration is closed.",
          copyKey: "programs.lifeReset7Copy",
          kind: "paid",
          fee: "Not published",
          facts: [
            { key: "programs.factClosed", text: "Availability: Closed" },
            { key: "programs.factBuying", text: "Buying: Never compulsory" }
          ],
          cta: "View details",
          ctaKey: "common.viewDetails",
          contentLangs: ["en"]
        })}
        ${accessCard({
          title: "Owned program example",
          titleKey: "programs.ownedExample",
          copy: "When a program is owned, the primary action is Access Program.",
          copyKey: "programs.ownedCopy",
          kind: "owned",
          cta: "Access Program",
          ctaKey: "common.accessProgram",
          facts: [
            { key: "academy.factOwned", text: "Access: Owned" },
            { key: "academy.factPayHidden", text: "Payment screen: Hidden" }
          ],
          contentLangs: ["en", "hi"]
        })}
        ${accessCard({
          title: "Inner Balance & Transformation",
          titleKey: "programs.inner",
          copy: "9-day online program. Details and fee before any payment.",
          copyKey: "programs.innerCopy",
          kind: "paid",
          fee: "Not published",
          cta: "View details",
          ctaKey: "common.viewDetails",
          contentLangs: ["en"]
        })}
      </div>
    </section>`;
    case "membership/index.html":
      return `
    ${accessRulesNote()}
    <section class="app-list" aria-labelledby="membership-template-title">
      <h2 id="membership-template-title" data-i18n="membership.template">Membership template</h2>
      <div class="app-access-grid">
        ${accessCard({
          title: "CureSoulLife Daily — Free",
          titleKey: "membership.freeTitle",
          copy: "Free membership for browsing and free tools when accounts open. It never becomes paid automatically.",
          copyKey: "membership.freeCopy",
          kind: "membership",
          facts: [
            { key: "membership.factPrice", text: "Price: Free" },
            { key: "membership.factAuto", text: "Auto-upgrade: Never" },
            { key: "membership.factBuying", text: "Buying: Never compulsory" }
          ],
          cta: "Stay on Free",
          ctaKey: "membership.stayFree"
        })}
        ${accessCard({
          title: "Optional paid tier (template)",
          titleKey: "membership.paidTitle",
          copy: "If a paid tier is published later, details and total fee appear before payment. Free members are not moved automatically.",
          copyKey: "membership.paidCopy",
          kind: "paid",
          fee: "Not published",
          cta: "View details",
          ctaKey: "common.viewDetails"
        })}
      </div>
    </section>`;
    case "progress/index.html":
      return `
    <div class="app-progress" data-progress-page>
      <p class="app-note" data-progress-status role="status" data-i18n="progress.loading">Loading your progress…</p>
      <p class="app-note" data-progress-note data-i18n="progress.privateNote">Private to you. No health score and no public leaderboard.</p>
      <p class="app-note"><span data-i18n="progress.completionLabel">Completion threshold</span>: <strong data-completion-percent>90%</strong> <span data-i18n="progress.completionHint">of real playback</span></p>
      <div class="app-progress-ranges" role="group" data-i18n-aria="progress.rangesLabel" aria-label="Progress range">
        <button type="button" class="app-btn app-btn-quiet is-active" data-progress-range="7d" aria-pressed="true" data-i18n="progress.range7d">7 days</button>
        <button type="button" class="app-btn app-btn-quiet" data-progress-range="30d" aria-pressed="false" data-i18n="progress.range30d">30 days</button>
        <button type="button" class="app-btn app-btn-quiet" data-progress-range="all" aria-pressed="false" data-i18n="progress.rangeAll">All time</button>
      </div>
      <section class="app-dash-grid app-progress-metrics" aria-labelledby="progress-metrics-title">
        <h2 id="progress-metrics-title" class="visually-hidden" data-i18n="progress.metrics">Progress metrics</h2>
        <article class="app-dash-card"><h3 data-i18n="progress.activeDays">Active days</h3><p class="app-progress-metric" data-metric-active-days>0</p></article>
        <article class="app-dash-card"><h3 data-i18n="progress.practiceMinutes">Practice minutes</h3><p class="app-progress-metric" data-metric-practice-minutes>0</p></article>
        <article class="app-dash-card"><h3 data-i18n="progress.completedPractices">Completed practices</h3><p class="app-progress-metric" data-metric-completed-practices>0</p></article>
        <article class="app-dash-card"><h3 data-i18n="progress.learningModules">Modules completed</h3><p class="app-progress-metric" data-metric-learning-modules>0</p></article>
        <article class="app-dash-card"><h3 data-i18n="progress.checkIns">Check-ins</h3><p class="app-progress-metric" data-metric-check-ins>0</p></article>
      </section>
      <section class="app-panel app-progress-modules" data-progress-modules hidden aria-labelledby="progress-modules-title">
        <h2 id="progress-modules-title" data-i18n="progress.modulesTitle">Learning modules</h2>
        <p class="app-progress-modules-line" data-progress-modules-line></p>
        <span class="app-home-progress app-progress-bar" aria-hidden="true"><i data-progress-modules-bar></i></span>
        <p class="app-note" data-i18n="progress.modulesNote">Counts the published modules you marked as completed.</p>
        <div class="app-card-actions">
          <a class="app-btn app-btn-quiet" href="/app/learn/" data-i18n="progress.openLibrary">Open the library</a>
        </div>
      </section>
      <section class="app-panel" aria-labelledby="progress-history-title">
        <h2 id="progress-history-title" data-i18n="practices.history">Practice History</h2>
        <div data-progress-history></div>
      </section>
      <section class="app-panel" aria-labelledby="progress-learning-history-title">
        <h2 id="progress-learning-history-title" data-i18n="progress.learningHistory">Learning history</h2>
        <div data-progress-learning-history></div>
      </section>
      <section class="app-panel" aria-labelledby="progress-recent-title">
        <h2 id="progress-recent-title" data-i18n="practices.recentlyViewed">Recently Viewed</h2>
        <div data-progress-recent></div>
      </section>
      <section class="app-panel" aria-labelledby="progress-saved-title">
        <h2 id="progress-saved-title" data-i18n="practices.saved">Saved</h2>
        <p class="app-note" role="status" aria-live="polite" data-progress-saved-status></p>
        <div data-progress-saved></div>
      </section>
      <div hidden data-progress-i18n>
        <span data-i18n="progress.modulesLine">{done} of {total} modules completed</span>
        <span data-i18n="progress.opened">Opened</span>
        <span data-i18n="progress.completedLabel">Completed</span>
        <span data-i18n="progress.noLearningHistory">No learning history yet. Modules you open or complete appear here.</span>
        <span data-i18n="progress.unavailable">No longer available</span>
        <span data-i18n="progress.remove">Remove</span>
        <span data-i18n="progress.removeLabel">Remove {title} from saved</span>
        <span data-i18n="progress.removeUnavailableLabel">Remove this unavailable item from saved</span>
        <span data-i18n="progress.removed">Removed from saved.</span>
        <span data-i18n="progress.removeFailed">That could not be removed. Please try again.</span>
        <span data-i18n="learn.minutes">{n} min</span>
        <span data-i18n="learn.progressNotStarted">Not started</span>
        <span data-i18n="learn.progressInProgress">In progress</span>
        <span data-i18n="learn.progressCompleted">Completed</span>
        <span data-i18n="contentLang.en">English</span>
        <span data-i18n="contentLang.hi">Hindi</span>
      </div>
    </div>`;
    case "payments/index.html":
      return `
    ${accessRulesNote()}
    <section class="app-panel" aria-labelledby="payments-empty-title">
      <h2 id="payments-empty-title" data-i18n="payments.history">Payment history</h2>
      <div class="app-empty" role="status">
        <p data-i18n="payments.empty">No payments yet.</p>
        <p class="app-note" data-i18n="payments.emptyNote">Free content never appears here. Paid items only after details and total fee are shown.</p>
      </div>
    </section>
    <section class="app-list" aria-labelledby="payment-template-title">
      <h2 id="payment-template-title" data-i18n="payments.template">Paid item template</h2>
      <div class="app-access-grid">
        ${accessCard({
          title: "Example paid item",
          titleKey: "payments.example",
          copy: "Template only. Shows details and total fee before any payment action.",
          copyKey: "payments.exampleCopy",
          kind: "paid",
          fee: "Not published",
          facts: [
            { key: "payments.factStatus", text: "Status: Coming Soon" },
            { key: "payments.factBuying", text: "Buying: Never compulsory" }
          ],
          cta: "View details",
          ctaKey: "common.viewDetails"
        })}
      </div>
    </section>`;
    case "account/index.html":
      return `
    <div class="app-account" data-account-root>
      <div class="app-account-gate" data-account-signed-out>
        <p class="app-note" data-i18n="account.signedOutNote">Sign in to view your private account. This page is not a public profile.</p>
        <div class="app-access-actions">
          <a class="app-btn" href="${base}login/index.html" data-account-login data-i18n="account.signIn">Sign in</a>
          <a class="app-btn app-btn-quiet" href="${base}register/index.html" data-account-register data-i18n="account.joinFree">Create Your Free Account</a>
        </div>
      </div>
      <div data-account-signed-in hidden>
        <div class="app-account-identity" aria-labelledby="account-identity-title">
          <h2 id="account-identity-title" class="visually-hidden" data-i18n="account.identityTitle">Account identity</h2>
          <p class="app-account-name" data-account-name>—</p>
          <dl class="app-account-meta">
            <div><dt data-i18n="account.memberType">Member type</dt><dd data-account-member-type>—</dd></div>
            <div><dt data-i18n="account.memberId">Member ID</dt><dd data-account-member-id>—</dd></div>
          </dl>
          <p class="app-note" data-i18n="account.privateNote">Private account only — not a public profile.</p>
          <div class="app-access-actions app-account-logout-row">
            <button type="button" class="app-btn app-btn-quiet" data-account-logout data-i18n="account.signOut">Sign out</button>
          </div>
        </div>
        <div class="app-account-tabs" role="tablist" aria-label="Account sections">
          <button type="button" class="app-account-tab is-active" role="tab" aria-selected="true" tabindex="0" data-account-tab="overview" data-i18n="account.tabOverview">Overview</button>
          <button type="button" class="app-account-tab" role="tab" aria-selected="false" tabindex="-1" data-account-tab="activity" data-i18n="account.tabActivity">Activity</button>
          <button type="button" class="app-account-tab" role="tab" aria-selected="false" tabindex="-1" data-account-tab="settings" data-i18n="account.tabSettings">Settings</button>
        </div>
        <section class="app-account-panel" role="tabpanel" data-account-panel="overview" aria-labelledby="account-overview-title">
          <h2 id="account-overview-title" class="visually-hidden" data-i18n="account.tabOverview">Overview</h2>
          <section class="app-account-section" aria-labelledby="account-personal-title">
            <div class="app-account-section-head">
              <h3 id="account-personal-title" data-i18n="account.personalTitle">Personal Information</h3>
              <button type="button" class="app-btn app-btn-quiet" data-account-edit data-i18n="account.editProfile">Edit profile</button>
            </div>
            <div data-account-profile-view>
              <dl class="app-account-fields">
                <div><dt data-i18n="account.fieldName">Name</dt><dd data-profile-view-name>—</dd></div>
                <div><dt data-i18n="account.fieldAge">Age group</dt><dd data-profile-view-age>—</dd></div>
                <div><dt data-i18n="account.fieldGender">Gender</dt><dd data-profile-view-gender>—</dd></div>
                <div><dt data-i18n="account.fieldCity">City</dt><dd data-profile-view-city>—</dd></div>
                <div><dt data-i18n="account.fieldLocale">Language preference</dt><dd data-profile-view-locale>—</dd></div>
              </dl>
              <p class="app-note" data-i18n="account.optionalDemo">Age group and gender are optional.</p>
            </div>
            <div data-account-profile-edit hidden>
              <form class="app-account-form" data-account-profile-form novalidate>
                <div class="field">
                  <label for="account-display-name" data-i18n="account.fieldName">Name</label>
                  <input id="account-display-name" name="display_name" type="text" maxlength="120" autocomplete="name">
                </div>
                <div class="field">
                  <label for="account-age-group" data-i18n="account.fieldAge">Age group</label>
                  <select id="account-age-group" name="age_group">
                    <option value="" data-i18n="account.optionalBlank">Prefer not to say / leave blank</option>
                    <option value="18-24">18–24</option>
                    <option value="25-34">25–34</option>
                    <option value="35-44">35–44</option>
                    <option value="45-54">45–54</option>
                    <option value="55-64">55–64</option>
                    <option value="65-plus">65+</option>
                    <option value="prefer_not_to_say">Prefer not to say</option>
                  </select>
                </div>
                <div class="field">
                  <label for="account-gender" data-i18n="account.fieldGender">Gender</label>
                  <select id="account-gender" name="gender">
                    <option value="" data-i18n="account.optionalBlank">Prefer not to say / leave blank</option>
                    <option value="woman">Woman</option>
                    <option value="man">Man</option>
                    <option value="non_binary">Non-binary</option>
                    <option value="self_describe">Prefer to self-describe</option>
                    <option value="prefer_not_to_say">Prefer not to say</option>
                  </select>
                </div>
                <div class="field">
                  <label for="account-city" data-i18n="account.fieldCity">City</label>
                  <input id="account-city" name="city" type="text" maxlength="80" autocomplete="address-level2">
                </div>
                <div class="app-access-actions">
                  <button type="submit" class="app-btn" data-i18n="account.saveProfile">Save profile</button>
                  <button type="button" class="app-btn app-btn-quiet" data-account-cancel data-i18n="account.cancelEdit">Cancel</button>
                </div>
                <p class="app-note" data-account-profile-status hidden></p>
              </form>
            </div>
          </section>
          <section class="app-account-section" aria-labelledby="account-assessments-title">
            <h3 id="account-assessments-title" data-i18n="account.assessmentsTitle">Assessments</h3>
            <div class="app-empty" role="status"><p data-i18n="account.assessmentsEmpty">No saved assessment results yet. Life Reset Check-in answers are not stored unless you choose to attach a result after registration.</p></div>
          </section>
          <section class="app-account-section" aria-labelledby="account-appointments-title">
            <h3 id="account-appointments-title" data-i18n="account.appointmentsTitle">Appointments</h3>
            <div class="app-empty" role="status"><p data-i18n="account.appointmentsEmpty">No appointments yet. Booking is not open in this shell.</p></div>
          </section>
          <section class="app-account-section" aria-labelledby="account-courses-title">
            <h3 id="account-courses-title" data-i18n="account.coursesTitle">Courses</h3>
            <div class="app-empty" role="status"><p data-i18n="account.coursesEmpty">No course enrolments yet. Academy courses appear here when owned.</p></div>
            <p class="app-note"><a href="${base}academy/index.html" data-i18n="account.browseAcademy">Browse Academy</a></p>
          </section>
          <section class="app-account-section" aria-labelledby="account-programs-title">
            <h3 id="account-programs-title" data-i18n="account.programsTitle">Programs</h3>
            <div class="app-empty" role="status"><p data-i18n="account.programsEmpty">No program enrolments yet.</p></div>
            <p class="app-note"><a href="${base}programs/index.html" data-i18n="account.browsePrograms">Browse Programs</a></p>
          </section>
          <section class="app-account-section" aria-labelledby="account-membership-title">
            <h3 id="account-membership-title" data-i18n="account.membershipTitle">Membership</h3>
            <div class="app-empty" role="status"><p data-i18n="account.membershipEmpty">Free membership is active for browsing and free tools. Paid tiers, if any, will show fees clearly first and never convert automatically.</p></div>
            <p class="app-note"><a href="${base}membership/index.html" data-i18n="account.viewMembership">View membership</a></p>
          </section>
          <section class="app-account-section" aria-labelledby="account-payments-title">
            <h3 id="account-payments-title" data-i18n="account.paymentsTitle">Payments &amp; Invoices</h3>
            <div class="app-empty" role="status"><p data-i18n="account.paymentsEmpty">No payments or invoices yet. Free content never appears here.</p></div>
            <p class="app-note"><a href="${base}payments/index.html" data-i18n="account.viewPayments">Open payments</a></p>
          </section>
        </section>
        <section class="app-account-panel" role="tabpanel" data-account-panel="activity" hidden aria-labelledby="account-activity-title">
          <h2 id="account-activity-title" data-i18n="account.tabActivity">Activity</h2>
          <dl class="app-account-fields">
            <div><dt data-i18n="account.createdAt">Account created</dt><dd data-account-created>—</dd></div>
            <div><dt data-i18n="account.lastLogin">Last login</dt><dd data-account-last-login>—</dd></div>
            <div><dt data-i18n="account.status">Status</dt><dd data-account-status>—</dd></div>
            <div><dt data-i18n="account.regSource">Registration source</dt><dd data-account-reg-source>—</dd></div>
          </dl>
          <p class="app-note" data-i18n="account.activityAuto">Created date, last login, status and registration source are recorded automatically.</p>
          <div class="app-empty" role="status"><p data-i18n="account.activityEmpty">No practice history, saves or resume points yet. Those appear after you use member features.</p></div>
          <p class="app-note"><a href="/app/practices/history/index.html" data-i18n="practiceHistory.open">Practice history</a></p>
        </section>
        <section class="app-account-panel" role="tabpanel" data-account-panel="settings" hidden aria-labelledby="settings-title">
          <h2 id="settings-title" data-i18n="account.settingsTitle">Settings</h2>
          <label class="app-lang app-lang-settings">
            <span data-i18n="shell.language">Language</span>
            <select data-app-lang data-i18n-aria="shell.language" aria-label="Language">
              <option value="en">EN</option>
              <option value="hi">HI</option>
            </select>
          </label>

          <section class="app-account-section" aria-labelledby="account-prefs-title">
            <h3 id="account-prefs-title" data-i18n="account.prefsLegend">Preferences</h3>
            <p class="app-note" data-i18n="account.prefsFreeNote">All optional. Free access never depends on them. Unchecked by default.</p>
            <p class="app-note" data-i18n="account.prefsServiceNote">OTP, booking, receipt and service messages are separate from marketing and are not listed here.</p>
            <form class="app-account-form" data-account-prefs-form>
              <fieldset class="app-prefs">
                <legend class="visually-hidden" data-i18n="account.prefsLegend">Preferences</legend>
                <label class="app-pref"><input type="checkbox" name="wellness_emails" data-pref-key="wellness_emails"> <span data-i18n="account.prefWellness">Wellness emails</span></label>
                <label class="app-pref"><input type="checkbox" name="whatsapp_updates" data-pref-key="whatsapp_updates" disabled> <span data-i18n="account.prefWhatsappSoon">WhatsApp updates (Coming Soon)</span></label>
                <label class="app-pref"><input type="checkbox" name="daily_practice_reminders" data-pref-key="daily_practice_reminders"> <span data-i18n="account.prefDailyReminders">Daily practice reminders</span></label>
                <label class="app-pref"><input type="checkbox" name="course_program_offers" data-pref-key="course_program_offers"> <span data-i18n="account.prefOffers">Course and program offers</span></label>
                <label class="app-pref"><input type="checkbox" name="optional_analytics" data-pref-key="optional_analytics"> <span data-i18n="account.prefAnalytics">Optional analytics</span></label>
              </fieldset>
              <div class="app-access-actions">
                <button type="submit" class="app-btn" data-i18n="account.savePrefs">Save preferences</button>
              </div>
              <p class="app-note" data-account-prefs-status hidden></p>
            </form>
            <form class="app-account-form" data-account-reminders-form>
              <h4 data-i18n="account.remindersTitle">Reminder preferences</h4>
              <p class="app-note" data-i18n="account.remindersNote">Choose channel, time and language. Consent is required. WhatsApp is not available yet. Reminder text never includes Member ID, health details or codes.</p>
              <label class="app-field">
                <span data-i18n="account.reminderChannel">Channel</span>
                <select name="channel" data-reminder-channel>
                  <option value="none" data-i18n="account.reminderNone">None</option>
                  <option value="email" data-i18n="account.reminderEmail">Email</option>
                  <option value="push" data-i18n="account.reminderPush">Lock-screen / push</option>
                </select>
              </label>
              <label class="app-field">
                <span data-i18n="account.reminderTime">Time</span>
                <input type="time" name="reminder_time" data-reminder-time>
              </label>
              <label class="app-field">
                <span data-i18n="account.reminderLanguage">Language</span>
                <select name="language" data-reminder-language>
                  <option value="en">EN</option>
                  <option value="hi">HI</option>
                </select>
              </label>
              <label class="app-pref">
                <input type="checkbox" name="reminder_consent" data-reminder-consent>
                <span data-i18n="account.reminderConsent">I consent to practice reminders on the channel above</span>
              </label>
              <div class="app-access-actions">
                <button type="submit" class="app-btn" data-i18n="account.saveReminders">Save reminders</button>
              </div>
              <p class="app-note" data-account-reminders-status hidden></p>
            </form>
            <div class="app-account-reserved" data-account-reserved>
              <h4 data-i18n="account.reservedTitle">Separate consents (reserved)</h4>
              <p class="app-note" data-i18n="account.reservedNote">Room is kept for dedicated consent flows. They are not marketing preferences.</p>
              <ul class="app-account-reserved-list">
                <li data-i18n="account.reservedAssessment">Assessment processing</li>
                <li data-i18n="account.reservedConsultation">Consultation data</li>
                <li data-i18n="account.reservedPush">Web push</li>
                <li data-i18n="account.reservedRecording">Call recording</li>
                <li data-i18n="account.reservedTestimonials">Testimonials</li>
                <li data-i18n="account.reservedResearch">Identifiable research</li>
              </ul>
            </div>
          </section>

          <section class="app-account-section" aria-labelledby="account-privacy-title">
            <h3 id="account-privacy-title" data-i18n="account.privacyTitle">Privacy controls</h3>
            <div class="app-account-privacy-actions">
              <button type="button" class="app-btn app-btn-quiet" data-privacy-action="view_my_data" data-i18n="account.privacyViewData">View my data</button>
              <button type="button" class="app-btn app-btn-quiet" data-privacy-action="request_copy" data-i18n="account.privacyRequestCopy">Request copy</button>
              <button type="button" class="app-btn app-btn-quiet" data-privacy-action="request_correction" data-i18n="account.privacyRequestCorrection">Request correction</button>
              <button type="button" class="app-btn app-btn-quiet" data-privacy-action="withdraw_consent" data-i18n="account.privacyWithdraw">Withdraw consent</button>
              <button type="button" class="app-btn app-btn-quiet" data-privacy-action="view_devices" data-i18n="account.privacyDevices">View devices</button>
              <button type="button" class="app-btn app-btn-quiet" data-privacy-action="logout_all" data-i18n="account.privacyLogoutAll">Log out all</button>
              <a class="app-btn app-btn-quiet" href="/privacy-policy/index.html" data-i18n="account.privacyHelp">Privacy help</a>
              <button type="button" class="app-btn app-btn-quiet" data-privacy-action="delete_account" data-i18n="account.privacyDelete">Delete account</button>
            </div>
            <div class="app-account-privacy-panel" data-privacy-panel hidden></div>
            <p class="app-note" data-account-privacy-status hidden></p>
          </section>

          <section class="app-account-section" aria-labelledby="account-delete-title" data-account-delete-section hidden>
            <h3 id="account-delete-title" data-i18n="account.deleteTitle">Delete account</h3>
            <p class="app-note" data-i18n="account.deleteIntro">Deletion verifies your identity again, shows effects, then confirms. Optional messages stop. Sessions are revoked. Future recurring charges are marked to stop.</p>
            <ul class="app-account-effects" data-account-delete-effects>
              <li data-i18n="account.deleteEffectPurchases">Purchases and invoices follow tax, accounting and legal retention — never promised as instantly erased.</li>
              <li data-i18n="account.deleteEffectAppointments">Appointments are cancelled or closed where booking allows; required history may remain.</li>
              <li data-i18n="account.deleteEffectMembership">Membership access ends when deletion completes.</li>
              <li data-i18n="account.deleteEffectRetention">Legal, tax and medical records are erased or restricted only by retention duties. Backups expire on their cycle.</li>
            </ul>
            <div class="app-access-actions">
              <button type="button" class="app-btn" data-delete-step="start" data-i18n="account.deleteStart">Start deletion</button>
            </div>
            <div data-delete-verify hidden>
              <p class="app-note" data-i18n="account.deleteVerifyNote">Enter the one-time code sent to your verified email.</p>
              <div class="field">
                <label for="account-delete-code" data-i18n="account.deleteCode">Verification code</label>
                <input id="account-delete-code" name="delete_code" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code">
              </div>
              <div class="app-access-actions">
                <button type="button" class="app-btn app-btn-quiet" data-delete-step="send_code" data-i18n="account.deleteSendCode">Send code</button>
                <button type="button" class="app-btn" data-delete-step="verify_code" data-i18n="account.deleteVerify">Verify identity</button>
              </div>
            </div>
            <div data-delete-confirm hidden>
              <p class="app-note" data-i18n="account.deleteConfirmNote">Confirm only if you understand the effects above. This closes the account.</p>
              <div class="app-access-actions">
                <button type="button" class="app-btn" data-delete-step="confirm" data-i18n="account.deleteConfirm">Confirm deletion</button>
              </div>
            </div>
            <p class="app-note" data-account-delete-status hidden></p>
          </section>

          <fieldset class="app-prefs app-locale-prefs" disabled>
            <legend data-i18n="locale.sectionTitle">Region and formats</legend>
            <p class="app-note" data-i18n="locale.sectionNote">Country, time zone and currency can be set later. Only the interface language is saved for now.</p>
            <label class="app-pref app-locale-field"><span data-i18n="locale.country">Country</span>
              <select disabled data-i18n-aria="locale.country" aria-label="Country"><option data-i18n="locale.comingSoon">Coming Soon</option></select>
            </label>
            <label class="app-pref app-locale-field"><span data-i18n="locale.timezone">Time zone</span>
              <select disabled data-i18n-aria="locale.timezone" aria-label="Time zone"><option data-i18n="locale.comingSoon">Coming Soon</option></select>
            </label>
            <label class="app-pref app-locale-field"><span data-i18n="locale.currency">Currency</span>
              <select disabled data-i18n-aria="locale.currency" aria-label="Currency"><option data-i18n="locale.comingSoon">Coming Soon</option></select>
            </label>
          </fieldset>
          <div class="app-access-actions app-account-logout-row">
            <button type="button" class="app-btn app-btn-quiet" data-account-logout data-i18n="account.signOut">Sign out</button>
          </div>
          <p class="app-note" data-account-settings-status hidden></p>
        </section>
      </div>
    </div>
    ${installPanel("account-install-title")}`;
    case "login/index.html":
      return `
    <div
      class="app-auth-mount"
      data-auth-root
      data-auth-mode="login"
      data-auth-site-base="/"
      data-auth-login="${base}login/index.html"
      data-auth-register="${base}register/index.html"
      data-auth-help="/help/index.html"
      data-auth-terms="/terms-of-use/index.html"
      data-auth-privacy="/privacy-policy/index.html"
      data-auth-btn-class="app-btn"
      data-auth-btn-quiet-class="app-btn app-btn-quiet"
    >
      <p class="app-note" data-i18n="login.loading">Loading secure sign-in…</p>
    </div>`;
    case "register/index.html":
      return `
    <div
      class="app-auth-mount"
      data-auth-root
      data-auth-mode="register"
      data-auth-site-base="/"
      data-auth-login="${base}login/index.html"
      data-auth-register="${base}register/index.html"
      data-auth-help="/help/index.html"
      data-auth-terms="/terms-of-use/index.html"
      data-auth-privacy="/privacy-policy/index.html"
      data-auth-btn-class="app-btn"
      data-auth-btn-quiet-class="app-btn app-btn-quiet"
    >
      <p class="app-note" data-i18n="register.loading">Loading secure registration…</p>
    </div>`;
    case "onboarding/index.html":
      return `
    <div class="app-onboarding-mount" data-onboarding-root>
      <p class="app-note" data-i18n="onboarding.loading">Loading welcome setup…</p>
      <noscript><p class="app-note">JavaScript is required for onboarding. You can open the dashboard from the home link.</p></noscript>
    </div>`;
    case "offline.html":
      return `<p class="app-note"><span data-i18n="offline.retry">Retry when you are back online.</span> <a href="${base}index.html" data-i18n="offline.returnHome">Return home</a></p>`;
    default:
      return "";
  }
}

function shellPage(route) {
  const depth = depthOf(route.file);
  const base = pfx(depth);
  const isOffline = route.file === "offline.html";
  const isAuth = !!route.auth;
  const isOnboarding = !!route.onboarding;
  const isAccount = !!route.account;
  const isPayments = route.file === "payments/index.html";
  const isPractices = !!route.practices || route.file === "practices/index.html";
  const isPracticeHistory = !!route.practiceHistory || route.file === "practices/history/index.html";
  const isProgress = !!route.progress || route.file === "progress/index.html";
  const isLearnLibrary = !!route.learnLibrary;
  const isLearnModule = !!route.learnModule;
  const isLearnPathway = !!route.learnPathway;
  const isMembership = route.file === "membership/index.html";
  const isAssessment =
    route.file === "assessment/index.html" ||
    route.file === "assessment/result/index.html" ||
    route.page === "checkin" ||
    route.page === "checkinResult";
  const isCheckinResult = route.file === "assessment/result/index.html";
  const isHome = !!route.home;
  const needsSessionGuard =
    isAccount || isOnboarding || isPayments || isProgress || isMembership || isPracticeHistory || isLearnLibrary || isLearnModule || isLearnPathway;
  const blockThirdPartyAnalytics = isAssessment;
  const hideChrome = isOffline || isAuth || isOnboarding;
  const bodyMods = [
    isPayments ? "has-sticky-actions" : "",
    isHome ? "app-home-page" : "",
    isAuth ? "app-auth-page" : "",
    isOnboarding ? "app-onboarding-page" : ""
  ].filter(Boolean).join(" ");

  const player = "";

  const payActions = isPayments
    ? `
    <div class="app-sticky-actions" data-app-actions data-i18n-aria="payments.actionsLabel" aria-label="Payment actions">
      <div class="app-sticky-actions-inner">
        <p class="app-note" data-i18n="payments.noCollect">No payment is collected in this shell.</p>
        <button type="button" class="app-btn" disabled data-i18n="common.payComingSoon">Pay Coming Soon</button>
      </div>
    </div>`
    : "";

  const authTop = (isAuth || isOnboarding)
    ? `
    <header class="app-topbar app-auth-topbar">
      <div class="app-topbar-inner">
        <a class="app-brand" href="${base}index.html" data-i18n-aria="shell.brandHome" aria-label="CureSoulLife dashboard">
          <img src="/assets/app/icon-192.png" width="28" height="28" alt="">
          <span class="app-brand-text">CureSoulLife</span>
        </a>
        <div class="app-topbar-actions">
          <label class="app-lang">
            <span class="visually-hidden" data-i18n="shell.language">Language</span>
            <select data-app-lang data-i18n-aria="shell.language" aria-label="Language">
              <option value="en">EN</option>
              <option value="hi">HI</option>
            </select>
          </label>
        </div>
      </div>
    </header>`
    : "";

  return `<!DOCTYPE html>
<html lang="en"${blockThirdPartyAnalytics ? ' data-csl-no-third-party-analytics="1"' : ""}>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title data-i18n-page-title="${route.page}.title">${route.title} · CureSoulLife App</title>
  <meta name="description" content="CureSoulLife member shell. Coming Soon areas only. No personal data is stored on this page.">
  <meta name="robots" content="noindex,nofollow">
  <meta name="theme-color" content="#041719">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="default">
  <meta name="apple-mobile-web-app-title" content="CureSoulLife">
  <link rel="manifest" href="${base}manifest.webmanifest" crossorigin="use-credentials">
  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/assets/app/apple-touch-icon.png">
  <link rel="stylesheet" href="/assets/css/tokens.css">
  <link rel="stylesheet" href="${base}css/app.css">
${isAuth ? `  <link rel="stylesheet" href="/css/auth-forms.css">\n` : ""}${isOnboarding ? `  <link rel="stylesheet" href="/css/onboarding.css">\n` : ""}${isAccount ? `  <link rel="stylesheet" href="/css/account.css">\n` : ""}${isLearnLibrary || isLearnModule || isLearnPathway ? `  <link rel="stylesheet" href="/css/learn-library.css">\n` : ""}</head>
<body class="app-body${bodyMods ? ` ${bodyMods}` : ""}" data-app-shell data-i18n-base="${base}i18n/"${isAuth || isOnboarding ? " data-auth-page" : ""}${blockThirdPartyAnalytics ? ' data-csl-no-third-party-analytics="1"' : ""}>
  ${splashMarkup(base)}
  <a class="app-skip" href="#app-main" data-i18n="shell.skip">Skip to content</a>
  ${hideChrome ? "" : sideNav(depth, route.nav)}
  <div class="app-frame">
    ${hideChrome ? authTop : topBar(depth)}
    <main id="app-main" class="app-main" tabindex="-1">
      ${isAuth || isOnboarding || isHome || isLearnModule || isLearnPathway
        ? pageBody(route, base)
        : `<p class="app-eyebrow" data-i18n="${isCheckinResult ? "checkinResult.eyebrow" : "shell.eyebrow"}">${isCheckinResult ? "Your result" : "Member shell · Coming Soon"}</p>
      <h1 data-i18n="${route.page}.heading">${route.heading}</h1>
      <p class="app-lede" data-i18n="${route.page}.blurb">${route.blurb}</p>
      ${pageBody(route, base)}`}
    </main>
    ${player}
    ${payActions}
  </div>
  ${hideChrome ? "" : bottomNav(depth, route.nav)}
  ${installSuggest()}
  <script src="/js/auth-return.js" defer></script>
  <script src="/js/auth-api.js" defer></script>
  <script src="/js/member-activity.js" defer></script>
${needsSessionGuard ? `  <script src="/js/session-guard.js" defer></script>\n` : ""}${isAuth ? `  <script src="/js/auth-forms.js" defer></script>\n` : ""}${isOnboarding ? `  <script src="/js/onboarding-suggestions.js" defer></script>\n  <script src="/js/onboarding.js" defer></script>\n` : ""}${isAccount ? `  <script src="/js/account.js" defer></script>\n` : ""}${isPractices ? `  <script src="/js/practice-library.js" defer></script>\n` : ""}${isLearnLibrary ? `  <script src="/js/learn-library.js" defer></script>\n` : ""}${isLearnModule ? `  <script src="/js/learn-module.js" defer></script>\n` : ""}${isLearnPathway ? `  <script src="/js/learn-pathway.js" defer></script>\n` : ""}${isProgress ? `  <script src="/js/progress-page.js" defer></script>\n` : ""}${isPracticeHistory ? `  <script src="/js/practice-history.js" defer></script>\n` : ""}${route.file === "assessment/index.html" ? `  <script src="/js/checkin-flow.js" defer></script>\n` : ""}${isCheckinResult ? `  <script src="/js/checkin-result.js" defer></script>\n` : ""}  <script src="${base}js/app.js" defer></script>
</body>
</html>
`;
}

const css = `/* CureSoulLife /app/ shell — mobile first. Load tokens.css first. */

:root {
  --app-bg: var(--color-ivory);
  --app-surface: var(--color-white);
  --app-ink: var(--color-charcoal);
  --app-muted: var(--color-muted);
  --app-forest: var(--color-forest);
  --app-deep: var(--color-deep-green);
  --app-gold: var(--color-gold);
  --app-sage: var(--color-sage);
  --app-line: var(--color-stone);
  --app-font: var(--font-app);
  --app-sidebar-w: 260px;
  --app-sidebar-collapsed: 76px;
  --app-topbar-h: 56px;
  --app-tabbar-h: 56px;
  --app-player-h: 0px;
  --app-actions-h: 0px;
  --app-safe-top: env(safe-area-inset-top, 0px);
  --app-safe-right: env(safe-area-inset-right, 0px);
  --app-safe-bottom: env(safe-area-inset-bottom, 0px);
  --app-safe-left: env(safe-area-inset-left, 0px);
  --app-chrome-bottom: calc(var(--app-tabbar-h) + var(--app-player-h) + var(--app-actions-h) + var(--app-safe-bottom));
}

* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; }
html { -webkit-text-size-adjust: 100%; }
html[lang="hi"] {
  --app-font: var(--font-devanagari);
  --font-app: var(--font-devanagari);
  --font-serif: var(--font-devanagari);
  --font-sans: var(--font-devanagari);
}
body.app-body {
  font-family: var(--app-font);
  background: var(--app-bg);
  color: var(--app-ink);
  padding-top: var(--app-safe-top);
  padding-bottom: var(--app-chrome-bottom);
  padding-left: var(--app-safe-left);
  padding-right: var(--app-safe-right);
}
body.has-player-slot { --app-player-h: 96px; }
body.has-sticky-actions { --app-actions-h: 84px; }
body.app-nav-lock { overflow: hidden; }

.visually-hidden {
  position: absolute !important;
  width: 1px; height: 1px;
  padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0, 0, 0, 0);
  white-space: nowrap; border: 0;
}

.app-skip {
  position: absolute; left: -999px; top: 0;
  background: var(--app-forest); color: var(--color-white); padding: 8px 12px;
}
.app-skip:focus { left: 12px; z-index: 80; }

/* —— Sidebar (tablet/desktop) —— */
.app-sidebar {
  display: none;
  position: fixed;
  inset: 0 auto 0 0;
  width: min(86vw, var(--app-sidebar-w));
  z-index: 50;
  background: var(--app-deep);
  color: var(--color-ivory);
  padding:
    calc(16px + var(--app-safe-top))
    12px
    calc(16px + var(--app-safe-bottom))
    calc(12px + var(--app-safe-left));
  overflow: auto;
  transform: translateX(-105%);
  transition: transform 0.2s ease;
}
.app-sidebar.is-open { transform: translateX(0); }
.app-sidebar-backdrop {
  display: none;
  position: fixed; inset: 0; z-index: 45;
  background: color-mix(in srgb, var(--app-deep) 45%, transparent);
}
.app-sidebar-backdrop.is-open { display: block; }
.app-sidebar-head {
  display: flex; align-items: center; justify-content: space-between;
  gap: 8px; margin-bottom: 20px;
}
.app-brand {
  display: inline-flex; gap: 10px; align-items: center;
  color: inherit; text-decoration: none; font-weight: 650; min-height: 44px;
}
.app-brand img { border-radius: 8px; }
.app-side-nav { display: grid; gap: 4px; }
.app-side-link {
  display: flex; align-items: center; min-height: 44px;
  padding: 10px 12px; border-radius: 10px;
  color: color-mix(in srgb, var(--color-ivory) 86%, transparent);
  text-decoration: none; font-size: 15px; font-weight: 600;
}
.app-side-link:hover,
.app-side-link:focus-visible {
  background: color-mix(in srgb, var(--color-ivory) 10%, transparent);
  color: var(--color-ivory);
  outline: none;
}
.app-side-link.is-active {
  background: color-mix(in srgb, var(--color-gold) 18%, transparent);
  color: var(--color-gold);
}
.app-side-note {
  margin: 24px 4px 0;
  color: color-mix(in srgb, var(--color-ivory) 62%, transparent);
  font-size: 12px;
}
.app-sidebar-close { color: var(--color-ivory); }

/* —— Frame / top bar —— */
.app-frame { min-width: 0; }
.app-topbar {
  position: sticky; top: 0; z-index: 30;
  background: color-mix(in srgb, var(--app-bg) 92%, transparent);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid var(--app-line);
}
.app-topbar-inner {
  display: flex; align-items: center; gap: 10px;
  min-height: var(--app-topbar-h);
  padding: 8px 16px;
}
.app-topbar-start { display: flex; align-items: center; gap: 8px; min-width: 0; }
.app-topbar-actions { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; }
.app-icon-btn {
  display: inline-grid; place-items: center;
  width: 44px; height: 44px; padding: 0; border: 0;
  border-radius: 12px; background: transparent; color: var(--app-ink); cursor: pointer;
}
.app-icon-btn:hover,
.app-icon-btn:focus-visible { background: var(--color-sand); outline: none; }
.app-icon-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.app-icon-btn svg,
.app-tab svg,
.app-search-icon svg,
.app-lang-icon svg { width: 20px; height: 20px; display: block; }

.app-brand-mobile .app-brand-text { font-size: 15px; color: var(--app-ink); }
.app-sidebar-open { display: none; }

.app-search {
  display: none;
  flex: 1; align-items: center; gap: 8px;
  min-width: 0; max-width: 420px;
  margin-inline: 8px;
  padding: 0 12px;
  min-height: 44px;
  border: 1px solid var(--app-line);
  border-radius: 12px;
  background: var(--app-surface);
}
.app-search input {
  width: 100%; border: 0; background: transparent;
  color: var(--app-ink); font: inherit; min-height: 42px;
}
.app-search input:disabled { opacity: 0.7; }
.app-search-icon { color: var(--app-muted); flex: none; }

.app-lang {
  display: inline-flex; align-items: center; gap: 4px;
  min-height: 44px; padding: 0 8px; border-radius: 12px;
  color: var(--app-ink);
}
.app-lang select {
  border: 0; background: transparent; color: inherit;
  font: inherit; font-weight: 650; font-size: 13px;
  min-height: 44px; cursor: pointer;
}
.app-lang-settings {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  max-width: 420px;
  margin: 0 0 24px;
  padding: 12px 16px;
  border: 1px solid var(--app-line);
  border-radius: 12px;
  background: var(--app-surface);
}
.app-lang-settings select {
  border: 1px solid var(--app-line);
  border-radius: 8px;
  padding-inline: 12px;
  background: var(--app-bg);
}
.app-locale-prefs { margin-top: 24px; }
.app-locale-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
}
.app-locale-field select {
  min-height: 44px;
  width: 100%;
  max-width: 420px;
  border: 1px solid var(--app-line);
  border-radius: 8px;
  padding: 8px 12px;
  background: var(--app-bg);
  color: var(--app-muted);
  font: inherit;
}
.app-content-lang,
.app-expert-lang {
  margin: 8px 0 0;
  font-size: 14px;
  color: var(--app-muted);
}
.app-profile-chip {
  display: inline-flex; align-items: center; gap: 8px;
  min-height: 44px; padding: 4px 8px 4px 4px;
  border-radius: 999px; text-decoration: none; color: inherit;
}
.app-profile-chip:hover,
.app-profile-chip:focus-visible { background: var(--color-sand); outline: none; }
.app-avatar {
  display: grid; place-items: center;
  width: 36px; height: 36px; border-radius: 50%;
  background: var(--app-forest); color: var(--color-ivory);
  font-size: 11px; font-weight: 700;
}
.app-profile-label { display: none; font-size: 13px; font-weight: 650; }
.app-text-link {
  display: inline-flex; align-items: center;
  min-height: 44px; padding: 0 10px;
  border: 0; background: transparent;
  color: var(--app-forest); text-decoration: none;
  font: inherit; font-size: 14px; font-weight: 650;
  cursor: pointer;
}
.app-text-link[hidden] {
  display: none !important;
}
.app-text-link:hover,
.app-text-link:focus-visible { text-decoration: underline; outline: none; }
.app-text-link:focus-visible {
  outline: 2px solid var(--app-forest);
  outline-offset: 2px;
}
.app-auth-page,
.app-onboarding-page { --app-tabbar-h: 0px; }
.app-auth-topbar { position: sticky; top: 0; }
.app-auth-page .app-main,
.app-onboarding-page .app-main { width: min(720px, 100%); }
.app-auth-mount,
.app-onboarding-mount { margin-top: 8px; }
.app-auth-page .auth-shell,
.app-onboarding-page .ob-shell { margin-inline: 0; width: 100%; }
.app-panel code[data-auth-return-path],
.app-auth-page code[data-auth-return-path] {
  font-family: var(--font-sans);
  font-size: 0.95em;
  word-break: break-all;
}

/* —— Main —— */
.app-main {
  width: min(880px, 100%);
  margin: 0 auto;
  padding: 24px 16px 32px;
}
.app-eyebrow {
  margin: 0 0 8px;
  color: var(--app-forest);
  font-size: var(--type-eyebrow, 12px);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  font-weight: 700;
}
.app-main h1 {
  margin: 0;
  font-family: var(--font-serif);
  font-size: clamp(28px, 6vw, 36px);
  line-height: 1.15;
  font-weight: 500;
  color: var(--app-ink);
}
.app-lede {
  margin: 14px 0 0;
  color: var(--app-muted);
  line-height: 1.55;
  font-size: var(--type-body, 16px);
}
.app-note { margin-top: 14px; color: var(--app-sage); font-size: var(--type-secondary, 14px); line-height: 1.5; }
.app-note a { color: var(--app-forest); }
.app-dash, .app-install, .app-profile-hub, .app-settings { margin-top: 28px; }
.app-dash h2, .app-install h2, .app-profile-hub h2, .app-settings h2 { margin: 0 0 12px; font-size: 18px; }

.app-splash {
  position: fixed; inset: 0; z-index: 10000;
  display: grid; place-items: center;
  background: var(--color-deep-green, #041719);
  color: var(--color-ivory, #F7F3E8);
  transition: opacity 0.2s ease;
  pointer-events: none;
}
.app-splash.is-done { opacity: 0; }
.app-splash-inner {
  display: flex; flex-direction: column; align-items: center; gap: 16px;
  text-align: center;
}
.app-splash-symbol {
  width: 72px; height: 72px; border-radius: 16px;
  display: block;
}
.app-splash-wordmark {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 28px; font-weight: 500; letter-spacing: 0.02em;
  color: var(--color-gold, #E8C782);
}
.app-install-iab {
  margin: 12px 0;
  padding: 12px 16px;
  border: 1px solid var(--app-line);
  border-radius: 12px;
  background: var(--app-surface);
}
.app-install-manual { margin-top: 16px; display: grid; gap: 8px; }
.app-install-steps {
  border: 1px solid var(--app-line);
  border-radius: 12px;
  padding: 8px 12px;
  background: var(--app-surface);
}
.app-install-steps summary {
  min-height: 44px; display: flex; align-items: center;
  cursor: pointer; font-weight: 650; color: var(--app-forest);
}
.app-install-steps ol {
  margin: 0 0 8px; padding-left: 1.25rem;
  color: var(--app-muted); font-size: 14px;
}
.app-install-steps li { margin: 6px 0; }
.app-install-suggest {
  position: fixed;
  left: max(16px, var(--app-safe-left));
  right: max(16px, var(--app-safe-right));
  bottom: calc(var(--app-chrome-bottom) + 12px);
  z-index: 40;
}
.app-install-suggest-inner {
  max-width: 480px; margin: 0 auto;
  padding: 16px;
  border-radius: 16px;
  border: 1px solid var(--app-line);
  background: var(--app-surface);
  box-shadow: 0 8px 24px color-mix(in srgb, var(--app-deep) 12%, transparent);
}
.app-install-suggest-inner p { margin: 0 0 12px; font-size: 15px; }
.app-install-suggest-actions { display: flex; flex-wrap: wrap; gap: 8px; }
@media (prefers-reduced-motion: reduce) {
  .app-splash { transition: none; }
}
.app-dash-grid { display: grid; gap: 12px; }
@media (min-width: 640px) { .app-dash-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.app-dash-card {
  display: block; padding: 18px 16px;
  border-radius: var(--radius-card);
  background: var(--app-surface);
  color: inherit; text-decoration: none;
  border: 1px solid var(--app-line);
}
.app-dash-card h3 { margin: 0 0 8px; font-size: 17px; color: var(--app-forest); font-family: var(--font-serif); font-weight: 500; }
.app-dash-card p { margin: 0; color: var(--app-muted); font-size: var(--type-secondary, 14px); line-height: 1.45; }
.app-btn {
  margin-top: 12px; border: 0; border-radius: var(--radius-button);
  padding: 12px 18px; min-height: 44px;
  background: var(--app-forest); color: var(--color-white);
  font-weight: 700; font-size: var(--type-button, 15px); cursor: pointer;
}
.app-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.app-btn-quiet {
  background: transparent; color: var(--app-forest);
  border: 1px solid var(--app-line);
}
.app-ios-hint { margin-top: 10px; color: var(--app-muted); font-size: var(--type-secondary, 14px); }

.app-today {
  margin-top: 28px;
  padding: 20px;
  border-radius: var(--radius-card);
  background: var(--app-surface);
  border: 1px solid var(--app-line);
  display: grid;
  gap: 16px;
}
.app-today h2 { margin: 0; font-family: var(--font-serif); font-size: 28px; font-weight: 500; }
.app-access-meta, .app-today .app-access-meta { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.app-pill {
  display: inline-flex; align-items: center; min-height: 28px;
  padding: 4px 10px; border-radius: 999px; border: 1px solid var(--app-line);
  font-size: 12px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase;
}
.app-pill-free { color: var(--app-forest); background: var(--color-sand); border-color: var(--app-sage); }
.app-pill-soon { color: var(--app-muted); background: var(--color-sand); }
.app-pill-paid { color: var(--app-deep); background: color-mix(in srgb, var(--app-gold) 28%, white); border-color: var(--app-gold); }
.app-pill-owned { color: var(--color-white); background: var(--app-forest); border-color: var(--app-forest); }
.app-rules {
  margin-top: 24px; padding: 16px 18px;
  border-radius: var(--radius-card); background: var(--color-sand); border: 1px solid transparent;
}
.app-rules ul { margin: 0; padding-left: 18px; color: var(--app-muted); font-size: 14px; line-height: 1.55; }
.app-list, .app-panel { margin-top: 28px; }
.app-panel {
  padding: 18px 16px; border-radius: var(--radius-card);
  background: var(--app-surface); border: 1px solid var(--app-line);
}
.app-panel h2, .app-list h2, .app-today-copy .app-eyebrow { margin: 0 0 12px; }
.app-access-grid { display: grid; gap: 12px; }
.app-access-card {
  display: flex; flex-direction: column; gap: 8px;
  padding: 18px 16px; border-radius: var(--radius-card);
  background: var(--app-surface); border: 1px solid var(--app-line);
}
.app-access-card h3 { margin: 0; font-family: var(--font-serif); font-size: 18px; font-weight: 500; color: var(--app-forest); }
.app-access-card > p { margin: 0; color: var(--app-ink); font-size: 15px; line-height: 1.5; }
.app-access-card .app-note { margin-top: 4px; }
.app-fee {
  display: flex; justify-content: space-between; gap: 12px; align-items: baseline;
  margin: 4px 0 0; padding: 10px 0; border-top: 1px solid var(--app-line); border-bottom: 1px solid var(--app-line);
  font-size: 14px;
}
.app-fee span { color: var(--app-muted); }
.app-fee strong { color: var(--app-ink); }
.app-facts { margin: 0; padding-left: 18px; color: var(--app-muted); font-size: 14px; line-height: 1.5; }
.app-card-actions, .app-access-actions {
  display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 8px;
}
.app-card-actions .app-btn, .app-access-actions .app-btn, .app-today .app-btn { margin-top: 0; }
.app-empty {
  display: grid; gap: 12px; justify-items: start;
  padding: 8px 0 4px; color: var(--app-muted); font-size: 15px; line-height: 1.5;
}
.app-empty p { margin: 0; }
.app-desktop-only { display: none; }
.app-dash-row { display: grid; gap: 16px; margin-top: 28px; }
.app-prefs {
  margin: 16px 0 0; padding: 16px;
  border: 1px solid var(--app-line); border-radius: var(--radius-card);
  background: var(--app-surface);
}
.app-prefs legend { padding: 0 6px; font-weight: 700; }
.app-pref {
  display: flex; align-items: center; gap: 10px;
  min-height: 44px; color: var(--app-ink); font-size: 15px;
}
.app-pref input { width: 18px; height: 18px; }
.app-prefs:disabled, .app-prefs:disabled .app-pref { opacity: 0.72; cursor: not-allowed; }

@media (min-width: 640px) {
  .app-access-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

/* —— Bottom tab bar (phones) —— */
.app-tabbar {
  position: fixed;
  left: 0; right: 0; bottom: 0;
  z-index: 40;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 2px;
  background: var(--app-surface);
  border-top: 1px solid var(--app-line);
  padding: 6px 4px calc(6px + var(--app-safe-bottom));
  padding-left: calc(4px + var(--app-safe-left));
  padding-right: calc(4px + var(--app-safe-right));
}
.app-tab {
  display: grid; justify-items: center; align-content: center; gap: 2px;
  min-height: 48px; padding: 4px 2px;
  color: var(--app-muted); text-decoration: none;
  font-size: 11px; font-weight: 650; line-height: 1.1;
}
.app-tab.is-active { color: var(--app-forest); }

/* —— Player + payment actions sit above tab bar —— */
.app-player,
.app-sticky-actions {
  position: fixed;
  left: 0; right: 0;
  z-index: 35;
  background: var(--app-surface);
  border-top: 1px solid var(--app-line);
  padding-left: calc(16px + var(--app-safe-left));
  padding-right: calc(16px + var(--app-safe-right));
}
.app-player {
  bottom: calc(var(--app-tabbar-h) + var(--app-safe-bottom));
  min-height: var(--app-player-h);
}
.app-sticky-actions {
  bottom: calc(var(--app-tabbar-h) + var(--app-player-h) + var(--app-safe-bottom));
  min-height: var(--app-actions-h);
}
.app-player-inner,
.app-sticky-actions-inner {
  width: min(880px, 100%);
  margin: 0 auto;
  padding: 10px 0;
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px;
}
.app-sticky-actions .app-note { margin: 0; flex: 1 1 160px; }
.app-sticky-actions .app-btn { margin: 0; }

/* —— Practice player preview (layout only) —— */
.app-player-preview { margin-top: 28px; }
.aplay-board {
  display: grid;
  gap: 16px;
  margin-top: 16px;
}
.aplay-subhead {
  margin: 28px 0 12px;
  font-size: 16px;
}
.aplay {
  display: grid;
  gap: 14px;
  padding: 16px;
  border-radius: var(--radius-card);
  background: var(--app-surface);
  border: 1px solid var(--app-line);
}
.aplay.is-collapsed {
  grid-template-columns: 1fr;
  gap: 10px;
}
.aplay-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.aplay-preview-pill {
  margin: 0;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px dashed var(--app-sage);
  color: var(--app-forest);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.aplay-icon,
.aplay-play {
  display: inline-grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 1px solid var(--app-line);
  border-radius: 12px;
  background: var(--color-sand);
  color: var(--app-ink);
  cursor: not-allowed;
}
.aplay-icon svg,
.aplay-play svg { width: 18px; height: 18px; }
.aplay-play {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--app-forest);
  color: var(--color-white);
  border-color: var(--app-forest);
}
.aplay-icon:disabled,
.aplay-play:disabled { opacity: 0.72; }
.aplay-art {
  width: min(180px, 56%);
  margin-inline: auto;
}
.aplay-art svg { width: 100%; height: auto; display: block; border-radius: 20px; }
.aplay-mini-art {
  width: 44px;
  height: 44px;
  border-radius: 10px;
  flex: none;
  background:
    radial-gradient(circle at 50% 42%, color-mix(in srgb, var(--app-gold) 55%, transparent) 0 18%, transparent 19%),
    linear-gradient(160deg, var(--app-forest), var(--app-deep));
}
.aplay-copy { display: flex; align-items: center; gap: 12px; text-align: center; justify-content: center; }
.aplay.is-collapsed .aplay-copy { justify-content: flex-start; text-align: left; }
.aplay-title { margin: 0; font-family: var(--font-serif); font-size: 22px; font-weight: 500; color: var(--app-ink); }
.aplay-duration { margin: 4px 0 0; color: var(--app-muted); font-size: 13px; }
.aplay-seek { display: grid; gap: 6px; }
.aplay-range {
  width: 100%;
  accent-color: var(--app-forest);
  cursor: not-allowed;
}
.aplay-times {
  display: flex;
  justify-content: space-between;
  color: var(--app-muted);
  font-size: 12px;
}
.aplay-transport {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 14px;
}
.aplay-tools {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.aplay-tool {
  display: grid;
  gap: 6px;
  font-size: 12px;
  font-weight: 650;
  color: var(--app-muted);
}
.aplay-tool select {
  min-height: 44px;
  border: 1px solid var(--app-line);
  border-radius: 10px;
  background: var(--color-sand);
  color: var(--app-ink);
  font: inherit;
  padding: 0 10px;
  cursor: not-allowed;
}
.aplay-footnote {
  margin: 0;
  color: var(--app-sage);
  font-size: 12px;
  line-height: 1.45;
  text-align: center;
}
.aplay-dock {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: nowrap;
}
.aplay-dock-copy { flex: 1; min-width: 0; }
.aplay-dock .aplay-title { font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.aplay-dock .aplay-duration { margin: 2px 0 0; }
.aplay-transport-compact { gap: 6px; }
.aplay-transport-compact .aplay-play { width: 44px; height: 44px; }
.aplay-transport-compact .aplay-icon { width: 40px; height: 40px; }
@media (min-width: 900px) {
  .aplay-board { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 640px) {
  .aplay-tools { grid-template-columns: 1fr; }
  .aplay-dock .aplay-transport-compact .aplay-icon:first-child,
  .aplay-dock .aplay-transport-compact .aplay-icon:last-of-type { display: none; }
}

/* —— Tablet: collapsible sidebar —— */
@media (min-width: 768px) {
  body.app-body {
    --app-tabbar-h: 0px;
    padding-left: calc(var(--app-sidebar-collapsed) + var(--app-safe-left));
  }
  body.app-body.sidebar-expanded {
    padding-left: calc(var(--app-sidebar-w) + var(--app-safe-left));
  }
  .app-tabbar { display: none; }
  .app-sidebar {
    display: flex; flex-direction: column;
    width: var(--app-sidebar-collapsed);
    transform: none;
    transition: width 0.2s ease;
  }
  body.sidebar-expanded .app-sidebar { width: var(--app-sidebar-w); }
  .app-sidebar-backdrop { display: none !important; }
  .app-sidebar-close { display: none; }
  .app-sidebar-open { display: inline-grid; }
  .app-brand-mobile { display: none; }
  .app-search { display: inline-flex; }
  .app-lang { display: inline-flex; }
  .app-profile-label { display: inline; }
  .app-side-link span {
    opacity: 0; width: 0; overflow: hidden; white-space: nowrap;
    transition: opacity 0.15s ease;
  }
  body.sidebar-expanded .app-side-link span { opacity: 1; width: auto; }
  .app-side-link {
    justify-content: center;
    padding-inline: 10px;
  }
  body.sidebar-expanded .app-side-link {
    justify-content: flex-start;
    padding-inline: 12px;
  }
  .app-side-link::before {
    content: "";
    width: 8px; height: 8px; border-radius: 50%;
    background: color-mix(in srgb, var(--color-gold) 55%, transparent);
    flex: none;
  }
  body.sidebar-expanded .app-side-link::before { margin-right: 10px; }
  .app-side-link.is-active::before { background: var(--color-gold); }
  .app-side-note { display: none; }
  body.sidebar-expanded .app-side-note { display: block; }
  .app-brand-text { display: none; }
  body.sidebar-expanded .app-brand-text { display: inline; }
  .app-player,
  .app-sticky-actions {
    left: calc(var(--app-sidebar-collapsed) + var(--app-safe-left));
  }
  body.sidebar-expanded .app-player,
  body.sidebar-expanded .app-sticky-actions {
    left: calc(var(--app-sidebar-w) + var(--app-safe-left));
  }
}

/* —— Desktop: fixed expanded sidebar —— */
@media (min-width: 1100px) {
  body.app-body,
  body.app-body.sidebar-collapsed {
    --app-tabbar-h: 0px;
    padding-left: calc(var(--app-sidebar-w) + var(--app-safe-left));
  }
  body.app-body.sidebar-collapsed {
    padding-left: calc(var(--app-sidebar-collapsed) + var(--app-safe-left));
  }
  .app-sidebar {
    display: flex; flex-direction: column;
    width: var(--app-sidebar-w);
    transform: none;
  }
  body.sidebar-collapsed .app-sidebar { width: var(--app-sidebar-collapsed); }
  .app-sidebar-open { display: inline-grid; }
  .app-side-link span { opacity: 1; width: auto; }
  body.sidebar-collapsed .app-side-link span { opacity: 0; width: 0; }
  .app-side-link { justify-content: flex-start; padding-inline: 12px; }
  body.sidebar-collapsed .app-side-link { justify-content: center; padding-inline: 10px; }
  .app-side-link::before { margin-right: 10px; }
  body.sidebar-collapsed .app-side-link::before { margin-right: 0; }
  .app-brand-text { display: inline; }
  body.sidebar-collapsed .app-brand-text { display: none; }
  .app-side-note { display: block; }
  body.sidebar-collapsed .app-side-note { display: none; }
  .app-player,
  .app-sticky-actions {
    left: calc(var(--app-sidebar-w) + var(--app-safe-left));
  }
  body.sidebar-collapsed .app-player,
  body.sidebar-collapsed .app-sticky-actions {
    left: calc(var(--app-sidebar-collapsed) + var(--app-safe-left));
  }
  .app-main { padding: 32px 24px 40px; width: min(1080px, 100%); }
  .app-desktop-only { display: block; }
  .app-dash-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .app-access-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .app-today {
    grid-template-columns: minmax(0, 1.4fr) auto;
    align-items: end;
  }
}

@media (max-width: 767.98px) {
  .app-sidebar { display: none; }
  .app-sidebar.is-open { display: block; }
  .app-search { display: none; }
  .app-lang { display: inline-flex; padding-inline: 4px; }
  .app-profile-chip { padding-right: 0; }
  .app-sidebar-open { display: none; }
}

@media (prefers-reduced-motion: reduce) {
  .app-sidebar,
  .app-side-link span { transition: none; }
}
`;

const js = `(() => {
  var LANG_KEY = "csl-app-lang";
  var supported = { en: true, hi: true };
  var strings = null;
  var currentLang = "en";

  function resolveBase() {
    var body = document.body;
    var attr = body && body.getAttribute("data-i18n-base");
    if (attr) return new URL(attr, window.location.href).href;
    return new URL("i18n/", window.location.href).href;
  }

  function readSavedLang() {
    try {
      var saved = localStorage.getItem(LANG_KEY);
      if (saved && supported[saved]) return saved;
    } catch (e) {}
    return "en";
  }

  function saveLang(lang) {
    try { localStorage.setItem(LANG_KEY, lang); } catch (e) {}
  }

  function t(key) {
    if (!strings || !key) return "";
    return Object.prototype.hasOwnProperty.call(strings, key) ? strings[key] : "";
  }

  function applyStrings() {
    if (!strings) return;

    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var key = el.getAttribute("data-i18n");
      var value = t(key);
      if (value) el.textContent = value;
    });

    document.querySelectorAll("[data-i18n-aria]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-aria");
      var value = t(key);
      if (value) el.setAttribute("aria-label", value);
    });

    document.querySelectorAll("[data-i18n-placeholder]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-placeholder");
      var value = t(key);
      if (value) el.setAttribute("placeholder", value);
    });

    document.querySelectorAll("[data-i18n-title]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-title");
      var value = t(key);
      if (value) el.setAttribute("title", value);
    });

    var titleEl = document.querySelector("[data-i18n-page-title]");
    if (titleEl) {
      var pageKey = titleEl.getAttribute("data-i18n-page-title");
      var pageTitle = t(pageKey);
      var suffix = t("meta.documentTitleSuffix") || "CureSoulLife App";
      if (pageTitle) document.title = pageTitle + " · " + suffix;
    }

    document.documentElement.lang = currentLang;
    document.documentElement.setAttribute("data-ui-lang", currentLang);

    document.querySelectorAll("[data-app-lang]").forEach(function (select) {
      select.value = currentLang;
    });
  }

  function loadLang(lang) {
    var next = supported[lang] ? lang : "en";
    currentLang = next;
    saveLang(next);
    var url = new URL(next + ".json", resolveBase()).href;
    return fetch(url, { credentials: "same-origin" })
      .then(function (res) {
        if (!res.ok) throw new Error("i18n missing");
        return res.json();
      })
      .then(function (data) {
        strings = data;
        applyStrings();
      })
      .catch(function () {
        if (next !== "en") return loadLang("en");
      });
  }

  function bindLangSwitchers() {
    document.querySelectorAll("[data-app-lang]").forEach(function (select) {
      select.addEventListener("change", function () {
        var lang = select.value;
        if (!supported[lang] || lang === currentLang) {
          select.value = currentLang;
          return;
        }
        loadLang(lang);
      });
    });
  }

  currentLang = readSavedLang();
  document.documentElement.lang = currentLang;
  bindLangSwitchers();
  loadLang(currentLang);

  if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
    document.body.classList.add("app-insecure");
    var note = document.createElement("p");
    note.className = "app-note";
    note.setAttribute("data-i18n", "shell.insecure");
    note.textContent = t("shell.insecure") || "This member shell is intended for HTTPS only.";
    var main = document.getElementById("app-main");
    if (main) main.prepend(note);
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/app/sw.js", { scope: "/" }).catch(function () {});
  }

  var body = document.body;
  var sidebar = document.querySelector("[data-app-sidebar]");
  var backdrop = document.querySelector("[data-sidebar-backdrop]");
  var openBtn = document.querySelector("[data-sidebar-open]");
  var closeBtn = document.querySelector("[data-sidebar-close]");
  var mqTablet = window.matchMedia("(min-width: 768px) and (max-width: 1099.98px)");
  var mqDesktop = window.matchMedia("(min-width: 1100px)");

  function setExpanded(on) {
    body.classList.toggle("sidebar-expanded", on);
    body.classList.toggle("sidebar-collapsed", !on);
    if (openBtn) openBtn.setAttribute("aria-expanded", on ? "true" : "false");
    try { localStorage.setItem("csl-app-sidebar", on ? "1" : "0"); } catch (e) {}
  }

  function closeMobileSidebar() {
    if (!sidebar) return;
    sidebar.classList.remove("is-open");
    if (backdrop) {
      backdrop.classList.remove("is-open");
      backdrop.hidden = true;
    }
    if (openBtn) openBtn.setAttribute("aria-expanded", "false");
    body.classList.remove("app-nav-lock");
  }

  function openMobileSidebar() {
    if (!sidebar) return;
    sidebar.classList.add("is-open");
    if (backdrop) {
      backdrop.hidden = false;
      backdrop.classList.add("is-open");
    }
    if (openBtn) openBtn.setAttribute("aria-expanded", "true");
    body.classList.add("app-nav-lock");
  }

  function syncSidebarMode() {
    closeMobileSidebar();
    if (mqDesktop.matches) {
      var saved = null;
      try { saved = localStorage.getItem("csl-app-sidebar"); } catch (e) {}
      setExpanded(saved !== "0");
    } else if (mqTablet.matches) {
      var savedT = null;
      try { savedT = localStorage.getItem("csl-app-sidebar"); } catch (e) {}
      setExpanded(savedT === "1");
    } else {
      body.classList.remove("sidebar-expanded", "sidebar-collapsed");
    }
  }

  if (openBtn) {
    openBtn.addEventListener("click", function () {
      if (mqDesktop.matches || mqTablet.matches) {
        setExpanded(!body.classList.contains("sidebar-expanded"));
      } else {
        if (sidebar && sidebar.classList.contains("is-open")) closeMobileSidebar();
        else openMobileSidebar();
      }
    });
  }
  if (closeBtn) closeBtn.addEventListener("click", closeMobileSidebar);
  if (backdrop) backdrop.addEventListener("click", closeMobileSidebar);
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closeMobileSidebar();
  });
  syncSidebarMode();
  if (mqTablet.addEventListener) {
    mqTablet.addEventListener("change", syncSidebarMode);
    mqDesktop.addEventListener("change", syncSidebarMode);
  } else if (mqTablet.addListener) {
    mqTablet.addListener(syncSidebarMode);
    mqDesktop.addListener(syncSidebarMode);
  }

  // Install: no first-visit popup. Optional panel on dashboard/account. One polite return-visit suggestion.
  // localStorage UI prefs only — never private data.
  var VISIT_KEY = "csl-app-visit-count";
  var DISMISS_KEY = "csl-app-install-dismissed";
  var PRACTICE_KEY = "csl-app-practice-completed";
  var ua = navigator.userAgent || "";
  var isIos = /iphone|ipad|ipod/i.test(ua);
  var isAndroid = /android/i.test(ua);
  var isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  var isFacebook = /FBAN|FBAV|FB_IAB|FBJS/i.test(ua);
  var isInstagram = /Instagram/i.test(ua);
  var isYouTube = /YouTube|YTApp|youtube/i.test(ua);
  var isIab = isFacebook || isInstagram || isYouTube;
  var deferredPrompt = null;
  var installBtns = document.querySelectorAll("[data-install-app], [data-install-suggest-action]");
  var showStepsBtns = document.querySelectorAll("[data-install-show-steps]");
  var suggest = document.querySelector("[data-install-suggest]");
  var dismissBtn = document.querySelector("[data-install-suggest-dismiss]");
  var iabBlocks = document.querySelectorAll("[data-install-iab]");
  var manualBlocks = document.querySelectorAll("[data-install-manual]");

  function readVisitCount() {
    try { return parseInt(localStorage.getItem(VISIT_KEY) || "0", 10) || 0; } catch (e) { return 0; }
  }
  function writeVisitCount(n) {
    try { localStorage.setItem(VISIT_KEY, String(n)); } catch (e) {}
  }
  function isDismissed() {
    try { return localStorage.getItem(DISMISS_KEY) === "1"; } catch (e) { return false; }
  }
  function setDismissed() {
    try { localStorage.setItem(DISMISS_KEY, "1"); } catch (e) {}
  }
  function hasCompletedPractice() {
    try { return localStorage.getItem(PRACTICE_KEY) === "1"; } catch (e) { return false; }
  }
  // Hook for Part later: call when a practice is first completed.
  window.CSLMarkPracticeCompleted = function () {
    try { localStorage.setItem(PRACTICE_KEY, "1"); } catch (e) {}
  };

  function showManualSteps(forcePlatform) {
    manualBlocks.forEach(function (block) {
      block.hidden = false;
      var details = block.querySelectorAll("[data-install-platform]");
      details.forEach(function (el) {
        var platform = el.getAttribute("data-install-platform");
        if (forcePlatform) el.open = platform === forcePlatform;
        else if (isIos) el.open = platform === "ios";
        else if (isAndroid) el.open = platform === "android";
        else el.open = platform === "desktop";
      });
    });
  }

  function syncIab() {
    iabBlocks.forEach(function (el) { el.hidden = !isIab || isStandalone; });
  }

  function runInstallAction() {
    if (isStandalone) return;
    if (isIab) {
      syncIab();
      showManualSteps(isIos ? "ios" : isAndroid ? "android" : "desktop");
      var panel = document.querySelector("[data-install-panel]");
      if (panel) panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
    if (deferredPrompt) {
      deferredPrompt.prompt();
      deferredPrompt.userChoice.finally(function () { deferredPrompt = null; });
      return;
    }
    showManualSteps(isIos ? "ios" : isAndroid ? "android" : "desktop");
  }

  // Capture browser prompt; never auto-show on first visit.
  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    deferredPrompt = event;
  });

  installBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      runInstallAction();
      if (btn.hasAttribute("data-install-suggest-action") && suggest) {
        suggest.hidden = true;
      }
    });
  });
  showStepsBtns.forEach(function (btn) {
    btn.addEventListener("click", function () { showManualSteps(); });
  });
  if (dismissBtn) {
    dismissBtn.addEventListener("click", function () {
      setDismissed();
      if (suggest) suggest.hidden = true;
    });
  }

  syncIab();

  if (!isStandalone) {
    var visits = readVisitCount();
    try {
      if (!sessionStorage.getItem("csl-app-session-counted")) {
        sessionStorage.setItem("csl-app-session-counted", "1");
        visits += 1;
        writeVisitCount(visits);
      }
    } catch (e) {
      visits += 1;
      writeVisitCount(visits);
    }
    // First session: no suggestion. Later sessions (or after first completed practice): one polite suggestion until dismissed.
    var maySuggest = !isDismissed() && (visits > 1 || hasCompletedPractice());
    if (maySuggest && suggest) suggest.hidden = false;
  } else if (suggest) {
    suggest.hidden = true;
  }

  // Brief splash: symbol + wordmark on brand background only.
  var splash = document.querySelector("[data-app-splash]");
  if (splash) {
    var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var hideSplash = function () {
      splash.classList.add("is-done");
      window.setTimeout(function () {
        if (splash && splash.parentNode) splash.parentNode.removeChild(splash);
      }, reduceMotion ? 0 : 220);
    };
    window.setTimeout(hideSplash, reduceMotion ? 40 : 480);
  }

  // Notification preferences are UI-only until built. Never prompt for browser permission.
  // Locale fields (country, time zone, currency) are reserved.
})();
`;

const sw = `const CACHE_VERSION = "csl-app-shell-v6";
const CACHE = CACHE_VERSION;
const OFFLINE_HELP = "/app/offline.html";

// Precache only the member shell, logo/icons, fonts and offline help. Never private data.
const SHELL = [
  "/app/",
  "/app/index.html",
  OFFLINE_HELP,
  "/app/css/app.css",
  "/app/js/app.js",
  "/app/i18n/en.json",
  "/app/i18n/hi.json",
  "/app/manifest.webmanifest",
  "/js/auth-return.js",
  "/js/auth-api.js",
  "/js/auth-forms.js",
  "/js/onboarding-suggestions.js",
  "/js/onboarding.js",
  "/js/account.js",
  "/css/auth-forms.css",
  "/css/onboarding.css",
  "/css/account.css",
  "/assets/css/tokens.css",
  "/assets/favicon.svg",
  "/assets/app/icon-192.png",
  "/assets/app/icon-512.png",
  "/assets/app/icon-maskable-192.png",
  "/assets/app/icon-maskable-512.png",
  "/assets/app/apple-touch-icon.png",
  "/assets/fonts/cormorant-garamond-latin-400-normal.woff2",
  "/assets/fonts/cormorant-garamond-latin-400-italic.woff2",
  "/assets/fonts/cormorant-garamond-latin-500-normal.woff2",
  "/assets/fonts/cormorant-garamond-latin-600-normal.woff2",
  "/assets/fonts/cormorant-garamond-latin-700-normal.woff2",
  "/assets/fonts/inter-latin-400-normal.woff2",
  "/assets/fonts/inter-latin-500-normal.woff2",
  "/assets/fonts/inter-latin-600-normal.woff2",
  "/assets/fonts/inter-latin-700-normal.woff2",
  "/assets/fonts/noto-sans-devanagari-400-normal.woff2",
  "/assets/fonts/noto-sans-devanagari-500-normal.woff2",
  "/assets/fonts/noto-sans-devanagari-600-normal.woff2",
  "/assets/fonts/noto-sans-devanagari-700-normal.woff2",
  "/assets/fonts/noto-sans-devanagari-latin-400-normal.woff2"
];

const SHELL_SET = new Set(SHELL);

function isDeniedPath(pathname) {
  if (pathname.indexOf("/api/") === 0) return true;
  if (/\\.(mp3|m4a|wav|ogg|aac|flac|mp4|webm|m3u8)(?:$|\\?)/i.test(pathname)) return true;
  if (/\\/(?:audio|media|practice-audio|streams?)(?:\\/|$)/i.test(pathname)) return true;
  if (/\\/(?:answers?|reports?|consultations?|bookings?|payments?|profile|account)(?:\\/|$)/i.test(pathname)) return true;
  if (pathname.indexOf("/app/assessment") === 0) return true;
  if (pathname.indexOf("/app/payments") === 0) return true;
  if (pathname.indexOf("/app/account") === 0) return true;
  return false;
}

function isAppShellAsset(pathname) {
  if (SHELL_SET.has(pathname)) return true;
  if (pathname.indexOf("/assets/app/") === 0) return true;
  if (pathname.indexOf("/assets/fonts/") === 0) return true;
  if (pathname === "/assets/css/tokens.css" || pathname === "/assets/favicon.svg") return true;
  if (pathname === "/js/auth-return.js" || pathname === "/js/auth-api.js" || pathname === "/js/auth-forms.js") return true;
  if (pathname === "/js/onboarding-suggestions.js" || pathname === "/js/onboarding.js") return true;
  if (pathname === "/js/account.js") return true;
  if (pathname === "/css/auth-forms.css" || pathname === "/css/onboarding.css" || pathname === "/css/account.css") return true;
  if (pathname === "/app/css/app.css" || pathname === "/app/js/app.js") return true;
  if (pathname.indexOf("/app/i18n/") === 0) return true;
  if (pathname === "/app/manifest.webmanifest") return true;
  return false;
}

function isAppPage(request, pathname) {
  if (request.mode === "navigate") return true;
  const accept = request.headers.get("accept") || "";
  if (accept.indexOf("text/html") !== -1) return true;
  if (pathname === "/app" || pathname === "/app/") return true;
  if (pathname.indexOf("/app/") === 0 && (pathname.endsWith("/") || pathname.endsWith(".html"))) return true;
  return false;
}

function shouldHandle(pathname) {
  if (pathname.indexOf("/app/") === 0 || pathname === "/app") return true;
  if (pathname.indexOf("/assets/app/") === 0) return true;
  if (pathname.indexOf("/assets/fonts/") === 0) return true;
  if (pathname === "/assets/css/tokens.css" || pathname === "/assets/favicon.svg") return true;
  if (pathname === "/js/auth-return.js" || pathname === "/js/auth-api.js" || pathname === "/js/auth-forms.js") return true;
  if (pathname === "/js/onboarding-suggestions.js" || pathname === "/js/onboarding.js") return true;
  if (pathname === "/js/account.js") return true;
  if (pathname === "/css/auth-forms.css" || pathname === "/css/onboarding.css" || pathname === "/css/account.css") return true;
  return false;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!shouldHandle(url.pathname)) return;
  if (isDeniedPath(url.pathname)) return;

  // Network first for pages. Never write non-shell HTML into the cache.
  if (isAppPage(request, url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((response) => response)
        .catch(() =>
          caches.match(request).then((cached) => cached || caches.match(OFFLINE_HELP))
        )
    );
    return;
  }

  // Shell assets, logo, icons and fonts: prefer versioned precache.
  if (isAppShellAsset(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok && SHELL_SET.has(url.pathname)) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
  }
});
`;

const manifest = {
  name: "CureSoulLife",
  short_name: "CureSoulLife",
  description: "CureSoulLife member shell. Coming Soon areas only.",
  id: "/app/",
  scope: "/app/",
  start_url: "/app/",
  display: "standalone",
  background_color: "#F7F3E8",
  theme_color: "#041719",
  lang: "en",
  icons: [
    { src: "/assets/app/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/assets/app/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/assets/app/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
    { src: "/assets/app/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
  ]
};

fs.mkdirSync(appRoot, { recursive: true });
fs.mkdirSync(path.join(appRoot, "css"), { recursive: true });
fs.mkdirSync(path.join(appRoot, "js"), { recursive: true });
for (const route of routes) {
  const dest = path.join(appRoot, route.file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, shellPage(route), "utf8");
  console.log("wrote app/" + route.file);
}
// CSS / JS / SW are maintained as source files under app/ — do not overwrite from stale templates.
void css;
void js;
void sw;
fs.writeFileSync(path.join(appRoot, "manifest.webmanifest"), JSON.stringify(manifest, null, 2), "utf8");
const swVersion = stampServiceWorker(root);
console.log("wrote app HTML pages + manifest (css/js/sw left as source files)");
console.log("stamped app/sw.js " + swVersion);
