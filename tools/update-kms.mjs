#!/usr/bin/env node
/**
 * Regenerates data/kms.json — the Generic Volume License Keys (GVLKs) that
 * Microsoft publishes for KMS clients — from Microsoft Learn:
 *
 *   https://learn.microsoft.com/windows-server/get-started/kms-client-activation-keys
 *   https://learn.microsoft.com/office/volume-license-activation/gvlks
 *
 * These keys are public: they only tell a Windows / Office copy to look for a KMS
 * host on its network. If Microsoft cannot be reached, the previous file is kept.
 *
 *   node tools/update-kms.mjs
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, site } from './site.mjs';

const OUTPUT = path.join(ROOT, 'data', 'kms.json');
const SOURCES = [
    { family: 'windows', url: 'https://learn.microsoft.com/en-us/windows-server/get-started/kms-client-activation-keys' },
    { family: 'office', url: 'https://learn.microsoft.com/en-us/office/volume-license-activation/gvlks' },
];
const KEY = /^[A-Z0-9]{5}(?:-[A-Z0-9]{5}){4}$/;

const text = (html) => html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').trim();

function parse(html, family) {
    const groups = [];
    let current = null;
    const pattern = /<(h[234])[^>]*>([\s\S]*?)<\/\1>|<tr>([\s\S]*?)<\/tr>/g;
    for (const match of html.matchAll(pattern)) {
        if (match[1]) {
            const title = text(match[2]).replace(/^GVLKs for /, '');
            if (/feedback|in this article|related articles|install a product key/i.test(title)) {
                current = null;
                continue;
            }
            current = { family, title, rows: [] };
            groups.push(current);
            continue;
        }
        if (!current) continue;
        const cells = [...match[3].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((cell) => text(cell[1]));
        const key = cells.find((cell) => KEY.test(cell));
        if (!key) continue;
        const edition = cells.find((cell) => cell !== key) ?? '';
        current.rows.push({ edition: edition.split('\n').map((line) => line.trim()).filter(Boolean).join(' / '), key });
    }
    return groups.filter((group) => group.rows.length);
}

let previous = null;
try {
    previous = JSON.parse(await readFile(OUTPUT, 'utf8'));
} catch {
    /* first run */
}

const groups = [];
for (const source of SOURCES) {
    try {
        const response = await fetch(source.url, { headers: { 'user-agent': site.userAgent('kms-updater') } });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const parsed = parse(await response.text(), source.family);
        if (!parsed.length) throw new Error('no key tables found');
        groups.push(...parsed);
    } catch (error) {
        const kept = previous?.groups?.filter((group) => group.family === source.family) ?? [];
        console.error(`${source.url}: ${error.message}${kept.length ? ' — keeping the previous keys' : ''}`);
        groups.push(...kept);
    }
}

if (!groups.length) {
    console.error('no KMS keys at all; leaving data/kms.json untouched');
    process.exit(1);
}
await writeFile(OUTPUT, `${JSON.stringify({ updated: new Date().toISOString(), sources: SOURCES.map((source) => source.url), groups }, null, 2)}\n`);
console.log(`data/kms.json: ${groups.length} tables, ${groups.reduce((n, group) => n + group.rows.length, 0)} keys`);
