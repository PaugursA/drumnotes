/*
    Stale-while-revalidate: the app opens instantly from cache, and the fresh copy fetched in the background
    is served on the next launch. No version bump is needed on deploy.
*/
const CACHE = 'drumnotes';
const ASSETS = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icons/icon-180.png',
                'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
    const req = event.request;
    if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;

    const network = fetch(req).then(async res => {
        if (res.ok) await (await caches.open(CACHE)).put(req, res.clone());
        return res;
    });
    event.waitUntil(network.catch(() => {}));
    event.respondWith(caches.match(req, { ignoreSearch: true }).then(cached => cached || network));
});
