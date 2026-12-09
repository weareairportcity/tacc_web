/**
 * Commune's service worker. With signal, pages always come fresh from the
 * network (so an update shows the moment someone is online) and a copy is
 * saved; with no signal, or one too weak to answer in 4 seconds, the saved
 * copy opens instead, so the last visit still works offline. Hashed
 * build files are cached for good since they never change. The check-in page is
 * kept under one address whatever pass it was opened with, so a pass scanned by
 * the camera app with no signal still opens it. Registered at "/" only on
 * commune.theairportcitychurch.com, where every path is Commune. Also shows
 * app notifications and opens the right page when one is tapped.
 */

const WORKER = `
const CACHE = "commune-v5";
const SLOW_MS = 4000;
const OFFLINE = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline · commune</title><body style="margin:0;background:#fafaf9;font:16px/1.6 Inter,ui-sans-serif,sans-serif;color:#0c0a09;display:grid;place-items:center;min-height:100vh;padding:24px;text-align:center"><div><p style="font-size:15px;font-weight:500;margin:0 0 20px;letter-spacing:-.01em">commune</p><p style="font-size:22px;margin:0 0 8px">No signal</p><p style="margin:0;color:#78716c;max-width:18em">Open this page once with signal and it will be here next time.</p></div>';

function mustBypass(url, request) {
  if (request.method !== "GET" || url.origin !== self.location.origin) return true;
  if (url.pathname.startsWith("/api/")) return true;
  if (url.pathname.includes("/paid") || url.pathname.includes("/pay/") || url.href.includes("/pay?")) return true;
  if (url.searchParams.has("reference") || url.searchParams.has("order-id") || url.searchParams.has("trxref")) return true;
  return false;
}

function canStore(res) {
  // A redirected answer can't be used to open a page later, so it isn't kept.
  return res.ok && res.type === "basic" && !res.redirected && !res.headers.get("Set-Cookie");
}

// The saved copy of a page: the check-in page is one copy whichever pass opened it.
function keyFor(u) {
  return u.pathname.endsWith("/check-in") ? u.origin + u.pathname : u.href;
}

// The app asks for the pages people will need with no signal; each is fetched once and saved.
self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type !== "warm" || !Array.isArray(data.urls)) return;
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      for (const raw of data.urls.slice(0, 8)) {
        try {
          const u = new URL(raw, self.location.origin);
          if (u.origin !== self.location.origin) continue;
          const res = await fetch(u.href, { credentials: "same-origin", headers: { Accept: "text/html" } });
          if (canStore(res)) await cache.put(keyFor(u), res);
        } catch (e) {}
      }
    }),
  );
});

// Saved copy first, then refresh the cache quietly so the next open is current.
function staleWhileRevalidate(cacheKey, request, event) {
  return caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(cacheKey);
    const revalidate = fetch(request)
      .then((res) => {
        if (canStore(res)) cache.put(cacheKey, res.clone());
        return res;
      })
      .catch(() => null);
    if (cached) {
      event.waitUntil(revalidate);
      return cached;
    }
    return revalidate;
  });
}

// Pages: the network first, saving each fresh copy. The saved copy only when the
// network fails or is too slow; the network keeps going so the copy is updated anyway.
function networkFirst(cacheKey, request, event) {
  return caches.open(CACHE).then((cache) => {
    const fresh = fetch(request).then((res) => {
      if (canStore(res)) cache.put(cacheKey, res.clone());
      return res;
    });
    event.waitUntil(fresh.catch(() => null));
    const saved = () => cache.match(cacheKey).then((hit) => hit || null);
    return new Promise((resolve) => {
      let done = false;
      const finish = (res) => {
        if (!done && res) {
          done = true;
          resolve(res);
        }
      };
      fresh.then(finish, () => saved().then((hit) => { finish(hit); if (!done) { done = true; resolve(null); } }));
      setTimeout(() => saved().then(finish), SLOW_MS);
    });
  });
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then((c) => c.add("/commune/icon-192.png").catch(() => {})));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("commune-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

// App notifications (src/lib/camp/push.ts). The Worker sends {title, body, url, tag}.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {}
  event.waitUntil(
    self.registration.showNotification(data.title || "Commune", {
      body: data.body || "",
      tag: data.tag,
      icon: "/commune/icon-192.png",
      badge: "/commune/icon-192.png",
      data: { url: data.url || "/camps" },
    }),
  );
});

// Tapping one opens the page it's about, in Commune if it's already open.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/camps", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("navigate" in c && c.url.startsWith(self.location.origin)) return c.focus().then(() => c.navigate(url));
      }
      return self.clients.openWindow(url);
    }),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (mustBypass(url, request)) return;

  const isStatic = url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/commune/");
  const isNavigate = request.mode === "navigate";
  if (!isStatic && !isNavigate) return;

  // Check-in (…/check-in?t=PASS): one copy, whichever pass opened it. The page reads the pass from the address.
  const key = isNavigate ? keyFor(url) : request;

  event.respondWith(
    (isNavigate ? networkFirst(key, request, event) : staleWhileRevalidate(key, request, event)).then(
      (res) => res || (isNavigate ? new Response(OFFLINE, { headers: { "Content-Type": "text/html; charset=utf-8" } }) : Response.error()),
    ),
  );
});
`;

// Never kept at Vercel's edge: a cached copy outlived a deploy (7 Dec 2026), so phones kept the old worker.
export const dynamic = "force-dynamic";

export function GET() {
  return new Response(WORKER, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      // A changed worker is picked up on the next visit.
      "Cache-Control": "no-cache",
      "CDN-Cache-Control": "no-store",
      "Vercel-CDN-Cache-Control": "no-store",
      "Service-Worker-Allowed": "/",
    },
  });
}