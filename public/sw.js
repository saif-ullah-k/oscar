/*
 * Bina Net — service worker.
 *
 * The app has to open with no network at all, because that is the normal case:
 * a Lady Health Worker in UC Jhok Sharif has no signal for most of her round.
 * So the shell is precached and served cache-first; the network is treated as
 * an optional bonus that may arrive later.
 *
 * Plain JavaScript on purpose — no build step, no bundler, nothing that can
 * silently stop being generated.
 *
 * Strategy per request:
 *   navigation (HTML)   cache-first, revalidate in the background
 *   /_next/static/*     cache-first (content-hashed, immutable)
 *   same-origin assets  stale-while-revalidate
 *   /api/*              network-first, never cached; on failure a JSON 503
 *                       carrying offline: true so the client can queue instead
 *                       of showing a browser error page
 *   cross-origin        left entirely alone
 */

/* eslint-disable no-restricted-globals */

const VERSION = "v2"; // v2: fixed navigation falling back to the "/" shell and corrupting it
const SHELL_CACHE = `binanet-shell-${VERSION}`;
const ASSET_CACHE = `binanet-assets-${VERSION}`;
const CURRENT_CACHES = [SHELL_CACHE, ASSET_CACHE];

/**
 * The app shell.
 *
 * Every visit route is precached, not just "/". These five pages ARE the job:
 * if /visit/malnutrition is not on the device, the worker cannot screen a
 * child in a village with no signal, which is the entire purpose of the app.
 * Both the bare and trailing-slash forms are listed because the Android build
 * exports with trailingSlash and the server build does not.
 */
const PRECACHE_URLS = [
  "/",
  "/visit/malnutrition",
  "/visit/malnutrition/",
  "/visit/pneumonia",
  "/visit/pneumonia/",
  "/visit/pregnancy",
  "/visit/pregnancy/",
  "/visit/newborn",
  "/visit/newborn/",
  "/visit/immunisation",
  "/visit/immunisation/",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/favicon.ico",
];

const API_TIMEOUT_MS = 20000;

/* ------------------------------------------------------------------ */
/* Install — precache, tolerating anything that is not there yet      */
/* ------------------------------------------------------------------ */

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // Deliberately NOT cache.addAll(): one missing file (icons are produced
      // by a different part of the project) would reject the whole install and
      // leave the app with no offline shell at all.
      await Promise.all(
        PRECACHE_URLS.map(async (url) => {
          try {
            const response = await fetch(new Request(url, { cache: "reload" }));
            if (response && response.ok) await cache.put(url, response.clone());
          } catch (err) {
            // Offline during install, or the file does not exist. Fine.
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

/* ------------------------------------------------------------------ */
/* Activate — drop old versions, take over open tabs                  */
/* ------------------------------------------------------------------ */

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith("binanet-") && !CURRENT_CACHES.includes(name))
          .map((name) => caches.delete(name)),
      );
      if (self.registration.navigationPreload) {
        try {
          await self.registration.navigationPreload.disable();
        } catch (err) {
          /* not supported */
        }
      }
      await self.clients.claim();
    })(),
  );
});

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data) return;
  const type = typeof data === "string" ? data : data.type;

  if (type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }

  if (type === "PING" && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ type: "PONG", version: VERSION });
  }
});

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function isCacheable(response) {
  return (
    response &&
    response.status === 200 &&
    // "opaque" cross-origin responses and partial content are not useful here.
    response.type !== "opaque" &&
    !response.headers.get("content-range")
  );
}

async function putSafe(cacheName, request, response) {
  if (!isCacheable(response)) return;
  try {
    const cache = await caches.open(cacheName);
    await cache.put(request, response.clone());
  } catch (err) {
    // Quota exceeded. The worker's visit data in IndexedDB matters far more
    // than a cached asset, so we just give up on caching this one.
  }
}

function offlineApiResponse(pathname) {
  // Sindhi primary, Urdu secondary — there is no English UI in this app.
  return new Response(
    JSON.stringify({
      offline: true,
      path: pathname,
      error: "offline",
      message: {
        sd: "نيٽ ورڪ موجود ناهي ـ ڄاڻ فون ۾ محفوظ آهي، سگنل ملڻ تي پاڻمرادو موڪلي ويندي.",
        ur: "نیٹ ورک موجود نہیں ـ ریکارڈ فون میں محفوظ ہے، سگنل ملنے پر خود بھیج دیا جائے گا۔",
      },
    }),
    {
      status: 503,
      statusText: "Offline",
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-binanet-offline": "1",
      },
    },
  );
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/* ------------------------------------------------------------------ */
/* Strategies                                                          */
/* ------------------------------------------------------------------ */

/** Network-first, no caching, graceful offline JSON. */
async function handleApi(request, url) {
  try {
    const response = await withTimeout(fetch(request), API_TIMEOUT_MS);
    return response;
  } catch (err) {
    return offlineApiResponse(url.pathname);
  }
}

/**
 * Cache-first for navigations so the app opens instantly and offline, with a
 * background revalidation so a deployed update is picked up next launch.
 */
async function handleNavigation(request) {
  const cache = await caches.open(SHELL_CACHE);

  // Match THIS url only. Never substitute the "/" shell for a route we have
  // simply not cached yet: doing so served the home screen for every
  // /visit/* route, because those are never precached.
  const cached = await cache.match(request, { ignoreSearch: true });

  if (cached) {
    // Revalidate this url in the background, without blocking the paint.
    void (async () => {
      try {
        const fresh = await fetch(new Request(request.url, { cache: "no-cache" }));
        // Only ever write back under the url we fetched. Writing another
        // route's document into "/" corrupted the shell.
        if (isCacheable(fresh)) await cache.put(request, fresh.clone());
      } catch (err) {
        /* offline; the cached copy stands */
      }
    })();
    return cached;
  }

  try {
    const fresh = await fetch(request);
    await putSafe(SHELL_CACHE, request, fresh);
    return fresh;
  } catch (err) {
    // Network genuinely failed and we have no copy of this route. NOW the
    // shell is the right answer: the app boots and client-side routing can
    // take over, which is the whole point of an offline-first shell.
    const shell = await cache.match("/");
    if (shell) return shell;
    return new Response(
      "<!doctype html><html lang='sd' dir='rtl'><head><meta charset='utf-8'>" +
        "<meta name='viewport' content='width=device-width,initial-scale=1'>" +
        "<title>بينا نيٽ</title></head>" +
        "<body style='margin:0;display:grid;place-items:center;min-height:100vh;" +
        "background:#0d6a5a;color:#fff;font-size:20px;text-align:center;padding:24px'>" +
        "<p>ايپ هيٺ ڪرڻ لاءِ هڪ ڀيرو انٽرنيٽ گهربل آهي.<br>" +
        "ایپ انسٹال کرنے کے لیے ایک بار انٹرنیٹ درکار ہے۔</p></body></html>",
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
    );
  }
}

/** Content-hashed build output: safe to serve from cache forever. */
async function handleImmutable(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const fresh = await fetch(request);
  await putSafe(ASSET_CACHE, request, fresh);
  return fresh;
}

/** Everything else same-origin: serve the copy, refresh it behind the scenes. */
async function handleAsset(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);

  const network = fetch(request)
    .then(async (response) => {
      await putSafe(ASSET_CACHE, request, response);
      return response;
    })
    .catch(() => null);

  if (cached) {
    void network;
    return cached;
  }

  const fresh = await network;
  if (fresh) return fresh;

  const shell = await caches.open(SHELL_CACHE).then((c) => c.match("/"));
  if (request.destination === "document" && shell) return shell;

  return new Response("", { status: 504, statusText: "Offline" });
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

self.addEventListener("fetch", (event) => {
  const request = event.request;

  // Only GET is cacheable; a POST to /api/sync must reach the network
  // untouched so the sync client can see the real failure and retry.
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch (err) {
    return;
  }

  if (url.origin !== self.location.origin) return; // never touch third parties
  if (url.pathname.startsWith("/_next/webpack-hmr")) return; // dev only

  if (url.pathname.startsWith("/api/")) {
    event.respondWith(handleApi(request, url));
    return;
  }

  if (request.mode === "navigate" || request.destination === "document") {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(handleImmutable(request));
    return;
  }

  event.respondWith(handleAsset(request));
});
