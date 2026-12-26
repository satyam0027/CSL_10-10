const CACHE_VERSION = "csl-app-shell-3ddeb39e8d27eccd";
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
  if (pathname.indexOf("/app/appointments") === 0) return true;
  if (pathname.indexOf("/app/progress") === 0) return true;
  if (pathname.indexOf("/app/practices/history") === 0) return true;
  if (pathname.indexOf("/app/membership") === 0) return true;
  if (/\/notifications?(?:\/|$)/i.test(pathname)) return true;
  return false;
}

function isCacheFirstAsset(pathname) {
  if (pathname.indexOf("/assets/fonts/") === 0) return true;
  if (pathname.indexOf("/assets/app/") === 0) return true;
  if (pathname === "/assets/favicon.svg") return true;
  return /\.(?:png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf)$/i.test(pathname);
}

function isNetworkFirstAsset(pathname) {
  if (pathname.endsWith(".js") || pathname.endsWith(".css")) return true;
  if (pathname.indexOf("/app/i18n/") === 0) return true;
  if (pathname === "/app/manifest.webmanifest") return true;
  return false;
}

function isAppPage(request, pathname) {
  if (request.mode === "navigate") return true;
  const accept = request.headers.get("accept") || "";
  if (accept.indexOf("text/html") !== -1) return true;
  if (pathname === "/app" || pathname === "/app/") return true;
  if (pathname.startsWith("/app/") && (pathname.endsWith("/") || pathname.endsWith(".html"))) return true;
  return false;
}

function shouldHandle(pathname) {
  if (pathname.startsWith("/app/") || pathname === "/app") return true;
  if (pathname.startsWith("/js/") && pathname.endsWith(".js")) return true;
  if (pathname.startsWith("/css/") && pathname.endsWith(".css")) return true;
  if (pathname.startsWith("/assets/css/") && pathname.endsWith(".css")) return true;
  if (pathname.startsWith("/assets/app/")) return true;
  if (pathname.startsWith("/assets/fonts/")) return true;
  if (pathname === "/assets/favicon.svg") return true;
  return false;
}

function putOk(request, response) {
  if (!response || !response.ok) return;
  const copy = response.clone();
  caches.open(CACHE).then((cache) => cache.put(request, copy));
}

function networkFirst(request, offlineHelp) {
  return fetch(request)
    .then((response) => {
      putOk(request, response);
      return response;
    })
    .catch(() =>
      caches.match(request).then((cached) => {
        if (cached) return cached;
        if (offlineHelp) return caches.match(OFFLINE_HELP);
        return Response.error();
      })
    );
}

function cacheFirst(request) {
  return caches.match(request).then((cached) => {
    if (cached) return cached;
    return fetch(request).then((response) => {
      putOk(request, response);
      return response;
    });
  });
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
  // Never cache API. Leave /api/* to the network with no service-worker cache.
  if (url.pathname.indexOf("/api/") === 0 || url.pathname === "/api") return;
  if (!shouldHandle(url.pathname)) return;
  if (isDeniedPath(url.pathname)) return;

  if (isAppPage(request, url.pathname)) {
    event.respondWith(networkFirst(request, true));
    return;
  }

  if (isCacheFirstAsset(url.pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (isNetworkFirstAsset(url.pathname)) {
    event.respondWith(networkFirst(request, false));
  }
});
