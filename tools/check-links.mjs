#!/usr/bin/env node
/**
 * Checks that every direct download link the site publishes still answers.
 *
 *   - every ISO in data/iso.json, on its official server;
 *   - the vendor portal links of sign-in products (RHEL, SQL Server);
 *   - the Evaluation Center links in data/products.json.
 *
 * A 404 / 410 is broken. Portals often answer bots with 401 / 403 / 429, which
 * says nothing about the link, so those count as reachable. Writes a Markdown
 * report to the path given with --report (used by CI to open an issue) and exits
 * 1 when something is broken.
 *
 *   node tools/check-links.mjs [--report report.md]
 */

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { site } from './site.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const USER_AGENT = site.userAgent('link-checker');
const reportIndex = process.argv.indexOf('--report');
const REPORT = reportIndex > -1 ? process.argv[reportIndex + 1] : null;

const iso = JSON.parse(await readFile(path.join(ROOT, 'data', 'iso.json'), 'utf8'));
const windows = JSON.parse(await readFile(path.join(ROOT, 'data', 'products.json'), 'utf8'));

const targets = [];
for (const product of iso.products) {
    for (const version of product.versions) {
        for (const file of version.files ?? []) {
            const base = product.sources?.official?.[file.tree];
            if (base) targets.push({ what: `${product.name} ${version.label} — ${file.name}`, url: `${base}${file.path}` });
        }
        for (const link of version.links ?? []) {
            targets.push({ what: `${product.name} ${version.label} — ${link.label}`, url: link.url, portal: true });
        }
    }
}
for (const product of windows.products) {
    for (const link of product.links ?? []) {
        if (link.url) targets.push({ what: `${product.name} — ${link.label ?? link.language ?? 'download'}`, url: link.url, portal: true });
    }
}
// Magnet and eD2k links are not HTTP resources — there is nothing to probe.
const unique = [
    ...new Map(
        targets
            .filter((target) => !/^(magnet|ed2k):/i.test(target.url))
            .map((target) => [target.url, target]),
    ).values(),
];

async function probe(url) {
    for (const method of ['HEAD', 'GET']) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25_000);
        try {
            const response = await fetch(url, {
                method,
                redirect: 'follow',
                signal: controller.signal,
                headers: { 'user-agent': USER_AGENT, ...(method === 'GET' ? { range: 'bytes=0-0' } : {}) },
            });
            await response.body?.cancel();
            // Some servers reject HEAD outright; try a one-byte GET before judging.
            if (method === 'HEAD' && (response.status === 405 || response.status === 501)) continue;
            return response.status;
        } catch (error) {
            if (method === 'GET') return error.name === 'AbortError' ? 'timeout' : 'network error';
        } finally {
            clearTimeout(timer);
        }
    }
    return 'network error';
}

const results = [];
let next = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < unique.length) {
        const target = unique[next++];
        results.push({ ...target, status: await probe(target.url) });
    }
}));

const broken = results.filter((result) => result.status === 404 || result.status === 410);
const unsure = results.filter((result) => typeof result.status !== 'number' || result.status >= 500);

console.log(`checked ${results.length} links: ${broken.length} broken, ${unsure.length} unreachable right now`);
for (const result of [...broken, ...unsure]) console.log(`  ${result.status}  ${result.what}\n        ${result.url}`);

if (REPORT) {
    const row = (result) => `| ${result.status} | ${result.what.replace(/\|/g, '\\|')} | ${result.url} |`;
    const body = [
        `Checked ${results.length} published links on ${new Date().toISOString().slice(0, 10)}.`,
        '',
        broken.length ? '### Broken (404 / 410)\n\n| Status | Link | URL |\n| --- | --- | --- |\n' + broken.map(row).join('\n') : 'No broken links.',
        '',
        unsure.length ? '### Unreachable at check time (timeouts or 5xx — often temporary)\n\n| Status | Link | URL |\n| --- | --- | --- |\n' + unsure.map(row).join('\n') : '',
    ].join('\n');
    await writeFile(REPORT, `${body}\n`);
}

if (broken.length) process.exitCode = 1;
