#!/usr/bin/env node
/**
 * Structural check for data/iso.json, run in CI after every refresh so a bad
 * vendor response can never publish a broken page.
 *
 *   node tools/validate-iso.mjs
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(await readFile(path.join(ROOT, 'data', 'iso.json'), 'utf8'));
const config = JSON.parse(await readFile(path.join(ROOT, 'data', 'iso.config.json'), 'utf8'));

const errors = [];
const check = (condition, message) => {
    if (!condition) errors.push(message);
};
const isHttps = (value) => typeof value === 'string' && /^https:\/\//.test(value);

check(!Number.isNaN(Date.parse(data.updated)), 'top level: "updated" must be a timestamp');
const keep = data.keep ?? 3;
const platforms = new Set((data.platforms ?? []).map((platform) => platform.id));
const mirrors = new Set((data.mirrors ?? []).map((mirror) => mirror.id));

for (const mirror of data.mirrors ?? []) {
    check(/^[A-Z]{2}$/.test(mirror.country ?? ''), `mirror ${mirror.id}: country must be an ISO 3166 code`);
    check(['cn', 'asia', 'oceania', 'europe', 'americas'].includes(mirror.region), `mirror ${mirror.id}: unknown region "${mirror.region}"`);
}

const ids = new Set();
for (const product of data.products ?? []) {
    const label = product.id ?? '<unknown>';
    check(!ids.has(product.id), `${label}: duplicate id`);
    ids.add(product.id);
    check(platforms.has(product.platform), `${label}: unknown platform "${product.platform}"`);
    const groups = (data.platforms ?? []).find((platform) => platform.id === product.platform)?.groups ?? [];
    check(groups.some((group) => group.id === product.group), `${label}: group "${product.group}" is not one of ${product.platform}'s menu groups`);
    check(typeof product.name === 'string' && product.name.length > 0, `${label}: missing name`);
    check(typeof product.summary === 'string' && product.summary.length > 0, `${label}: missing summary`);
    check(isHttps(product.homepage), `${label}: homepage must be https`);
    check(Array.isArray(product.versions) && product.versions.length > 0, `${label}: no versions`);
    check((product.versions ?? []).length <= (product.maxVersions ?? keep), `${label}: more than ${product.maxVersions ?? keep} versions`);

    for (const version of product.versions ?? []) {
        const where = `${label} ${version.label}`;

        for (const image of version.images ?? []) {
            check(typeof image.label === 'string' && image.label.length > 0, `${where}: an image has no label`);
            check(typeof image.file === 'string' && /\.iso$/i.test(image.file), `${where}: image "${image.label}" needs an .iso file name`);
            check(image.size == null || (Number.isInteger(image.size) && image.size > 0), `${where}: image "${image.label}" has a bad size`);
            check(Array.isArray(image.links) && image.links.length > 0, `${where}: image "${image.label}" has no links`);
            for (const link of image.links ?? []) {
                const ok =
                    link.kind === 'ed2k'
                        ? /^ed2k:\/\/\|file\|[^|]+\|\d+\|[0-9a-f]{32}\|\/$/i.test(link.url ?? '')
                        : link.kind === 'magnet'
                            ? /^magnet:\?xt=urn:btih:[0-9a-f]{40}(&|$)/i.test(link.url ?? '')
                            : false;
                check(ok, `${where}: image "${image.label}" has a malformed ${link.kind ?? 'unknown'} link`);
            }
        }

        if (product.gated || !product.sources) {
            check(Array.isArray(version.links) && version.links.length > 0, `${where}: a sign-in product needs download links`);
            for (const link of version.links ?? []) check(isHttps(link.url), `${where}: link "${link.label}" must be https`);
            continue;
        }

        check(isHttps(product.sources?.official && Object.values(product.sources.official)[0]), `${label}: missing official source`);
        check(Array.isArray(version.files) && version.files.length > 0, `${where}: no files`);
        for (const id of version.mirrors ?? []) {
            check(mirrors.has(id), `${where}: unknown mirror "${id}"`);
            check(Boolean(product.sources?.[id]), `${where}: mirror "${id}" has no source entry`);
        }
        for (const file of version.files ?? []) {
            check(Boolean(product.checksumless) || /^[0-9a-f]{64}$/.test(file.sha256 ?? '') || /^[0-9a-f]{128}$/.test(file.sha512 ?? '') || /^[0-9a-f]{32}$/.test(file.md5 ?? ''), `${where}: ${file.name} has no checksum`);
            check(['playbook', 'tool', 'installer'].includes(product.kind) ? /\.(atlaspkg|apbx|exe|zip|tar\.gz|iso|img|usb|efi|kpxe|dmg|bundle|msi|pkg|AppImage)$/.test(file.name ?? '') : /\.iso$/.test(file.name ?? ''), `${where}: ${file.name} is not an ISO`);
            check(Boolean(product.sources.official[file.tree]), `${where}: ${file.name} uses unknown tree "${file.tree}"`);
            check(typeof file.path === 'string' && !file.path.startsWith('/') && !file.path.includes('..'), `${where}: ${file.name} has a bad path`);
        }
    }
}

for (const product of config.products) {
    check(ids.has(product.id), `${product.id}: listed in iso.config.json but missing from iso.json`);
}

// The in-browser mirror speed test fetches every source host; the CSP must allow each one.
const headers = await readFile(path.join(ROOT, '_headers'), 'utf8');
const connect = headers.match(/connect-src ([^;]+);/)?.[1].split(/\s+/) ?? [];
const hosts = new Set();
for (const product of data.products ?? []) {
    for (const trees of Object.values(product.sources ?? {})) for (const url of Object.values(trees)) hosts.add(new URL(url).origin);
}
for (const mirror of data.mirrors ?? []) if (mirror.base) hosts.add(new URL(mirror.base).origin);
for (const origin of hosts) check(connect.includes(origin), `_headers: connect-src is missing ${origin} (needed by the mirror speed test)`);

if (errors.length > 0) {
    console.error(`data/iso.json failed validation:\n  - ${errors.join('\n  - ')}`);
    process.exit(1);
}
console.log(`data/iso.json ok: ${ids.size} products, ${mirrors.size} mirrors`);
