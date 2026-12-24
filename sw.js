/* ==========================================================================
   Service Worker (network-first code, offline fallback)
   ========================================================================== */

const CACHE_NAME = "tokyo-8-days-v141";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./data.js",
  "./landmarks.js",
  "./trip-import.js",
  "./app.js",
  "./firebase-config.js",
  "./cloud.js",
  "./manifest.json",
  "./assets/icon-180.png",
  "./assets/icon-512.png",
  "./assets/tokyo-hero.jpg",
  "./assets/tokyo-shrine.jpg",
  "./assets/tokyo-fuji.jpg",
  "./assets/airlines/ci.png",
  "./assets/airlines/br.png",
  "./assets/airlines/jx.png",
  "./assets/airlines/it.png"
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

  // Page, scripts, styles and data: network first, so after a deploy the page and
  // its scripts always arrive as one matching set (a stale app.js next to a fresh
  // index.html left new buttons without their handlers). On a weak signal (subway)
  // or offline, fall back to the cached copy after a short wait.
  const isNavigation = event.request.mode === "navigate";
  const isCode = isNavigation || url.pathname.endsWith("/") || /\.(?:html|js|css|json)$/.test(url.pathname);
  if (isCode) {
    event.respondWith(networkFirst(event.request, url, isNavigation));
    return;
  }

  // Images and other assets rarely change: cached copy first, refreshed in the background.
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

const NETWORK_TIMEOUT_MS = 4000;

async function networkFirst(request, url, isNavigation) {
  const cache = await caches.open(CACHE_NAME);
  // "no-cache" makes the browser revalidate instead of reusing its own HTTP
  // cache (a CDN in front, like GitHub Pages', may still serve its copy briefly).
  const network = fetch(url.href, { cache: "no-cache", credentials: "same-origin" }).then((response) => {
    if (response && response.status === 200) cache.put(request, response.clone());
    return response;
  });
  // Share links carry ?query on the page URL: any cached copy of the page will do offline.
  const cached =
    (await cache.match(request, { ignoreSearch: isNavigation })) ||
    (isNavigation ? await cache.match("./index.html") : undefined);

  if (!cached) {
    try {
      return await network;
    } catch {
      return Response.error();
    }
  }
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS));
  const fresh = await Promise.race([network.catch(() => null), timeout]);
  return fresh && fresh.ok ? fresh : cached;
}
