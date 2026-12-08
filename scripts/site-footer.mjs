/** Shared site footer markup. Keep full HTML in every page; sync with scripts/sync-footer.mjs */

export const FOOTER_START = "<!-- site-footer:start -->";
export const FOOTER_END = "<!-- site-footer:end -->";

/** @type {Array<[string, Array<[string, string, string?]>]>} */
export const FOOTER_COLUMNS = [
  ["Institution", [
    ["about/index.html", "About Us"],
    ["about/index.html#vision", "Vision & Mission"],
    ["about/founder/index.html", "Founder"],
    ["research/index.html", "Research"],
    ["community/global-network/index.html", "Global Network"]
  ]],
  ["Learn & Practice", [
    ["human-operating-system/index.html", "Human Operating System™"],
    ["knowledge/index.html", "Knowledge Library"],
    ["guided-practices/index.html", "Guided Practices"],
    ["yoga-ayurveda/index.html", "Yoga & Ayurveda"],
    ["programs/life-reset-check-in/index.html", "Life Reset Check-in"]
  ]],
  ["Guidance & Education", [
    ["guidance/free-expert/index.html", "Expert Guidance"],
    ["mentorship/index.html", "Personal Mentorship"],
    ["academy/index.html", "Academy"],
    ["academy/index.html", "Courses"],
    ["programs/index.html", "Transformation Programs"]
  ]],
  ["Member Support", [
    ["register/index.html", "Join Free", "join_free"],
    ["login/index.html", "Member Login", "login"],
    ["my-account/index.html", "My Account"],
    ["help/index.html", "Help & Support"],
    ["contact/index.html", "Contact Us"]
  ]],
  ["Legal & Policies", [
    ["privacy-policy/index.html", "Privacy Policy"],
    ["terms-of-use/index.html", "Terms of Use"],
    ["wellness-disclaimer/index.html", "Disclaimer"],
    ["refund-cancellation/index.html", "Refund & Cancellation"]
  ]]
];

function pfx(depth) {
  return "../".repeat(depth);
}

function resolve(depth, href) {
  return `${pfx(depth)}${href}`;
}

/**
 * Full footer HTML for a page at the given depth.
 * Does not publish company or foundation registration details.
 * @param {number} depth
 */
export function buildFooterHtml(depth) {
  const cols = FOOTER_COLUMNS.map(([heading, links]) => `
        <nav class="footer-nav" aria-label="${heading}">
          <h2 class="footer-heading">${heading}</h2>
          ${links.map(([route, label, ga]) => `<a href="${resolve(depth, route)}"${ga ? ` data-ga-event="${ga}"` : ""}>${label}</a>`).join("")}
        </nav>`).join("");

  return `${FOOTER_START}
  <footer class="site-footer" data-footer>
    <div class="container footer-shell">
      <div class="footer-brand">
        <p class="footer-name">CureSoulLife</p>
        <p class="footer-role">Global Human Transformation Institution</p>
        <p class="footer-mantra">Heal. Grow. Awaken. Transform.</p>
      </div>
      <div class="footer-columns">
        ${cols}
      </div>
      <div class="footer-bottom">
        <p class="footer-copy">© CureSoulLife.org · सृजन, साधना और मोक्ष</p>
      </div>
    </div>
  </footer>
${FOOTER_END}`;
}

/** Auth-related Coming Soon page still generated from the footer set. */
export const FOOTER_COMING_SOON_PAGES = [
  {
    file: "my-account/index.html",
    depth: 1,
    current: "",
    title: "My Account | CureSoulLife",
    description: "Member account access is coming soon. Login and registration are not available yet.",
    h1: "My Account",
    lede: "Member account tools are not available yet. When real authentication exists, this page will open your dashboard and profile. There is no fake account form here.",
    canonical: "https://curesoullife.org/my-account",
    withForm: false,
    extraLinks: [
      ["login/index.html", "Member Login"],
      ["register/index.html", "Join Free"],
      ["help/index.html", "Help & Support"]
    ]
  }
];
