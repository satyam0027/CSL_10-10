import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appRoot = path.join(root, "app");

const routes = [
  { file: "index.html", title: "Home", nav: "home", heading: "Your journey shell", blurb: "Member dashboard shell. No account data is stored or shown here yet." },
  { file: "practices/index.html", title: "Practice", nav: "practice", heading: "Practices", blurb: "Guided practices will appear here when authenticated access opens. Shell only." },
  { file: "learn/index.html", title: "Learn", nav: "learn", heading: "Learn", blurb: "This area will hold learning topics (planned capacity: 60). No topic content is loaded yet." },
  { file: "assessment/index.html", title: "Assessment", nav: "home", heading: "Assessment", blurb: "Life Reset Check-in and related assessments will connect here later. No results or user data are stored in this shell." },
  { file: "experts/index.html", title: "Experts", nav: "home", heading: "Experts", blurb: "Expert guidance pathways will appear here when verified. No expert profiles or bookings are published in this shell." },
  { file: "academy/index.html", title: "Academy", nav: "learn", heading: "Academy", blurb: "Academy courses will appear here when published. No enrolment or payment data is stored here." },
  { file: "mentorship/index.html", title: "Mentorship", nav: "home", heading: "Mentorship", blurb: "Mentorship requests will connect here later. Shell only." },
  { file: "programs/index.html", title: "Programs", nav: "home", heading: "Programs", blurb: "Program participation details will appear here when accounts exist. Shell only." },
  { file: "membership/index.html", title: "Membership", nav: "profile", heading: "Membership", blurb: "Membership status will appear here when accounts open. No paid tiers are sold in this shell." },
  { file: "progress/index.html", title: "Progress", nav: "home", heading: "Progress", blurb: "Progress tracking will appear here later. This shell does not store personal progress data." },
  { file: "payments/index.html", title: "Payments", nav: "profile", heading: "Payments", blurb: "Payment history will appear here only when a real payment system exists. This shell does not process or cache payment data." },
  { file: "account/index.html", title: "Profile", nav: "profile", heading: "Profile", blurb: "Account settings will appear here when authentication exists. No personal profile data is stored in this shell." },
  { file: "offline.html", title: "Offline", nav: "home", heading: "You are offline", blurb: "The member shell needs a network connection for now. No personal data was cached for offline use." }
];

const dashCards = [
  ["Today's Practice", "practices/", "Open the practice shell. No session history is stored here."],
  ["Assessment", "assessment/", "Open the assessment shell. No answers or scores are saved here."],
  ["Academy", "academy/", "Open the academy shell. No course progress is stored here."],
  ["Experts", "experts/", "Open the experts shell. No bookings are created here."],
  ["Progress", "progress/", "Open the progress shell. No personal metrics are stored here."]
];

function depthOf(file) {
  return file.split("/").length - 1;
}

function pfx(depth) {
  return depth === 0 ? "./" : "../".repeat(depth);
}

function href(depth, route) {
  if (route === "./" || route === "") return `${pfx(depth)}index.html`.replace("./index.html", "index.html");
  return `${pfx(depth)}${route}${route.endsWith(".html") || route.endsWith("/") ? "" : "/"}${route.endsWith(".html") || route.endsWith("/") ? (route.endsWith("/") ? "index.html" : "") : "index.html"}`.replace(/\/index\.html$/, "/index.html");
}

function navHref(depth, key) {
  const map = {
    home: "index.html",
    practice: "practices/index.html",
    learn: "learn/index.html",
    profile: "account/index.html"
  };
  return `${pfx(depth)}${map[key]}`;
}

function bottomNav(depth, active) {
  const items = [
    ["home", "Home"],
    ["practice", "Practice"],
    ["learn", "Learn"],
    ["profile", "Profile"]
  ];
  return `
  <nav class="app-tabbar" aria-label="Member">
    ${items.map(([key, label]) => `<a class="app-tab${active === key ? " is-active" : ""}" href="${navHref(depth, key)}"${active === key ? ` aria-current="page"` : ""}><span>${label}</span></a>`).join("")}
  </nav>`;
}

function shellPage(route) {
  const depth = depthOf(route.file);
  const base = pfx(depth);
  const isHome = route.file === "index.html";
  const isOffline = route.file === "offline.html";
  const dashboard = isHome
    ? `
    <section class="app-dash" aria-labelledby="dash-title">
      <h2 id="dash-title">Dashboard</h2>
      <div class="app-dash-grid">
        ${dashCards.map(([title, routePath, copy]) => `<a class="app-dash-card" href="${base}${routePath}index.html"><h3>${title}</h3><p>${copy}</p></a>`).join("")}
      </div>
    </section>`
    : "";
  const learnNote = route.file === "learn/index.html"
    ? `<p class="app-note">Topic slots are reserved for up to 60 learning topics. None are published in this shell.</p>`
    : "";
  const installHint = isHome
    ? `
    <section class="app-install" aria-labelledby="install-title">
      <h2 id="install-title">Optional install</h2>
      <p>Installing the member shell is optional. On a supported browser you may see an install prompt. On iPhone: share → Add to Home Screen.</p>
      <p class="app-note">This shell works over HTTPS only. It does not cache personal data.</p>
      <button type="button" class="app-btn" data-install-app hidden>Install app</button>
      <p class="app-ios-hint" data-ios-hint hidden>On iPhone Safari, open Share and choose Add to Home Screen.</p>
    </section>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${route.title} · CureSoulLife App</title>
  <meta name="description" content="CureSoulLife member shell. Coming Soon areas only. No personal data is stored on this page.">
  <meta name="robots" content="noindex,nofollow">
  <meta name="theme-color" content="#041719">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <meta name="apple-mobile-web-app-title" content="CureSoulLife">
  <link rel="manifest" href="${base}manifest.webmanifest">
  <link rel="icon" href="${base}../assets/favicon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="${base}../assets/app/apple-touch-icon.png">
  <link rel="stylesheet" href="${base}css/app.css">
</head>
<body class="app-body" data-app-shell>
  <a class="app-skip" href="#app-main">Skip to content</a>
  <header class="app-top">
    <div class="app-top-inner">
      <a class="app-brand" href="${base}index.html" aria-label="CureSoulLife app home">
        <img src="${base}../assets/app/icon-192.png" width="28" height="28" alt="">
        <span>CureSoulLife</span>
      </a>
      <a class="app-exit" href="${base}../index.html">Public site</a>
    </div>
  </header>
  <main id="app-main" class="app-main" tabindex="-1">
    <p class="app-eyebrow">Member shell · Coming Soon</p>
    <h1>${route.heading}</h1>
    <p class="app-lede">${route.blurb}</p>
    ${learnNote}
    ${isOffline ? `<p class="app-note">Retry when you are back online. <a href="${base}index.html">Return home</a></p>` : ""}
    ${dashboard}
    ${installHint}
    <section class="app-links" aria-label="Shell areas">
      <h2>Shell areas</h2>
      <ul>
        <li><a href="${base}practices/index.html">Practices</a></li>
        <li><a href="${base}learn/index.html">Learn</a></li>
        <li><a href="${base}assessment/index.html">Assessment</a></li>
        <li><a href="${base}experts/index.html">Experts</a></li>
        <li><a href="${base}academy/index.html">Academy</a></li>
        <li><a href="${base}mentorship/index.html">Mentorship</a></li>
        <li><a href="${base}programs/index.html">Programs</a></li>
        <li><a href="${base}membership/index.html">Membership</a></li>
        <li><a href="${base}progress/index.html">Progress</a></li>
        <li><a href="${base}payments/index.html">Payments</a></li>
        <li><a href="${base}account/index.html">Account</a></li>
      </ul>
    </section>
  </main>
  ${isOffline ? "" : bottomNav(depth, route.nav)}
  <script src="${base}js/app.js" defer></script>
</body>
</html>
`;
}

const css = `:root {
  --app-bg: #041719;
  --app-panel: #0b2a2d;
  --app-ivory: #F7F3E8;
  --app-gold: #E8C782;
  --app-sage: #789587;
  --app-muted: rgba(247, 243, 232, 0.72);
  --app-font: "Segoe UI", "Helvetica Neue", sans-serif;
}
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; }
body.app-body {
  font-family: var(--app-font);
  background: linear-gradient(180deg, #062226 0%, var(--app-bg) 40%, #031012 100%);
  color: var(--app-ivory);
  padding-bottom: 88px;
}
.app-skip {
  position: absolute; left: -999px; top: 0;
  background: var(--app-gold); color: var(--app-bg); padding: 8px 12px;
}
.app-skip:focus { left: 12px; z-index: 40; }
.app-top {
  position: sticky; top: 0; z-index: 20;
  backdrop-filter: blur(10px);
  background: rgba(4, 23, 25, 0.88);
  border-bottom: 1px solid rgba(232, 199, 130, 0.18);
}
.app-top-inner {
  display: flex; align-items: center; justify-content: space-between;
  max-width: 720px; margin: 0 auto; padding: 14px 16px;
}
.app-brand { display: inline-flex; gap: 10px; align-items: center; color: var(--app-ivory); text-decoration: none; font-weight: 650; }
.app-brand img { border-radius: 6px; }
.app-exit { color: var(--app-gold); text-decoration: none; font-size: 14px; }
.app-main { max-width: 720px; margin: 0 auto; padding: 28px 16px 40px; }
.app-eyebrow { margin: 0 0 8px; color: var(--app-gold); font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; }
.app-main h1 { margin: 0; font-size: clamp(28px, 6vw, 36px); line-height: 1.15; }
.app-lede { margin: 14px 0 0; color: var(--app-muted); line-height: 1.55; font-size: 16px; }
.app-note { margin-top: 14px; color: var(--app-sage); font-size: 14px; line-height: 1.5; }
.app-dash { margin-top: 28px; }
.app-dash h2, .app-install h2, .app-links h2 { margin: 0 0 12px; font-size: 18px; }
.app-dash-grid { display: grid; gap: 12px; }
@media (min-width: 640px) { .app-dash-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.app-dash-card {
  display: block; padding: 18px 16px; border-radius: 14px;
  background: var(--app-panel); color: inherit; text-decoration: none;
  border: 1px solid rgba(232, 199, 130, 0.14);
}
.app-dash-card h3 { margin: 0 0 8px; font-size: 17px; color: var(--app-gold); }
.app-dash-card p { margin: 0; color: var(--app-muted); font-size: 14px; line-height: 1.45; }
.app-install, .app-links { margin-top: 28px; }
.app-links ul { margin: 0; padding-left: 18px; color: var(--app-muted); }
.app-links a { color: var(--app-ivory); }
.app-btn {
  margin-top: 12px; border: 0; border-radius: 999px; padding: 12px 18px;
  background: var(--app-gold); color: var(--app-bg); font-weight: 700; cursor: pointer;
}
.app-ios-hint { margin-top: 10px; color: var(--app-muted); font-size: 14px; }
.app-tabbar {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 30;
  display: grid; grid-template-columns: repeat(4, 1fr);
  background: rgba(4, 23, 25, 0.96);
  border-top: 1px solid rgba(232, 199, 130, 0.18);
  padding: 8px 6px calc(8px + env(safe-area-inset-bottom));
}
.app-tab {
  display: grid; place-items: center; min-height: 48px;
  color: var(--app-muted); text-decoration: none; font-size: 12px; font-weight: 600;
}
.app-tab.is-active { color: var(--app-gold); }
`;

const js = `(() => {
  if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
    document.body.classList.add("app-insecure");
    const note = document.createElement("p");
    note.className = "app-note";
    note.textContent = "This member shell is intended for HTTPS only.";
    const main = document.getElementById("app-main");
    if (main) main.prepend(note);
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register(new URL("sw.js", window.location.origin + "/app/"), { scope: "/app/" }).catch(function () {});
  }

  var installBtn = document.querySelector("[data-install-app]");
  var iosHint = document.querySelector("[data-ios-hint]");
  var deferred;
  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    deferred = event;
    if (installBtn) installBtn.hidden = false;
  });
  if (installBtn) {
    installBtn.addEventListener("click", function () {
      if (!deferred) return;
      deferred.prompt();
      deferred.userChoice.finally(function () { deferred = null; installBtn.hidden = true; });
    });
  }
  var isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  var isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
  if (iosHint && isIos && !isStandalone) iosHint.hidden = false;
})();
`;

const sw = `const CACHE = "csl-app-shell-v1";
const SHELL = [
  "/app/",
  "/app/index.html",
  "/app/offline.html",
  "/app/css/app.css",
  "/app/js/app.js",
  "/app/manifest.webmanifest",
  "/assets/app/icon-192.png",
  "/assets/app/icon-512.png",
  "/assets/favicon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET") return;
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith("/app/") && !url.pathname.startsWith("/assets/app/") && url.pathname !== "/assets/favicon.svg") return;
  // Never intentionally cache personal/API payloads. This shell has no user-data endpoints.
  if (url.pathname.startsWith("/api/")) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request).then((response) => {
        if (response && response.ok && request.url.startsWith(self.location.origin)) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      }).catch(() => cached || caches.match("/app/offline.html"));
      return cached || network;
    })
  );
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
  background_color: "#041719",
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
fs.writeFileSync(path.join(appRoot, "css/app.css"), css, "utf8");
fs.writeFileSync(path.join(appRoot, "js/app.js"), js, "utf8");
fs.writeFileSync(path.join(appRoot, "sw.js"), sw, "utf8");
fs.writeFileSync(path.join(appRoot, "manifest.webmanifest"), JSON.stringify(manifest, null, 2), "utf8");
console.log("wrote app assets: css, js, sw, manifest");
