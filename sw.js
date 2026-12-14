/* ==========================================================================
   Tokyo 8 Days — Offline-First Service Worker
   ========================================================================== */

const CACHE_NAME = "tokyo-8-days-v48";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./data.js",
  "./app.js",
  "./firebase-config.js",
  "./cloud.js",
  "./manifest.json",
  "./assets/icon-180.png",
  "./assets/icon-512.png",
  "./assets/tokyo-hero.jpg",
  "./assets/tokyo-shrine.jpg",
  "./assets/tokyo-fuji.jpg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);

  // Firebase SDK modules are versioned and immutable: cache-first so cloud
  // sync can start (and use Firestore's offline cache) without a connection.
  if (url.origin === "https://www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(event.request).then(
          (cached) =>
            cached ||
            fetch(event.request).then((response) => {
              if (response && response.ok) cache.put(event.request, response.clone());
              return response;
            })
        )
      )
    );
    return;
  }

  // Map libraries on unpkg are pinned to exact versions: cache-first, so the real map
  // comes up instantly on later visits and even without a signal.
  if (url.origin === "https://unpkg.com") {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(event.request).then(
          (cached) =>
            cached ||
            fetch(event.request).then((response) => {
              if (response && response.ok) cache.put(event.request, response.clone());
              return response;
            })
        )
      )
    );
    return;
  }

  // Web fonts: font files never change (cache-first); the small stylesheet is served from
  // cache and refreshed in the background.
  if (url.origin === "https://fonts.gstatic.com" || url.origin === "https://fonts.googleapis.com") {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(event.request).then((cached) => {
          if (cached && url.origin === "https://fonts.gstatic.com") return cached;
          const network = fetch(event.request)
            .then((response) => {
              if (response && (response.ok || response.type === "opaque")) cache.put(event.request, response.clone());
              return response;
            })
            .catch(() => cached);
          return cached || network;
        })
      )
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Firebase Hosting reserved paths (Google sign-in handler, SDK init):
  // always straight to the network, never cached.
  if (url.pathname.startsWith("/__/")) return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const fetchPromise = fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || fetchPromise;
    })
  );
});
