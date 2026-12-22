/*
    Network-first: every launch with a connection gets the latest deploy; the cache is only a fallback for offline
    or a network slower than TIMEOUT_MS.
*/
const CACHE = 'drumnotes';
const TIMEOUT_MS = 2000;
const ASSETS = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icons/icon-180.png',
                'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE)
        .then(cache => cache.addAll(ASSETS.map(url => new Request(url, { cache: 'reload' }))))
        .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
    const req = event.request;
    if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;

    /*
        cache: 'no-cache' revalidates past GitHub Pages' 10-minute max-age. A navigate-mode Request cannot be
        re-wrapped with an init object, hence the bare URL for navigations.
    */
    const network = fetch(req.mode === 'navigate' ? req.url : req, { cache: 'no-cache' }).then(async res => {
        if (res.ok) await (await caches.open(CACHE)).put(req, res.clone());
        return res;
    });
    event.waitUntil(network.catch(() => {}));

    event.respondWith((async () => {
        const timeout = new Promise(resolve => setTimeout(resolve, TIMEOUT_MS));
        const fresh = await Promise.race([network, timeout]).catch(() => null);
        return fresh ?? await caches.match(req, { ignoreSearch: true }) ?? network;
    })());
});
