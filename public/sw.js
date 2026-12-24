/* Service worker IMBS POS: shell & aset statis untuk mode offline (PWA). */
const CACHE = "imbs-pos-shell-v1";
const PRECACHE = ["/offline.html", "/manifest.webmanifest", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Data API dan layar tamu waktu nyata tidak di-cache.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/pos/display")) return;

  if (req.mode === "navigate") {
    // Network-first: halaman selalu segar; bila offline tampilkan halaman cadangan.
    event.respondWith(
      fetch(req).catch(() =>
        caches.match("/offline.html").then((cached) => cached || new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } }))
      )
    );
    return;
  }

  // Aset statis: cache-first dengan pembaruan di belakang.
  if (url.pathname.startsWith("/_next/static/") || url.pathname === "/icon.svg" || url.pathname === "/manifest.webmanifest") {
    event.respondWith(
      caches.match(req).then((cached) => {
        const network = fetch(req)
          .then((res) => {
            if (res.ok) caches.open(CACHE).then((cache) => cache.put(req, res.clone()));
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
  }
});
