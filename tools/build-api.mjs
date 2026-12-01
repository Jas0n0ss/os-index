#!/usr/bin/env node
/**
 * Publishes the catalogue as a small static JSON API for scripts and tools:
 *
 *   /api/v1/index.json            every product, its platform and latest release
 *   /api/v1/products/<id>.json    one product: releases, files (official URL, size,
 *                                 SHA-256), mirrors that carry each release, support dates
 *
 * Files are plain static assets (CORS open via _headers), regenerated with the
 * catalogue. Example:
 *
 *   curl -s https://<site>/api/v1/products/ubuntu.json | jq -r '.releases[0].files[0].url'
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, site } from './site.mjs';

const OUT = path.join(ROOT, 'api', 'v1');
const iso = JSON.parse(await readFile(path.join(ROOT, 'data', 'iso.json'), 'utf8'));
const windows = JSON.parse(await readFile(path.join(ROOT, 'data', 'products.json'), 'utf8'));
const registry = new Map((iso.mirrors ?? []).map((mirror) => [mirror.id, mirror]));

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const generated = new Date().toISOString();

await rm(OUT, { recursive: true, force: true });
await mkdir(path.join(OUT, 'products'), { recursive: true });

const index = [];

for (const product of iso.products) {
    const releases = product.versions.map((version) => ({
        id: version.id,
        label: version.label,
        lts: Boolean(version.lts),
        released: version.released ?? null,
        eol: version.eol ?? null,
        supported: version.supported ?? null,
        files: (version.files ?? []).map((file) => ({
            name: file.name,
            edition: file.edition,
            arch: file.arch,
            size: file.size,
            sha256: file.sha256 ?? null,
            sha512: file.sha512 ?? null,
            md5: file.md5 ?? null,
            url: `${product.sources.official[file.tree]}${file.path}`,
            mirrors: (version.mirrors ?? [])
                .filter((id) => product.sources?.[id]?.[file.tree])
                .map((id) => ({ id, label: registry.get(id)?.label, region: registry.get(id)?.region, url: `${product.sources[id][file.tree]}${file.path}` })),
        })),
        links: version.links ?? [],
        ...(version.images?.length ? { images: version.images } : {}),
    }));
    const entry = {
        id: product.id,
        name: product.name,
        platform: product.platform,
        vendor: product.vendor,
        signIn: product.gated ?? null,
        homepage: product.homepage,
        page: `${site.origin}/iso.html?id=${encodeURIComponent(product.id)}`,
    };
    index.push({ ...entry, latest: releases[0]?.label ?? null, api: `${site.origin}/api/v1/products/${product.id}.json` });
    await writeFile(path.join(OUT, 'products', `${product.id}.json`), json({ generated, updated: iso.updated, ...entry, summary: product.summary, releases }));
}

// Windows: links are generated per request by Microsoft, so the API lists releases and the page.
const families = new Map((windows.families ?? []).map((family) => [family.id, { ...family, releases: [] }]));
for (const product of windows.products ?? []) {
    families.get(product.family)?.releases.push({
        id: product.id,
        name: product.name,
        version: product.version,
        build: product.build ?? null,
        arch: product.arch ?? null,
        ...(product.torrents?.length ? { torrents: product.torrents } : {}),
        ...(product.links?.length ? { links: product.links } : {}),
        page: `${site.origin}/windows.html#${encodeURIComponent(product.id)}`,
    });
}
for (const family of families.values()) {
    index.push({
        id: family.id,
        name: family.label,
        platform: 'windows',
        vendor: 'Microsoft',
        signIn: null,
        latest: family.releases[0]?.version ?? null,
        page: family.releases[0]?.page ?? `${site.origin}/windows.html`,
        api: `${site.origin}/api/v1/products/${family.id}.json`,
    });
    await writeFile(path.join(OUT, 'products', `${family.id}.json`), json({
        generated,
        updated: windows.updated,
        id: family.id,
        name: family.label,
        platform: 'windows',
        note: 'Microsoft generates download links per request; open the page to get one. A release with torrents also carries the magnet link for its retail Chinese ISO.',
        releases: family.releases,
    }));
}

await writeFile(path.join(OUT, 'index.json'), json({ generated, site: site.origin, products: index }));
console.log(`api/v1: ${index.length} products`);
