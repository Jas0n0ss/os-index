/**
 * os.404x.io download API — Cloudflare Worker + Browser Rendering.
 *
 * Requests are forwarded to a single Durable Object that owns the browser work,
 * the cache and the queue, so parallel visitors never trip the Browser
 * Rendering concurrency limit.
 *
 *   GET /skuinfo?product_id=3813&family=windows-11&arch=x64
 *   GET /proxy?product_id=3813&sku_id=27160&family=windows-11&arch=x64
 *   GET /health
 *   GET /uos/<path>.iso   302 to a fresh download link for a public UOS desktop image
 */

export { Coordinator } from './coordinator.mjs';

const CORS = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'cache-control': 'no-store',
};

const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json; charset=utf-8', ...CORS },
    });

const failure = (message, status = 502) =>
    json({ Errors: [{ Key: 'ProxyError', Value: message, Type: 8 }] }, status);

const TIMEOUT_MS = 55_000;

/* UOS desktop images are public, but UnionTech hands out each download link with a
   token that expires after about two hours, from the same API its own download page
   calls. This route asks that API for a fresh link and redirects to it. Only desktop
   images are accepted: UOS server images need registration on chinauos.com first. */
const UOS_FILE = /^(desktop-professional|education)\/[A-Za-z0-9._\/-]+\.iso$/;
const UOS_API = 'https://www.chinauos.com/api/v1/download/os';
const UOS_HOST = /^https:\/\/cdimage-download\.chinauos\.com\//;

async function uosRedirect(path) {
    const file = decodeURIComponent(path);
    if (!UOS_FILE.test(file) || file.includes('..')) return failure('Not a public UOS desktop image', 404);
    const api = new URL(UOS_API);
    api.searchParams.set('iso_name', file);
    api.searchParams.set('file_name', file);
    const response = await fetch(api, { headers: { accept: 'text/plain' } });
    const link = (await response.text()).trim();
    if (!response.ok || !UOS_HOST.test(link)) return failure('UOS did not return a download link', 502);
    return new Response(null, { status: 302, headers: { location: link, ...CORS } });
}

async function coordinate(env, task) {
    const id = env.COORDINATOR.idFromName('msdl');
    const stub = env.COORDINATOR.get(id);
    const response = await Promise.race([
        stub.fetch('https://coordinator/run', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(task),
        }),
        new Promise((_, reject) =>
            setTimeout(() => reject(Object.assign(new Error('Timed out waiting for the browser'), { timeout: true })), TIMEOUT_MS),
        ),
    ]);
    const data = await response.json();
    return data.payload;
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);

        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
        const isUos = url.pathname.startsWith('/uos/');
        if (request.method !== 'GET' && !(isUos && request.method === 'HEAD')) return failure('Use GET', 405);

        try {
            if (url.pathname === '/health') {
                return json({ ok: true, service: 'iso-api' });
            }

            if (isUos) return await uosRedirect(url.pathname.slice(5));

            if (url.pathname === '/skuinfo') {
                const productId = url.searchParams.get('product_id');
                if (!productId) return failure('product_id is required', 400);

                const payload = await coordinate(env, {
                    productId,
                    family: url.searchParams.get('family') ?? null,
                    arch: url.searchParams.get('arch') ?? '',
                });
                return json(payload);
            }

            if (url.pathname === '/proxy' || url.pathname === '/links') {
                const productId = url.searchParams.get('product_id');
                const skuId = url.searchParams.get('sku_id') ?? url.searchParams.get('sku');
                if (!productId && !skuId) return failure('product_id or sku_id is required', 400);

                const payload = await coordinate(env, {
                    productId,
                    skuId,
                    family: url.searchParams.get('family') ?? null,
                    arch: url.searchParams.get('arch') ?? '',
                });
                if (!payload?.ProductDownloadOptions?.length) {
                    return failure('Microsoft returned no download links for that language');
                }
                return json(payload);
            }

            return failure('Unknown endpoint', 404);
        } catch (error) {
            const message = error?.message ?? 'Unexpected error';
            if (error?.timeout) return failure('The browser took too long. Try again in a moment.', 504);
            if (/429|rate limit/i.test(message)) {
                return json(
                    {
                        Errors: [
                            {
                                Key: 'ErrorSettings.SentinelReject',
                                Value: 'Microsoft’s browser quota is temporarily exhausted. Try again in a minute.',
                                Type: 8,
                            },
                        ],
                    },
                    429,
                );
            }
            return failure(message);
        }
    },
};
