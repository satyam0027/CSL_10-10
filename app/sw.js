const CACHE_VERSION = "csl-app-shell-v17";
const CACHE = CACHE_VERSION;
const OFFLINE_HELP = "/app/offline.html";

// Precache only the public member shell chrome, logo/icons, fonts and offline help.
// Never cache API responses, notification bodies, account data, or assessment answers.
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
  "/js/member-activity.js",
  "/js/auth-forms.js",
  "/js/onboarding-suggestions.js",
  "/js/onboarding.js",
  "/js/account.js",
  "/js/practice-mini-bar.js",
  "/js/practice-library.js",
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
  // Never cache API or private member surfaces.
  if (pathname.indexOf("/api/") === 0 || pathname === "/api") return true;
  if (/\.(mp3|m4a|wav|ogg|aac|flac|mp4|webm|m3u8)(?:$|\?)/i.test(pathname)) return true;
  if (/\/(?:audio|media|practice-audio|streams?)(?:\/|$)/i.test(pathname)) return true;
  if (/\/(?:answers?|reports?|consultations?|bookings?|payments?|profile|account|admin)(?:\/|$)/i.test(pathname)) return true;
  if (pathname.indexOf("/app/assessment") === 0) return true;
  if (pathname.indexOf("/app/payments") === 0) return true;
  if (pathname.indexOf("/app/account") === 0) return true;
  if (pathname.indexOf("/app/admin") === 0) return true;
  if (pathname.indexOf("/app/onboarding") === 0) return true;
  if (pathname.indexOf("/app/experts") === 0) return true;
  if (pathname.indexOf("/app/progress") === 0) return true;
  if (pathname.indexOf("/app/practices/history") === 0) return true;
  if (pathname.indexOf("/app/membership") === 0) return true;
  if (/\/notifications?(?:\/|$)/i.test(pathname)) return true;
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
  if (pathname === "/js/practice-mini-bar.js") return true;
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
  if (pathname === "/js/practice-mini-bar.js") return true;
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
