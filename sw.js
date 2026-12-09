/* os.404x.io service worker.
   - Page shell (HTML, CSS, JS, fonts, logos) is precached and served
     stale-while-revalidate, so repeat visits open instantly and work offline.
   - Catalogue data (data/*.json, feed.xml) is network-first with the cached copy
     as the offline fallback, so versions and checksums are never stale online.
   - Cross-origin requests (mirrors, Microsoft, Cloudflare's /cdn-cgi/) are not touched.
   The deploy workflow replaces __BUILD__ with the commit hash, which retires old caches. */
const VERSION = 'iso-__BUILD__';
const SHELL = [
    '/', '/index.html', '/windows.html', '/iso.html', '/tools.html', '/vm-builder.html', '/unattend.html', '/postinstall.html', '/api.html', '/office.html', '/chocolatey.html', '/activation.html', '/404.html',
    '/css/style.css?v=__BUILD__', '/css/hub.css?v=__BUILD__',
    '/js/ui.js?v=__BUILD__', '/js/i18n.js?v=__BUILD__', '/js/logos.js?v=__BUILD__', '/js/nav.js?v=__BUILD__', '/js/palette.js?v=__BUILD__', '/js/hub.js?v=__BUILD__', '/js/iso.js?v=__BUILD__', '/js/msdl.js?v=__BUILD__', '/js/choco.js?v=__BUILD__', '/js/tools.js?v=__BUILD__',
    '/fonts/jetbrains-mono-latin.woff2', '/fonts/space-grotesk-latin.woff2',
    '/favicon.svg', '/manifest.webmanifest',
];

/** Cache a response without its redirect flag (Pages turns /x.html into /x). */
async function store(cache, request, response) {
    if (!response || !response.ok || response.type === 'opaque') return;
    const clean = response.redirected
        ? new Response(await response.clone().blob(), { status: response.status, statusText: response.statusText, headers: response.headers })
        : response.clone();
    await cache.put(request, clean);
}

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(VERSION);
        // One missing file must not abort the whole install.
        await Promise.all(SHELL.map(async (url) => {
            try {
                await store(cache, url, await fetch(url, { cache: 'reload' }));
            } catch {
                /* offline during install: cached on first use instead */
            }
        }));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(keys.filter((key) => key.startsWith('iso-') && key !== VERSION).map((key) => caches.delete(key)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/cdn-cgi/')) return;

    const isData = url.pathname.startsWith('/data/') || url.pathname === '/feed.xml';
    event.respondWith((async () => {
        const cache = await caches.open(VERSION);
        if (isData || request.mode === 'navigate') {
            try {
                const fresh = await fetch(request);
                event.waitUntil(store(cache, request, fresh.clone()));
                return fresh;
            } catch {
                const cached = await cache.match(request, { ignoreSearch: true })
                    ?? (request.mode === 'navigate' ? await cache.match(url.pathname.endsWith('.html') ? url.pathname : `${url.pathname.replace(/\/$/, '') || ''}.html`) : null)
                    ?? (request.mode === 'navigate' ? await cache.match('/index.html') : null);
                return cached ?? Response.error();
            }
        }
        const cached = await cache.match(request);
        const refresh = fetch(request).then((fresh) => store(cache, request, fresh.clone()).then(() => fresh)).catch(() => null);
        if (cached) {
            event.waitUntil(refresh);
            return cached;
        }
        return (await refresh) ?? Response.error();
    })());
});
