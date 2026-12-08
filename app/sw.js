const CACHE = "csl-app-shell-v1";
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
