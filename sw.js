/* ==========================================================================
   Tokyo 8 Days — Offline-First Service Worker
   ========================================================================== */

const CACHE_NAME = "tokyo-8-days-v6";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./data.js",
  "./app.js",
  "./manifest.json",
  "./assets/icon-180.png",
  "./assets/icon-512.png",
  "./assets/tokyo-hero.jpg",
  "./assets/tokyo-shrine.jpg",
  "./assets/tokyo-fuji.jpg",
  "./assets/day1-shinjuku.jpg",
  "./assets/day4-oshino.jpg",
  "./assets/day5-asakusa.jpg",
  "./assets/day6-shibuya.jpg",
  "./assets/day7-enoshima.jpg",
  "./assets/day8-narita.jpg"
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
  if (url.origin !== self.location.origin) return;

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
