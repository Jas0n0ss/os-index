/**
 * MCP endpoint for os.404x.io — a read-only tool surface over the catalogue.
 *
 *   POST /mcp   JSON-RPC 2.0 (initialize, tools/list, tools/call, ping)
 *   GET  /mcp   discovery document (name, version, tool names)
 *
 * Every result is resolved from data/iso.json: product ids, file names,
 * SHA-256 values and the mirror URLs the site itself publishes. Nothing here
 * is generated, so an agent cannot be handed a download link that the index
 * does not know about.
 */

const PROTOCOL_VERSION = '2024-11-05';
const SERVER = { name: 'os-404x-index', version: '1.0.0' };

const CORS = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, mcp-protocol-version, accept',
    'access-control-max-age': '86400',
};

const reply = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS },
});

const rpcResult = (id, result) => reply({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => reply({ jsonrpc: '2.0', id, error: { code, message } });

const TOOLS = [
    {
        name: 'search_products',
        description: 'Search the OS, installer and firmware index by name, vendor or keyword. Returns product ids, platform, latest release and the catalogue page.',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Name, vendor or keyword, e.g. "ubuntu arm64", "asus merlin", "postgres".' },
                platform: { type: 'string', enum: ['linux', 'windows', 'database', 'virt', 'router', 'tools'], description: 'Optional platform filter.' },
                limit: { type: 'number', description: 'Maximum results, default 15.' },
            },
            required: ['query'],
        },
    },
    {
        name: 'get_product',
        description: 'Every release of one product with file names, sizes, SHA-256 hashes, editions, architectures and resolved download URLs.',
        inputSchema: {
            type: 'object',
            properties: { id: { type: 'string', description: 'Product id from search_products.' } },
            required: ['id'],
        },
    },
    {
        name: 'resolve_download',
        description: 'Resolve one file to its official URL and every mirror URL that serves it, with the SHA-256 and a copy-paste verify command.',
        inputSchema: {
            type: 'object',
            properties: {
                product: { type: 'string' },
                version: { type: 'string', description: 'Release id or label; defaults to the newest.' },
                arch: { type: 'string', description: 'Optional architecture filter, e.g. amd64, arm64, x86_64.' },
                edition: { type: 'string', description: 'Optional edition filter, e.g. Desktop, Server, dvd.' },
                mirror: { type: 'string', description: 'Optional mirror id; the default returns all sources.' },
            },
            required: ['product'],
        },
    },
    {
        name: 'find_by_checksum',
        description: 'Look up a SHA-256 hash and return the product, release and file it belongs to. Use this to identify a downloaded image.',
        inputSchema: {
            type: 'object',
            properties: { sha256: { type: 'string', description: '64 hex characters, case-insensitive.' } },
            required: ['sha256'],
        },
    },
    {
        name: 'list_eol',
        description: 'Releases that have reached or will reach end of life within a window, so an agent can warn before recommending them.',
        inputSchema: {
            type: 'object',
            properties: { within_days: { type: 'number', description: 'Default 180.' } },
        },
    },
    {
        name: 'list_platforms',
        description: 'The platforms the index covers, with product counts and the anchors on iso.html.',
        inputSchema: { type: 'object', properties: {} },
    },
];

const arr = (value) => (Array.isArray(value) ? value : []);

function urlsFor(product, file, only) {
    const urls = [];
    for (const [source, trees] of Object.entries(product.sources ?? {})) {
        if (only && source !== only) continue;
        const base = trees?.[file.tree];
        if (base) urls.push({ source, url: base + file.path });
    }
    return urls;
}

const brief = (product) => {
    const latest = arr(product.versions)[0];
    return {
        id: product.id,
        name: product.name,
        platform: product.platform,
        vendor: product.vendor,
        latest: latest?.label ?? null,
        summary: product.summary,
        page: `https://os.404x.io/iso.html?id=${encodeURIComponent(product.id)}`,
        homepage: product.homepage,
    };
};

function findProduct(data, id) {
    const needle = String(id ?? '').toLowerCase();
    return arr(data.products).find((product) => product.id.toLowerCase() === needle)
        ?? arr(data.products).find((product) => product.name.toLowerCase() === needle)
        ?? arr(data.products).find((product) => `${product.name} ${product.vendor}`.toLowerCase().includes(needle));
}

function releaseOf(product, wanted) {
    const versions = arr(product.versions);
    if (!wanted) return versions[0];
    const needle = String(wanted).toLowerCase();
    return versions.find((version) => String(version.id).toLowerCase() === needle || String(version.label).toLowerCase() === needle)
        ?? versions.find((version) => String(version.label).toLowerCase().startsWith(needle));
}

function fileList(product, release, only) {
    return arr(release?.files).map((file) => ({
        name: file.name,
        edition: file.edition,
        arch: file.arch,
        size: file.size ?? null,
        sha256: file.sha256 ?? null,
        sha512: file.sha512 ?? null,
        md5: file.md5 ?? null,
        urls: urlsFor(product, file, only),
    }));
}

async function callTool(name, args, data) {
    switch (name) {
        case 'search_products': {
            const words = String(args.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
            const found = arr(data.products)
                .filter((product) => !args.platform || product.platform === args.platform)
                .filter((product) => {
                    const haystack = `${product.id} ${product.name} ${product.vendor} ${product.summary} ${product.platform} ${product.group} ${arr(product.versions).map((version) => `${version.label} ${arr(version.files).map((file) => `${file.name} ${file.arch} ${file.edition}`).join(' ')}`).join(' ')}`.toLowerCase();
                    return words.every((word) => haystack.includes(word));
                })
                .slice(0, Math.min(Number(args.limit) || 15, 50))
                .map(brief);
            return { results: found, count: found.length };
        }
        case 'get_product': {
            const product = findProduct(data, args.id);
            if (!product) return { error: `No product matches "${args.id}".` };
            return {
                ...brief(product),
                releases: arr(product.versions).map((release) => ({
                    id: release.id,
                    label: release.label,
                    build: release.build ?? null,
                    released: release.released ?? null,
                    eol: release.eol ?? null,
                    files: fileList(product, release),
                    links: arr(release.links),
                })),
            };
        }
        case 'resolve_download': {
            const product = findProduct(data, args.product);
            if (!product) return { error: `No product matches "${args.product}".` };
            const release = releaseOf(product, args.version);
            if (!release) return { error: `No release matches "${args.version}" for ${product.name}.` };
            const file = arr(release.files).find((entry) =>
                (!args.arch || String(entry.arch).toLowerCase() === String(args.arch).toLowerCase())
                && (!args.edition || String(entry.edition).toLowerCase() === String(args.edition).toLowerCase()));
            if (!file) {
                const links = arr(release.links);
                return { product: product.id, release: release.label, files: fileList(product, release), links };
            }
            const urls = urlsFor(product, file, args.mirror);
            return {
                product: product.id,
                release: release.label,
                file: file.name,
                size: file.size ?? null,
                sha256: file.sha256 ?? null,
                urls,
                verify: file.sha256 ? `echo '${file.sha256}  ${file.name}' | sha256sum -c` : null,
            };
        }
        case 'find_by_checksum': {
            const hash = String(args.sha256 ?? '').trim().toLowerCase();
            if (!/^[0-9a-f]{64}$/.test(hash)) return { error: 'That is not a SHA-256 hash.' };
            const matches = [];
            for (const product of arr(data.products)) {
                for (const release of arr(product.versions)) {
                    for (const file of arr(release.files)) {
                        if (String(file.sha256 ?? '').toLowerCase() === hash) {
                            matches.push({ product: product.id, name: product.name, platform: product.platform, release: release.label, file: file.name, eol: release.eol ?? null, page: `https://os.404x.io/iso.html?id=${encodeURIComponent(product.id)}` });
                        }
                    }
                }
            }
            return { sha256: hash, matches };
        }
        case 'list_eol': {
            const days = Number(args.within_days) || 180;
            const cutoff = new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
            const today = new Date().toISOString().slice(0, 10);
            const rows = [];
            for (const product of arr(data.products)) {
                for (const release of arr(product.versions)) {
                    if (!release.eol || release.eol > cutoff) continue;
                    rows.push({
                        product: product.id,
                        name: product.name,
                        platform: product.platform,
                        release: release.label,
                        eol: release.eol,
                        ended: release.eol < today,
                        page: `https://os.404x.io/iso.html?id=${encodeURIComponent(product.id)}`,
                    });
                }
            }
            rows.sort((a, b) => a.eol.localeCompare(b.eol));
            return { within_days: days, releases: rows };
        }
        case 'list_platforms': {
            const counts = {};
            for (const product of arr(data.products)) counts[product.platform] = (counts[product.platform] ?? 0) + 1;
            return {
                platforms: arr(data.platforms).map((platform) => ({
                    id: platform.id,
                    label: platform.label,
                    products: counts[platform.id] ?? 0,
                    groups: arr(platform.groups).map((group) => group.label),
                    page: platform.id === 'windows' ? 'https://os.404x.io/windows.html' : `https://os.404x.io/iso.html#${platform.id}`,
                })),
            };
        }
        default:
            return { error: `Unknown tool "${name}".` };
    }
}

async function catalogue(env, url) {
    const target = new URL('/data/iso.json', url);
    if (typeof caches !== 'undefined' && caches?.default) {
        const cache = caches.default;
        const hit = await cache.match(target.toString());
        if (hit) return hit.json();
        const fresh = await env.ASSETS.fetch(target);
        if (!fresh.ok) throw new Error('catalogue unavailable');
        await cache.put(target.toString(), new Response(await fresh.clone().text(), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } }));
        return fresh.json();
    }
    const fresh = await env.ASSETS.fetch(target);
    if (!fresh.ok) throw new Error('catalogue unavailable');
    return fresh.json();
}

async function handle(message, env, url) {
    const { id = null, method, params } = message ?? {};
    if (!method) return rpcError(id, -32600, 'Invalid request');
    if (method === 'initialize') {
        return rpcResult(id, {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER,
            instructions: 'Read-only index of official OS images, installers and router firmware. Every result is resolved from the catalogue; cite the page URL and verify the SHA-256 before use.',
        });
    }
    if (method === 'ping') return rpcResult(id, {});
    if (method === 'tools/list') return rpcResult(id, { tools: TOOLS });
    if (method === 'tools/call') {
        const name = params?.name;
        const args = params?.arguments ?? {};
        try {
            const data = await catalogue(env, url);
            const result = await callTool(name, args, data);
            return rpcResult(id, {
                content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
                structuredContent: result,
                isError: Boolean(result?.error),
            });
        } catch (error) {
            return rpcResult(id, { content: [{ type: 'text', text: String(error?.message ?? error) }], isError: true });
        }
    }
    if (method.startsWith('notifications/')) return new Response(null, { status: 202, headers: CORS });
    return rpcError(id, -32601, `Method not found: ${method}`);
}

export async function onRequestOptions() {
    return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet(context) {
    // A client probing for an SSE stream gets 405; a human or a crawler gets the map.
    if ((context.request.headers.get('accept') ?? '').includes('text/event-stream')) {
        return new Response(null, { status: 405, headers: { ...CORS, allow: 'POST' } });
    }
    return reply({
        name: SERVER.name,
        version: SERVER.version,
        protocolVersion: PROTOCOL_VERSION,
        transport: 'streamable-http',
        endpoint: `${new URL(context.request.url).origin}/mcp`,
        tools: TOOLS.map((tool) => ({ name: tool.name, description: tool.description })),
        docs: 'https://os.404x.io/api/v1/index.json',
    });
}

export async function onRequestPost(context) {
    let body;
    try {
        body = await context.request.json();
    } catch {
        return rpcError(null, -32700, 'Parse error');
    }
    const url = new URL(context.request.url);
    if (Array.isArray(body)) {
        const results = await Promise.all(body.map((message) => handle(message, context.env, url)));
        const payload = await Promise.all(results.map((response) => response.json()));
        return reply(payload);
    }
    const response = await handle(body, context.env, url);
    return response;
}
