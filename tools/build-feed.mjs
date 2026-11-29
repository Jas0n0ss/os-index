#!/usr/bin/env node
/**
 * Keeps a release log and publishes it as an Atom feed.
 *
 * data/releases.json records when each product version first appeared in the
 * catalogue (data/iso.json and data/products.json). Every run adds the versions
 * it has not seen before; feed.xml lists the newest entries so people can
 * subscribe to "Ubuntu 27.04 is out" style updates.
 *
 *   node tools/build-feed.mjs
 *
 * On the very first run every current version is recorded with its official
 * release date where endoflife.date knows it, so the feed does not claim that
 * the whole catalogue appeared today.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { site } from './site.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = site.origin;
const LOG_PATH = path.join(ROOT, 'data', 'releases.json');
const FEED_PATH = path.join(ROOT, 'feed.xml');
const FEED_SIZE = 40;

const readJson = async (file, fallback) => {
    try {
        return JSON.parse(await readFile(file, 'utf8'));
    } catch {
        return fallback;
    }
};

const xml = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

const iso = await readJson(path.join(ROOT, 'data', 'iso.json'), { products: [] });
const windows = await readJson(path.join(ROOT, 'data', 'products.json'), { products: [], families: [] });
const previous = await readJson(LOG_PATH, null);
const firstRun = previous === null;
const log = new Map((previous?.entries ?? []).map((entry) => [entry.key, entry]));
const now = new Date().toISOString();

/** Every version currently listed, as log candidates. */
const current = [];
for (const product of iso.products ?? []) {
    for (const version of product.versions ?? []) {
        current.push({
            key: `${product.id}@${version.id}`,
            product: product.id,
            name: product.name,
            version: version.label + (version.lts ? ' LTS' : ''),
            url: `${SITE}/iso.html?id=${encodeURIComponent(product.id)}&v=${encodeURIComponent(version.id)}`,
            released: version.released ?? null,
            eol: version.eol ?? null,
        });
    }
}
const familyLabel = new Map((windows.families ?? []).map((family) => [family.id, family.label]));
for (const product of windows.products ?? []) {
    if (!product.version) continue;
    const key = `${product.family}@${product.version}`;
    if (current.some((entry) => entry.key === key)) continue;
    current.push({
        key,
        product: product.family,
        name: familyLabel.get(product.family) ?? product.family,
        version: product.version,
        url: `${SITE}/windows.html?family=${encodeURIComponent(product.family)}`,
        released: null,
        eol: null,
    });
}

let added = 0;
for (const entry of current) {
    const known = log.get(entry.key);
    if (known) {
        // Support dates can be published after a release first appears.
        known.eol = entry.eol ?? known.eol ?? null;
        known.released = known.released ?? entry.released ?? null;
        continue;
    }
    added += 1;
    log.set(entry.key, {
        ...entry,
        seen: firstRun && entry.released ? `${entry.released}T00:00:00.000Z` : now,
    });
}

const entries = [...log.values()].sort((a, b) => b.seen.localeCompare(a.seen) || a.key.localeCompare(b.key));
await writeFile(LOG_PATH, `${JSON.stringify({ updated: now, entries }, null, 2)}\n`);

const items = entries.slice(0, FEED_SIZE).map((entry) => {
    const lines = [
        entry.released ? `Released ${entry.released}.` : null,
        entry.eol ? `Supported until ${entry.eol}.` : null,
        'Checksums and the nearest download mirror are on the product page.',
    ].filter(Boolean);
    return `  <entry>
    <id>tag:${xml(site.host)},2026:${xml(entry.key)}</id>
    <title>${xml(`${entry.name} ${entry.version} is available`)}</title>
    <link href="${xml(entry.url)}"/>
    <updated>${xml(entry.seen)}</updated>
    <category term="${xml(entry.product)}"/>
    <summary>${xml(lines.join(' '))}</summary>
  </entry>`;
});

const feed = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${SITE}/feed.xml</id>
  <title>${xml(site.name)} — new OS images</title>
  <subtitle>New Windows, Linux and virtualisation releases as they reach the index.</subtitle>
  <link rel="self" href="${SITE}/feed.xml"/>
  <link rel="alternate" href="${SITE}/"/>
  <updated>${xml(entries[0]?.seen ?? now)}</updated>
  <author><name>${xml(site.name)}</name></author>
${items.join('\n')}
</feed>
`;
await writeFile(FEED_PATH, feed);
console.log(`release log: ${entries.length} versions, ${added} new; feed.xml: ${items.length} entries`);
