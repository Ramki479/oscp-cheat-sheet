/* Offline cache: app shell + generated command data. */
/* Bump VERSION whenever data/*.json or the shell changes, so returning visitors drop the
   old cache. `npm run check:cache` fails CI when a rebuilt dataset ships a stale name. */
const VERSION = "oscp-cheat-v51";
const CACHE = VERSION;
const PAGE_CONCURRENCY = 6;
const SHELL = [
  "./",
  "./index.html",
  "./assets/app.css",
  "./assets/fonts/chivo-latin.woff2",
  "./assets/fonts/jetbrains-mono-latin.woff2",
  "./assets/fonts/newsreader-latin.woff2",
  "./assets/fonts/newsreader-italic-latin.woff2",
  "./assets/app.js",
  "./assets/engine.js",
  "./assets/vars-store.js",
  "./assets/search.js",
  "./assets/manage.js",
  "./assets/machines.js",
  "./assets/guide.js",
  "./assets/evidence.js",
  "./data/index.json",
  "./data/variables.json",
  "./data/tools.json",
  "./data/meta.json",
  "./manifest.webmanifest",
  "./icons/icon.svg"
];

/**
 * The app fetches one page file per route. Precache them after the shell so a
 * reader can go fully offline, without putting 60 files on the first render's
 * critical path. Failures are tolerated: install must succeed on a flaky link.
 */
async function precachePages(cache) {
  const response = await fetch("./data/index.json", { cache: "no-store" });
  if (!response.ok) return;
  const index = await response.json();
  const urls = (index.pages || []).map((page) => `./data/pages/${page.slug}.json`);
  for (let i = 0; i < urls.length; i += PAGE_CONCURRENCY) {
    await Promise.allSettled(urls.slice(i, i + PAGE_CONCURRENCY).map((url) => cache.add(url)));
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      // Cache what we can; one missing optional asset must not break install.
      await Promise.allSettled(SHELL.map((url) => cache.add(url)));
      await precachePages(cache).catch(() => {});
      self.skipWaiting();
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Retire older caches only once this version has something cached. An
      // install that ran with no network leaves CACHE empty; deleting the
      // previous cache at that point would destroy the user's only offline copy.
      const primed = (await (await caches.open(CACHE)).keys()).length > 0;
      if (primed) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      }
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((c) => c.put("./index.html", copy)).catch(() => {});
          return response;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  if (url.pathname.endsWith(".json")) {
    // stale-while-revalidate: instant offline data, fresh data next load
    event.respondWith(
      caches.match(request).then((cached) => {
        const network = fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {});
          }
          return response;
        }).catch(() => cached);
        return cached || network;
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) =>
      cached || fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {});
        }
        return response;
      })
    )
  );
});
