// Small on purpose. Only two things are touched:
//  - /assets/* files, whose names change with their content, are kept on the phone;
//  - the dashboard's own pages get a readable notice when there's no connection.
// Short links are never intercepted, so every click still reaches the server.
const CACHE = "assets-v1";
const MAX_FILES = 80;
const APP = /^\/(dashboard|links|domains|apikeys|account|admin)(\/|$)/;
const OFFLINE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title><style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;min-height:100dvh;margin:0;display:grid;place-content:center;text-align:center;padding:24px;gap:12px}a{color:inherit;font-weight:600}</style><p>ไม่มีอินเทอร์เน็ต<br>No connection</p><a href="">ลองใหม่ · Try again</a>`;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

async function asset(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) {
    await cache.put(request, res.clone());
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_FILES)).map((k) => cache.delete(k)));
  }
  return res;
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/assets/")) {
    e.respondWith(asset(e.request));
  } else if (e.request.mode === "navigate" && APP.test(url.pathname)) {
    e.respondWith(
      fetch(e.request).catch(
        () => new Response(OFFLINE, { headers: { "content-type": "text/html; charset=utf-8" } }),
      ),
    );
  }
});
