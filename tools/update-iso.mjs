#!/usr/bin/env node
/**
 * Regenerates data/iso.json — the Linux, virtualisation and SQL Server side of the index.
 *
 * Every product keeps its latest `keep` releases (three by default). Products with
 * a scraper are read from the vendor's own download tree: the directory listing
 * gives the releases, the vendor's checksum file gives each ISO's SHA-256, and a
 * HEAD request (or the checksum file) gives its size. Each release is then checked
 * against the worldwide mirrors in data/iso.config.json, and a mirror is only offered
 * for a release it actually carries; the page picks the one nearest the visitor.
 *
 * When a vendor cannot be reached, the product's previous entry in data/iso.json is
 * kept, so one flaky server never empties a page.
 *
 *   node tools/update-iso.mjs            write data/iso.json
 *   node tools/update-iso.mjs --dry-run  print the result instead
 */

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { site } from './site.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.join(ROOT, 'data', 'iso.config.json');
const OUTPUT_PATH = path.join(ROOT, 'data', 'iso.json');
const DRY_RUN = process.argv.includes('--dry-run');
const ONLY = new Set((process.argv.find((arg) => arg.startsWith('--only=')) ?? '').slice('--only='.length).split(',').filter(Boolean));
const USER_AGENT = site.userAgent('catalog-updater');
const TIMEOUT_MS = 25_000;

/* --------------------------------------------------------------- network */

async function request(url, { method = 'GET', timeout = TIMEOUT_MS } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        return await fetch(url, {
            method,
            redirect: 'follow',
            signal: controller.signal,
            headers: {
                'user-agent': USER_AGENT,
                ...(process.env.GITHUB_TOKEN && url.startsWith('https://api.github.com/') ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
            },
        });
    } finally {
        clearTimeout(timer);
    }
}

async function text(url) {
    for (let attempt = 1; ; attempt += 1) {
        try {
            const response = await request(url);
            if (response.status === 404) return null;
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.text();
        } catch (error) {
            if (attempt >= 3) throw new Error(`${url}: ${error.message}`);
            await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
        }
    }
}

/** Content length of a file, or null when the server does not say. */
async function sizeOf(url) {
    try {
        const response = await request(url, { method: 'HEAD' });
        const length = Number(response.headers.get('content-length'));
        if (response.ok && Number.isFinite(length) && length > 0) return length;
    } catch {
        /* fall through to a ranged GET */
    }
    // Some redirectors answer HEAD badly; a one-byte ranged GET reports the full size instead.
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        const response = await fetch(url, {
            redirect: 'follow',
            signal: controller.signal,
            headers: { 'user-agent': USER_AGENT, range: 'bytes=0-0' },
        });
        clearTimeout(timer);
        const total = Number(response.headers.get('content-range')?.split('/')[1]);
        await response.body?.cancel();
        return Number.isFinite(total) && total > 0 ? total : null;
    } catch {
        return null;
    }
}

/**
 * Whether a mirror carries a file. Only a definite "not there" answer counts as
 * missing: a timeout from the CI runner says nothing about the mirror itself.
 */
async function mirrorHas(url) {
    try {
        const response = await request(url, { method: 'HEAD', timeout: 15_000 });
        return response.status !== 404 && response.status !== 403 && response.status !== 410;
    } catch {
        return true;
    }
}

/**
 * Whether the vendor's own server really serves a file: unlike mirrorHas, a
 * timeout is not good enough here (two tries, then the file is left out).
 */
async function officialHas(url) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            const response = await request(url, { method: 'HEAD', timeout: 30_000 });
            if (response.ok) return true;
            if (response.status === 404 || response.status === 410) return false;
        } catch {
            /* retry once */
        }
    }
    return false;
}

/** Sub-directory names from an Apache/nginx style index page. */
async function listDirs(url) {
    const html = await text(url);
    if (!html) return [];
    const names = new Set();
    for (const match of html.matchAll(/href="([^"?#/][^"?#]*?)\/"/g)) {
        const name = decodeURIComponent(match[1]).split('/').pop();
        if (name && name !== '..' && !/^https?:/.test(name)) names.add(name);
    }
    return [...names];
}

async function listFiles(url) {
    const html = await text(url);
    if (!html) return [];
    const names = new Set();
    for (const match of html.matchAll(/href="([^"?#]+)"/gi)) {
        if (/^https?:/i.test(match[1])) continue;
        const name = decodeURIComponent(match[1]).split('/').filter(Boolean).pop();
        if (name && name !== '..') names.add(name);
    }
    return [...names];
}

async function pool(items, limit, worker) {
    const results = new Array(items.length);
    let next = 0;
    const run = async () => {
        while (next < items.length) {
            const index = next++;
            results[index] = await worker(items[index], index);
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
    return results;
}

/* ------------------------------------------------------------- parsing */

/** Compares dotted version strings numerically: 26.04.1 > 26.04 > 25.10. */
function compareVersions(a, b) {
    const pa = String(a).match(/\d+/g)?.map(Number) ?? [];
    const pb = String(b).match(/\d+/g)?.map(Number) ?? [];
    for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
        const diff = (pa[i] ?? -1) - (pb[i] ?? -1);
        if (diff !== 0) return diff;
    }
    return String(a).localeCompare(String(b));
}

const newestFirst = (list, key = (value) => value) => [...list].sort((a, b) => compareVersions(key(b), key(a)));

/** `hash *name` / `hash  name` lines (GNU coreutils format). */
function parseGnuSums(body) {
    const sums = new Map();
    for (const line of String(body ?? '').split('\n')) {
        const match = line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
        if (match) sums.set(match[2].trim(), match[1].toLowerCase());
    }
    return sums;
}

/** `SHA256 (name) = hash` lines, with optional `# name: N bytes` size comments (BSD format). */
function parseBsdSums(body) {
    const sums = new Map();
    const sizes = new Map();
    for (const line of String(body ?? '').split('\n')) {
        const hash = line.match(/^SHA256 \((.+)\) = ([0-9a-f]{64})$/i);
        if (hash) sums.set(hash[1], hash[2].toLowerCase());
        const size = line.match(/^# (.+): (\d+) bytes$/);
        if (size) sizes.set(size[1], Number(size[2]));
    }
    return { sums, sizes };
}

/* ------------------------------------------------------------ scrapers */
/* Each scraper returns candidate releases, newest first, as
   { id, label, lts?, build?, files: [{ edition, arch, name, path, tree, sha256, size? }] }.
   Paths are relative to the mirror tree named by `tree`. */

const scrapers = {
    /** Releases published on GitHub, with the SHA-256 digests GitHub records for each asset. */
    async github(product, keep) {
        const body = await text(`https://api.github.com/repos/${product.repo}/releases?per_page=15`);
        const releases = JSON.parse(body ?? '[]').filter((release) => !release.draft && !release.prerelease);
        // GitHub returns releases by date; some projects ship a patch for an older line after a
        // newer one, so allow the catalogue to sort by tag instead.
        const ordered = product.versionSort
            ? [...releases].sort((a, b) => compareVersions(b.tag_name, a.tag_name))
            : releases;
        return ordered.slice(0, keep + 2).map((release) => ({
            id: release.tag_name,
            // `labelMatch` pulls a readable version out of an awkward tag (ShredOS: 2025.11_32_x86-64_0.43.1 → 0.43.1).
            label: (product.labelMatch && release.tag_name.match(new RegExp(product.labelMatch))?.[1]) || release.tag_name.replace(/^v/, ''),
            released: release.published_at?.slice(0, 10),
            files: (release.assets ?? [])
                .filter((asset) => /^sha256:[0-9a-f]{64}$/.test(asset.digest ?? ''))
                .map((asset) => ({ asset, rule: (product.assets ?? []).find((rule) => new RegExp(rule.match, 'i').test(asset.name)) }))
                .filter(({ rule }) => rule)
                .map(({ asset, rule }) => ({
                    edition: rule.edition,
                    arch: rule.arch ?? 'x64',
                    name: asset.name,
                    tree: 'main',
                    path: `${encodeURIComponent(release.tag_name)}/${encodeURIComponent(asset.name)}`,
                    sha256: asset.digest.slice(7),
                    size: asset.size,
                })),
        })).filter((release) => release.files.length > 0);
    },

    async ubuntu(product, keep) {
        const base = product.official;
        const series = newestFirst((await listDirs(base.releases)).filter((name) => /^\d{2}\.\d{2}$/.test(name)));
        const releases = [];

        for (const version of series) {
            if (releases.length >= keep) break;
            const sums = parseGnuSums(await text(`${base.releases}${version}/SHA256SUMS`));
            const pattern = /^ubuntu-(\d[\d.]*)-(desktop|live-server)-amd64\.iso$/;
            const points = newestFirst([...sums.keys()].map((name) => name.match(pattern)?.[1]).filter(Boolean));
            if (points.length === 0) continue;
            const point = points[0];

            const files = [];
            for (const kind of ['desktop', 'live-server']) {
                const name = `ubuntu-${point}-${kind}-amd64.iso`;
                if (sums.has(name)) files.push({ edition: kind, arch: 'amd64', name, tree: 'releases', path: `${version}/${name}`, sha256: sums.get(name) });
            }

            const armSums = parseGnuSums(await text(`${base.cdimage}${version}/release/SHA256SUMS`));
            for (const kind of ['desktop', 'live-server']) {
                const name = `ubuntu-${point}-${kind}-arm64.iso`;
                if (armSums.has(name)) files.push({ edition: kind, arch: 'arm64', name, tree: 'cdimage', path: `${version}/release/${name}`, sha256: armSums.get(name) });
            }

            const [year, month] = version.split('.').map(Number);
            const lts = month === 4 && year % 2 === 0;
            releases.push({ id: version, label: point, lts, files });
        }
        return releases;
    },

    async centosStream(product, keep) {
        const base = product.official.main;
        const majors = newestFirst(
            (await listDirs(base)).map((name) => name.match(/^(\d+)-stream$/)?.[1]).filter(Boolean),
        ).slice(0, keep);
        const releases = [];

        for (const major of majors) {
            const files = [];
            let build = null;
            for (const arch of ['x86_64', 'aarch64']) {
                const dir = `${major}-stream/BaseOS/${arch}/iso/`;
                const { sums, sizes } = parseBsdSums(await text(`${base}${dir}SHA256SUM`));
                for (const [name, sha256] of sums) {
                    const match = name.match(new RegExp(`^CentOS-Stream-${major}-(\\d{8}\\.\\d+)-${arch}-(dvd1|boot)\\.iso$`));
                    if (!match) continue;
                    build = build && build > match[1] ? build : match[1];
                    files.push({ edition: match[2] === 'dvd1' ? 'dvd' : match[2], arch, name, tree: 'main', path: `${dir}${name}`, sha256, size: sizes.get(name) ?? null });
                }
            }
            if (files.length > 0) releases.push({ id: major, label: major, build, files });
        }
        return releases;
    },

    async rocky(product, keep) {
        const base = product.official.main;
        const prefix = product.isoPrefix ?? 'Rocky';
        const majors = newestFirst((await listDirs(base)).filter((name) => /^\d+$/.test(name))).slice(0, keep);
        const releases = [];

        for (const major of majors) {
            const files = [];
            let minor = null;
            for (const arch of ['x86_64', 'aarch64']) {
                const dir = `${major}/isos/${arch}/`;
                const { sums, sizes } = parseBsdSums(await text(`${base}${dir}CHECKSUM`));
                for (const [name, sha256] of sums) {
                    const match = name.match(new RegExp(`^${prefix}-(\\d+\\.\\d+)-(?:\\d{8}\\.\\d+-)?${arch}-(dvd1?|minimal|boot)\\.iso$`));
                    if (!match) continue;
                    minor = minor && compareVersions(minor, match[1]) > 0 ? minor : match[1];
                    files.push({ edition: match[2].replace(/1$/, ''), arch, name, tree: 'main', path: `${dir}${name}`, sha256, size: sizes.get(name) ?? null });
                }
            }
            // A directory can hold the previous point release's images for a while; keep the newest.
            // Each image is published twice (dated and undated); the undated name outlives respins.
            const current = files
                .filter((file) => file.name.startsWith(`${prefix}-${minor}-`))
                .filter((file, _, all) => !/-\d{8}\.\d+-/.test(file.name) || !all.some((other) => other !== file && other.edition === file.edition && other.arch === file.arch && !/-\d{8}\.\d+-/.test(other.name)));
            if (current.length > 0) releases.push({ id: major, label: minor, files: current });
        }
        return releases;
    },

    /** VirtIO drivers for Windows guests: the virtio-win ISO and guest tools, newest builds first. */
    /**
     * VMware's community mirror, vmware.digiboy.ir: an Apache index of ESXi,
     * vCenter, Workstation, Fusion and VMRC builds. No checksums are published.
     */
    async digiboy(product, keep) {
        const base = product.official.main;
        const encodeFolder = (folder) => folder.replace(/^\/+|\/+$/g, '').split('/').map(encodeURIComponent).join('/');
        const listings = new Map();
        const list = async (folder) => {
            const dir = `${base}${encodeFolder(folder)}/`;
            if (!listings.has(dir)) listings.set(dir, await listFiles(dir));
            return listings.get(dir);
        };

        const versions = new Map();
        for (const spec of product.filePatterns) {
            const pattern = new RegExp(spec.re);
            for (const folder of product.folders) {
                for (const name of await list(folder)) {
                    const match = name.match(pattern);
                    if (!match?.groups?.version) continue;
                    const version = match.groups.version;
                    const build = Number(match.groups.build ?? 0);
                    const edition = match.groups.edition ?? spec.edition ?? 'installer';
                    const arch = match.groups.arch ?? spec.arch ?? 'x86_64';
                    if (!versions.has(version)) versions.set(version, { build: 0, files: new Map() });
                    const entry = versions.get(version);
                    entry.build = Math.max(entry.build, build);
                    const key = `${edition}|${arch}`;
                    const current = entry.files.get(key);
                    if (!current || current.build < build) {
                        entry.files.set(key, {
                            edition, arch, name, tree: 'main', build,
                            path: `${encodeFolder(folder)}/${encodeURIComponent(name)}`,
                        });
                    }
                }
            }
        }

        let releases = [...versions.entries()].map(([version, entry]) => ({
            id: version,
            label: version,
            build: entry.build,
            files: [...entry.files.values()].map(({ build, ...file }) => file),
        }));
        releases.sort((a, b) => b.build - a.build);

        if (product.major) {
            const seen = new Set();
            releases = releases.filter((release) => {
                const major = release.id.split('.')[0];
                if (seen.has(major)) return false;
                seen.add(major);
                return true;
            });
            // One release per major line, newest line first.
            releases.sort((a, b) => Number(b.id.split('.')[0]) - Number(a.id.split('.')[0]));
        }
        return releases.slice(0, keep);
    },

    /** OpenCloudOS: ISOs per release and build; the mirrors publish no checksum files. */
    async opencloudos(product, keep) {
        const base = product.official.main;
        const versions = newestFirst((await listDirs(base)).filter((name) => /^\d+(\.\d+)?$/.test(name))).slice(0, keep);
        const releases = [];

        for (const version of versions) {
            const files = [];
            let build = null;
            for (const arch of ['x86_64', 'aarch64']) {
                const dir = `${version}/isos/${arch}/`;
                const builds = newestFirst((await listDirs(`${base}${dir}`)).filter((name) => /^\d{8}\.\d+$/.test(name)));
                if (builds.length === 0) continue;
                const stamp = builds[0];
                build = build ?? stamp;
                for (const name of (await listFiles(`${base}${dir}${stamp}/`)).filter((name) => name.endsWith('.iso'))) {
                    const edition = name.match(/-(boot|everything|minimal)\.iso$/)?.[1] ?? 'iso';
                    files.push({ edition, arch, name, tree: 'main', path: `${dir}${stamp}/${name}` });
                }
            }
            if (files.length > 0) releases.push({ id: version, label: version, build, files });
        }
        return releases;
    },

    /** TencentOS Server: per-release ISO trees with a SHA256 CHECKSUM file. */
    async tencentos(product, keep) {
        const base = product.official.main;
        const versions = newestFirst((await listDirs(base)).filter((name) => /^\d+(\.\d+)?$/.test(name))).slice(0, keep);
        const releases = [];

        for (const version of versions) {
            const files = [];
            let build = null;
            for (const arch of ['x86_64', 'aarch64']) {
                const dir = `${version}/isos/${arch}/`;
                const builds = newestFirst((await listDirs(`${base}${dir}`)).filter((name) => /^\d{8}\.\d+$/.test(name)));
                if (builds.length === 0) continue;
                const stamp = builds[0];
                build = build ?? stamp;
                const { sums, sizes } = parseBsdSums(await text(`${base}${dir}${stamp}/CHECKSUM`));
                for (const [name, sha256] of sums) {
                    const match = name.match(new RegExp(`^TencentOS-Server-${version.replace(/\./g, '\\.')}-\\d{8}\\.\\d+-${arch}-(boot|everything|minimal)\\.iso$`));
                    if (!match) continue;
                    files.push({ edition: match[1], arch, name, tree: 'main', path: `${dir}${stamp}/${name}`, sha256, size: sizes.get(name) ?? null });
                }
            }
            if (files.length > 0) releases.push({ id: version, label: version, build, files });
        }
        return releases;
    },

    /** Anolis OS: ISOs under isos/GA/<arch>, with a .sha256sum (23) or .md5sum (8.x) each. */
    async anolis(product, keep) {
        const base = product.official.main;
        const versions = newestFirst((await listDirs(base)).filter((name) => /^\d+(\.\d+)?$/.test(name))).slice(0, keep);
        const releases = [];

        for (const version of versions) {
            const files = [];
            let label = version;
            for (const arch of ['x86_64', 'aarch64']) {
                const dir = `${version}/isos/GA/${arch}/`;
                const names = (await listFiles(`${base}${dir}`)).filter((name) => name.endsWith('.iso'));
                for (const name of names) {
                    const point = name.match(/^AnolisOS-([\d.]+)-/)?.[1];
                    if (point) label = label === version ? point : label;
                    const shaText = (await text(`${base}${dir}${name}.sha256sum`)) ?? '';
                    const sha256 = shaText.trim().split(/\s+/)[0];
                    const md5Text = /^[0-9a-f]{64}$/i.test(sha256) ? '' : ((await text(`${base}${dir}${name}.md5sum`)) ?? '');
                    const md5 = md5Text.trim().split(/\s+/)[0];
                    const hash = /^[0-9a-f]{64}$/i.test(sha256)
                        ? { sha256: sha256.toLowerCase() }
                        : /^[0-9a-f]{32}$/i.test(md5)
                            ? { md5: md5.toLowerCase() }
                            : null;
                    if (!hash) continue;
                    const edition = name.match(/-(boot|dvd|minimal|everything)\.iso$/)?.[1] ?? 'iso';
                    files.push({ edition, arch, name, tree: 'main', path: `${dir}${name}`, ...hash });
                }
            }
            if (files.length > 0) releases.push({ id: version, label, files });
        }
        return releases;
    },

    async virtio(product, keep) {
        const base = product.official.main;
        const html = (await text(base)) ?? '';
        const builds = newestFirst([...new Set([...html.matchAll(/href="(virtio-win-(0\.1\.\d+)-\d+)\/"/g)].map((match) => match[1]))]);
        return builds.slice(0, keep).map((dir) => {
            const version = dir.match(/0\.1\.\d+/)[0];
            return {
                id: version,
                label: version,
                links: [
                    { label: 'virtio-win ISO', url: `${base}${dir}/virtio-win-${version}.iso`, direct: true },
                    { label: 'Guest tools installer', url: `${base}${dir}/virtio-win-guest-tools.exe`, direct: true },
                ],
            };
        });
    },

    async debian(product, keep) {
        const { main, archive } = product.official;
        const point = /^\d+\.\d+\.\d+$/;
        const current = newestFirst((await listDirs(main)).filter((name) => point.test(name)))[0];
        const newestPerMajor = new Map();
        for (const version of newestFirst((await listDirs(archive)).filter((name) => point.test(name)))) {
            const major = version.split('.')[0];
            if (!newestPerMajor.has(major)) newestPerMajor.set(major, version);
        }
        const versions = [
            ...(current ? [[current, 'main']] : []),
            ...[...newestPerMajor.entries()]
                .filter(([major]) => major !== current?.split('.')[0])
                .sort((a, b) => Number(b[0]) - Number(a[0]))
                .map(([, version]) => [version, 'archive']),
        ];
        const releases = [];
        for (const [version, tree] of versions) {
            if (releases.length >= keep) break;
            const files = [];
            for (const arch of ['amd64', 'arm64']) {
                for (const [edition, dir, name] of [
                    ['netinst', 'iso-cd', `debian-${version}-${arch}-netinst.iso`],
                    ['dvd', 'iso-dvd', `debian-${version}-${arch}-DVD-1.iso`],
                ]) {
                    const sha256 = parseGnuSums(await text(`${product.official[tree]}${version}/${arch}/${dir}/SHA256SUMS`)).get(name);
                    if (sha256) files.push({ edition, arch, name, tree, path: `${version}/${arch}/${dir}/${name}`, sha256 });
                }
            }
            if (files.length) releases.push({ id: version, label: version, files });
        }
        return releases;
    },

    async fedora(product, keep) {
        const base = product.official.main;
        const releases = [];
        for (const version of newestFirst((await listDirs(base)).filter((name) => /^\d+$/.test(name)))) {
            if (releases.length >= keep) break;
            const files = [];
            const spins = [
                ['workstation', 'Workstation', 'x86_64', /^Fedora-Workstation-Live-[\w.-]+\.iso$/],
                ['workstation', 'Workstation', 'aarch64', /^Fedora-Workstation-Live-[\w.-]+\.iso$/],
                ['server-dvd', 'Server', 'x86_64', /^Fedora-Server-dvd-[\w.-]+\.iso$/],
            ];
            for (const [edition, spin, arch, pattern] of spins) {
                const dir = `${version}/${spin}/${arch}/iso/`;
                const listing = await text(`${base}${dir}`);
                const checksum = listing?.match(/href="(Fedora-[\w.-]+-CHECKSUM)"/)?.[1];
                if (!checksum) continue;
                const { sums, sizes } = parseBsdSums(await text(`${base}${dir}${checksum}`));
                for (const [name, sha256] of sums) {
                    if (pattern.test(name)) files.push({ edition, arch, name, tree: 'main', path: `${dir}${name}`, sha256, size: sizes.get(name) ?? null });
                }
            }
            if (files.length) releases.push({ id: version, label: version, files });
        }
        return releases;
    },

    async opensuse(product, keep) {
        const base = product.official.main;
        const releases = [];
        for (const version of newestFirst((await listDirs(base)).filter((name) => /^1[5-9]\.\d+$/.test(name)))) {
            if (releases.length >= keep) break;
            const files = [];
            if (Number(version.split('.')[0]) >= 16) {
                // Leap 16: offline installer, published with SHA-512 only.
                const listing = (await text(`${base}${version}/offline/`)) ?? '';
                for (const arch of ['x86_64', 'aarch64']) {
                    const name = listing.match(new RegExp(`href="\\./(Leap-${version.replace('.', '\\.')}-offline-installer-${arch}-Build[\\d.]+\\.install\\.iso)"`))?.[1];
                    if (!name) continue;
                    const sha512 = (await text(`${base}${version}/offline/${name}.sha512`))?.match(/^[0-9a-f]{128}/)?.[0];
                    if (sha512) files.push({ edition: 'installer', arch, name, tree: 'main', path: `${version}/offline/${name}`, sha512 });
                }
            } else {
                const name = `openSUSE-Leap-${version}-DVD-x86_64-Media.iso`;
                const sha256 = (await text(`${base}${version}/iso/${name}.sha256`))?.match(/^[0-9a-f]{64}/)?.[0];
                if (sha256) files.push({ edition: 'dvd', arch: 'x86_64', name, tree: 'main', path: `${version}/iso/${name}`, sha256 });
            }
            if (files.length) releases.push({ id: version, label: `Leap ${version}`, files });
        }
        return releases;
    },

    async arch(product, keep) {
        const base = product.official.main;
        const releases = [];
        for (const date of newestFirst((await listDirs(base)).filter((name) => /^\d{4}\.\d{2}\.\d{2}$/.test(name)))) {
            if (releases.length >= keep) break;
            const name = `archlinux-${date}-x86_64.iso`;
            const sha256 = parseGnuSums(await text(`${base}${date}/sha256sums.txt`)).get(name);
            if (sha256) releases.push({ id: date, label: date, released: date.replace(/\./g, '-'), files: [{ edition: 'installer', arch: 'x86_64', name, tree: 'main', path: `${date}/${name}`, sha256 }] });
        }
        return releases;
    },

    async proxmox(product, keep) {
        const base = product.official.main;
        const html = (await text(base)) ?? '';
        const names = [...new Set([...html.matchAll(/href="\.?\/?(proxmox-ve_(\d+\.\d+-\d+)\.iso)"/g)].map((match) => match[1]))];
        const releases = [];
        for (const name of newestFirst(names)) {
            if (releases.length >= keep) break;
            const version = name.match(/_(\d+\.\d+-\d+)\.iso$/)[1];
            const sha256 = parseGnuSums(await text(`${base}${name}.sha256`)).get(name);
            if (sha256) releases.push({ id: version, label: version.replace(/-\d+$/, ''), files: [{ edition: 'installer', arch: 'amd64', name, tree: 'main', path: name, sha256 }] });
        }
        return releases;
    },

    async truenas(product, keep) {
        const base = product.official.main;
        const html = (await text(base)) ?? '';
        // Newest point release of each of the newest trains (Goldeye, Fangtooth, …).
        const byTrain = new Map();
        for (const match of html.matchAll(/href="(TrueNAS-SCALE-([A-Za-z]+)\/([\d.]+)\/TrueNAS-SCALE-\3\.iso)"/g)) {
            const [, path, train, version] = match;
            const list = byTrain.get(train) ?? [];
            list.push({ path, version });
            byTrain.set(train, list);
        }
        const trains = [...byTrain.keys()].reverse().slice(0, keep);
        const releases = [];
        for (const train of trains) {
            const newest = newestFirst(byTrain.get(train), (entry) => entry.version)[0];
            const sha256 = (await text(`${base}${newest.path}.sha256`))?.match(/[0-9a-f]{64}/)?.[0];
            if (sha256) releases.push({ id: newest.version, label: `${newest.version} (${train})`, files: [{ edition: 'installer', arch: 'amd64', name: newest.path.split('/').pop(), tree: 'main', path: newest.path, sha256 }] });
        }
        return releases;
    },

    /** Linux Mint: Cinnamon, MATE and Xfce editions of the newest point releases. */
    async linuxmint(product, keep) {
        const base = product.official.main;
        const versions = newestFirst((await listDirs(base)).filter((name) => /^\d+(\.\d+)?$/.test(name)));
        const releases = [];
        for (const version of versions) {
            if (releases.length >= keep) break;
            const sums = parseGnuSums(await text(`${base}${version}/sha256sum.txt`));
            const files = [...sums]
                .filter(([name]) => /^linuxmint-[\d.]+-(cinnamon|mate|xfce)-64bit\.iso$/.test(name))
                .map(([name, sha256]) => ({ edition: name.match(/-(cinnamon|mate|xfce)-/)[1], arch: 'x64', name, tree: 'main', path: `${version}/${name}`, sha256 }));
            if (files.length > 0) releases.push({ id: version, label: version, files });
        }
        return releases;
    },

    /** Alpine Linux: newest point release of each of the newest branches, from latest-releases.yaml. */
    async alpine(product, keep) {
        const base = product.official.main;
        const branches = newestFirst((await listDirs(base)).filter((name) => /^v\d+\.\d+$/.test(name)), (name) => name.slice(1));
        const flavors = { 'alpine-standard': 'standard', 'alpine-extended': 'extended', 'alpine-virt': 'virt' };
        const releases = [];
        for (const branch of branches) {
            if (releases.length >= keep) break;
            const files = [];
            let version = null;
            let released;
            for (const arch of ['x86_64', 'aarch64']) {
                const yaml = (await text(`${base}${branch}/releases/${arch}/latest-releases.yaml`)) ?? '';
                for (const block of yaml.split(/\n-\n/)) {
                    const field = (key) => block.match(new RegExp(`^\\s*${key}:\\s*(.+)$`, 'm'))?.[1].trim();
                    const edition = flavors[field('flavor')];
                    const name = field('file');
                    const sha256 = field('sha256');
                    if (!edition || !name?.endsWith('.iso') || !/^[0-9a-f]{64}$/.test(sha256 ?? '')) continue;
                    version ??= field('version');
                    released ??= field('date');
                    files.push({ edition, arch, name, tree: 'main', path: `${branch}/releases/${arch}/${name}`, sha256, size: Number(field('size')) || undefined });
                }
            }
            if (files.length > 0) releases.push({ id: branch.slice(1), label: version ?? branch.slice(1), released, files });
        }
        return releases;
    },

    /** Manjaro: the current KDE, GNOME and Xfce images listed on manjaro.org (only the newest is kept online). */
    async manjaro(product, keep) {
        const html = (await text(product.listing)) ?? '';
        const names = [...new Set([...html.matchAll(/download\.manjaro\.org\/((kde|gnome|xfce)\/([\d.]+)\/manjaro-\2-[\w.-]+\.iso)/g)].map((match) => match[1]))];
        const byVersion = new Map();
        for (const path of names) {
            const [edition, version] = path.split('/');
            const sha256 = (await text(`${product.official.main}${path}.sha256`))?.match(/^[0-9a-f]{64}/)?.[0];
            if (!sha256) continue;
            const list = byVersion.get(version) ?? [];
            list.push({ edition, arch: 'x64', name: path.split('/').pop(), tree: 'main', path, sha256 });
            byVersion.set(version, list);
        }
        return newestFirst([...byVersion.keys()]).slice(0, keep).map((version) => ({ id: version, label: version, files: byVersion.get(version) }));
    },

    /** fnOS: the x86 ISO and the UEFI ARM ISO, read from fnnas.com's download pages (MD5 is all
        fnOS publishes), plus a link to the per-board ARM images. */
    async fnos(product) {
        const page = async (url) => ((await text(url)) ?? '').replace(/\\"/g, '"');
        const x86 = (await page(product.homepage)).match(/"download":\{"version":"([\d.]+)","url":"(https:[^"]+\.iso)","hash":"([0-9a-f]{32})"/);
        if (!x86) return [];
        const arm = (await page(product.armPage)).match(/"url":"(https:[^"]+\/arm\/iso\/[^"]+\.iso)","hash":"([0-9a-f]{32})"/);
        const links = [{ label: 'x86_64 ISO', url: x86[2], md5: x86[3], direct: true }];
        if (arm) links.push({ label: 'ARM64 UEFI ISO', url: arm[1], md5: arm[2], direct: true });
        links.push({ label: 'ARM board images', url: product.armPage });
        return [{ id: x86[1], label: x86[1], links }];
    },

    /**
     * UOS desktop images. UnionTech publishes the file list and SHA-256 only inside its
     * download page's script (behind a firewall that refuses scripts), so the list lives
     * in the config (`product.releases`, copied from chinauos.com). Each file is checked
     * daily through the public link API the download page itself uses; files that no
     * longer resolve are dropped. Downloads go through the API worker's /uos/ route,
     * which fetches a fresh, short-lived link on every click.
     */
    async uos(product, keep) {
        product.official = { main: `${site.api}/uos/` };
        const releases = [];
        for (const release of product.releases ?? []) {
            if (releases.length >= keep) break;
            const files = await pool(release.files, 3, async (file) => {
                const link = ((await text(`${product.linkApi}?${new URLSearchParams({ iso_name: file.path, file_name: file.path })}`)) ?? '').trim();
                if (!/^https:\/\/cdimage-download\.chinauos\.com\//.test(link)) return null;
                const size = await sizeOf(link);
                if (!size) return null;
                return { edition: file.edition ?? 'desktop', arch: file.arch, name: file.path.split('/').pop(), tree: 'main', path: file.path, sha256: file.sha256, size };
            });
            const found = files.filter(Boolean);
            if (found.length > 0) releases.push({ id: release.id, label: release.label, released: release.released, files: found });
        }
        return releases;
    },

    /** Memtest86+: the newest releases on memtest.org, with the vendor's sha256sum.txt. */
    async memtest(product, keep) {
        const base = product.official.main;
        const html = (await text(product.homepage)) ?? '';
        const versions = newestFirst([...new Set([...html.matchAll(/\/download\/v([\d.]+)\//g)].map((match) => match[1]))]);
        const wanted = { 'x86_64.iso.zip': ['iso', 'x64'], 'arm64.iso.zip': ['iso', 'arm64'], 'USB_Installer.exe': ['windows', 'x64'] };
        const releases = [];
        for (const version of versions) {
            if (releases.length >= keep) break;
            const sums = parseGnuSums(await text(`${base}v${version}/sha256sum.txt`));
            const files = [];
            for (const [entry, sha256] of sums) {
                const name = entry.split('/').pop();
                const suffix = Object.keys(wanted).find((key) => name === `mt86plus_${version}_${key}`);
                if (suffix) files.push({ edition: wanted[suffix][0], arch: wanted[suffix][1], name, tree: 'main', path: `v${version}/${name}`, sha256 });
            }
            if (files.length > 0) releases.push({ id: version, label: version, files });
        }
        return releases;
    },

    /** SystemRescue: the current release from its download page, with the published .sha256. */
    async systemrescue(product) {
        const html = (await text(product.homepage)) ?? '';
        const version = html.match(/releases\/([\d.]+)\/systemrescue-\1-amd64\.iso/)?.[1];
        if (!version) return [];
        const name = `systemrescue-${version}-amd64.iso`;
        const sha256 = parseGnuSums(await text(`${product.official.main}${version}/${name}.sha256`)).get(name);
        return sha256 ? [{ id: version, label: version, files: [{ edition: 'iso', arch: 'amd64', name, tree: 'main', path: `${version}/${name}`, sha256 }] }] : [];
    },

    /** Hiren's BootCD PE: a single current ISO; version and SHA-256 come from its download page. */
    async hirens(product) {
        const html = (await text(product.homepage)) ?? '';
        const version = html.match(/\bv(1\.\d+\.\d+)\b/)?.[1];
        const sha256 = html.match(/\b([0-9a-fA-F]{64})\b/)?.[1]?.toLowerCase();
        if (!version || !sha256) return [];
        return [{ id: version, label: version, files: [{ edition: 'iso', arch: 'x64', name: 'HBCD_PE_x64.iso', tree: 'main', path: 'HBCD_PE_x64.iso', sha256 }] }];
    },

    /** GParted Live: SourceForge's current stable file (MD5 is what SourceForge publishes). */
    async gparted(product) {
        const release = JSON.parse((await text('https://sourceforge.net/projects/gparted/best_release.json')) ?? '{}').release;
        const version = release?.filename?.match(/gparted-live-([\d.]+-\d+)-amd64\.iso$/)?.[1];
        if (!version) return [];
        return [{
            id: version,
            label: version,
            released: release.date?.slice(0, 10),
            links: [
                { label: 'amd64 ISO', url: `https://downloads.sourceforge.net/project/gparted${release.filename}`, md5: release.md5sum, direct: true },
                { label: 'All GParted Live builds', url: product.homepage },
            ],
        }];
    },

    /** Clonezilla Live: the stable version named on clonezilla.org, served by SourceForge. */
    async clonezilla(product) {
        const html = (await text('https://clonezilla.org/downloads.php')) ?? '';
        const version = html.match(/stable<\/b>\s*-\s*<font[^>]*>(\d+\.\d+\.\d+-\d+)</i)?.[1];
        if (!version) return [];
        const name = `clonezilla-live-${version}-amd64.iso`;
        const sha256 = parseGnuSums(await text('https://clonezilla.org/downloads/stable/data/CHECKSUMS.TXT')).get(name);
        return [{
            id: version,
            label: version,
            links: [
                { label: 'amd64 ISO', url: `https://downloads.sourceforge.net/project/clonezilla/clonezilla_live_stable/${version}/${name}`, sha256, direct: true },
                { label: 'Other builds and checksums', url: product.homepage },
            ],
        }];
    },

    /**
     * RHEL: with an offline token in RH_OFFLINE_TOKEN (a repository secret), read the
     * newest point release of each major version, its image file names and SHA-256
     * from Red Hat's Customer Portal API. Only that public metadata is published: the
     * signed download links the API can issue belong to the token's account and are
     * never written out, so visitors still download with their own Red Hat login.
     * Without the secret the hand-written versions in the config are kept.
     */
    async rhel(product, keep) {
        const offline = process.env.RH_OFFLINE_TOKEN;
        if (!offline) return product.versions;
        const exchange = await fetch('https://sso.redhat.com/auth/realms/redhat-external/protocol/openid-connect/token', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': site.userAgent('iso-updater') },
            body: new URLSearchParams({ grant_type: 'refresh_token', client_id: 'rhsm-api', refresh_token: offline }),
        });
        const access = exchange.ok ? (await exchange.json()).access_token : null;
        if (!access) {
            console.error(`rhel: token exchange failed (HTTP ${exchange.status}); keeping the configured versions`);
            return product.versions;
        }
        const images = async (version, arch) => {
            const response = await fetch(`https://api.access.redhat.com/management/v1/images/rhel/${version}/${arch}`, {
                headers: { authorization: `Bearer ${access}`, 'user-agent': site.userAgent('iso-updater') },
            });
            if (!response.ok) return [];
            return ((await response.json()).body ?? []).filter((image) => /\.iso$/.test(image.filename ?? '') && /^[0-9a-f]{64}$/.test(image.checksum ?? ''));
        };
        const releases = [];
        for (const major of product.versions.map((version) => Number(version.id)).slice(0, keep)) {
            for (let minor = 12; minor >= 0; minor -= 1) {
                const version = `${major}.${minor}`;
                const found = (await pool(['x86_64', 'aarch64'], 2, (arch) => images(version, arch))).flat();
                if (found.length === 0) continue;
                releases.push({
                    id: String(major),
                    label: version,
                    released: found.map((image) => image.datePublished?.slice(0, 10)).filter(Boolean).sort()[0],
                    // Only the per-file links: each one already leads to Red Hat's sign-in and the download.
                    links: [
                        ...found
                            .filter((image) => /^rhel-\d+\.\d+-(x86_64|aarch64)-(dvd|boot)\.iso$/.test(image.filename))
                            // Red Hat's per-file Developer link: it asks the visitor to sign in with their
                            // own account, then downloads exactly this ISO.
                            .map((image) => ({
                                label: image.filename,
                                url: `https://developers.redhat.com/content-gateway/file/rhel/Red_Hat_Enterprise_Linux_${version}/${image.filename}`,
                                sha256: image.checksum,
                                direct: true,
                            })),
                    ],
                });
                break;
            }
        }
        return releases.length ? releases : product.versions;
    },

    async deepin(product, keep) {
        const base = product.official.main;
        const versions = newestFirst((await listDirs(base)).filter((name) => /^\d+(\.\d+)+$/.test(name)));
        const releases = [];

        for (const version of versions) {
            if (releases.length >= keep) break;
            const files = [];
            for (const arch of ['amd64', 'arm64']) {
                const sums = parseGnuSums(await text(`${base}${version}/${arch}/SHA256SUMS`));
                for (const [name, sha256] of sums) {
                    if (!/\.iso$/.test(name) || !name.includes(arch)) continue;
                    files.push({ edition: 'desktop', arch, name, tree: 'main', path: `${version}/${arch}/${name}`, sha256 });
                }
            }
            if (files.length > 0) releases.push({ id: version, label: version, files });
        }
        return releases;
    },

    async openeuler(product, keep) {
        const base = product.official.main;
        const versions = (await listDirs(base))
            .map((name) => name.match(/^openEuler-(\d{2}\.\d{2}(?:-LTS(?:-SP\d+)?)?)$/)?.[1])
            .filter(Boolean)
            .sort((a, b) => compareVersions(b.replace('-LTS', '').replace('-SP', '.'), a.replace('-LTS', '').replace('-SP', '.')));
        const releases = [];

        for (const version of versions) {
            if (releases.length >= keep) break;
            const files = [];
            for (const arch of ['x86_64', 'aarch64']) {
                const dir = `openEuler-${version}/ISO/${arch}/`;
                for (const [edition, name] of [
                    ['dvd', `openEuler-${version}-${arch}-dvd.iso`],
                    ['netinst', `openEuler-${version}-netinst-${arch}-dvd.iso`],
                ]) {
                    const sha256 = parseGnuSums(await text(`${base}${dir}${name}.sha256sum`)).get(name);
                    if (sha256) files.push({ edition, arch, name, tree: 'main', path: `${dir}${name}`, sha256 });
                }
            }
            if (files.length > 0) {
                releases.push({ id: version, label: version.replace(/-/g, ' '), lts: version.includes('LTS'), files });
            }
        }
        return releases;
    },

    async kali(product, keep) {
        const { main, old } = product.official;
        const fromDir = (names) => names.map((name) => name.match(/^kali-(\d{4}\.\d+[a-z]?)$/)?.[1]).filter(Boolean);
        const current = new Set(fromDir(await listDirs(main)));
        const archived = fromDir(await listDirs(old));
        const versions = newestFirst([...new Set([...current, ...archived])]);
        const releases = [];

        for (const version of versions) {
            if (releases.length >= keep) break;
            const tree = current.has(version) ? 'main' : 'old';
            const sums = parseGnuSums(await text(`${product.official[tree]}kali-${version}/SHA256SUMS`));
            const files = [];
            for (const edition of ['installer', 'live']) {
                for (const arch of ['amd64', 'arm64']) {
                    const name = `kali-linux-${version}-${edition}-${arch}.iso`;
                    if (sums.has(name)) files.push({ edition, arch, name, tree, path: `kali-${version}/${name}`, sha256: sums.get(name) });
                }
            }
            if (files.length > 0) releases.push({ id: version, label: version, files });
        }
        return releases;
    },
};

/* -------------------------------------------------------------- assembly */

const EDITIONS = {
    workstation: 'Workstation',
    'server-dvd': 'Server DVD',
    windows: 'Windows package',
    linux: 'Linux package',
    livecd: 'LiveCD',
    installer: 'Installer',
    appliance: 'Appliance',
    macos: 'macOS',
    package: 'Atlas package',
    manager: 'Atlas Manager',
    desktop: 'Desktop',
    'live-server': 'Server',
    dvd: 'DVD',
    boot: 'Boot',
    minimal: 'Minimal',
    netinst: 'Network install',
    installer: 'Installer',
    live: 'Live',
    cinnamon: 'Cinnamon',
    mate: 'MATE',
    xfce: 'Xfce',
    kde: 'KDE Plasma',
    gnome: 'GNOME',
    standard: 'Standard',
    extended: 'Extended',
    virt: 'Virtual',
    education: 'Education',
    iso: 'ISO image',
    usb: 'USB image',
    macos: 'macOS package',
    portable: 'Portable',
    efi: 'UEFI network boot',
    kpxe: 'Legacy BIOS network boot',
    secureboot: 'Secure Boot ISO',
    appimage: 'AppImage',
};

// Most useful image first on every page.
const EDITION_ORDER = ['package', 'manager', 'windows', 'linux', 'livecd', 'workstation', 'server-dvd', 'desktop', 'cinnamon', 'kde', 'standard', 'gnome', 'mate', 'xfce', 'extended', 'virt', 'installer', 'dvd', 'dvd1', 'live-server', 'live', 'minimal', 'netinst', 'boot'];

/** Base URL of every tree a source serves for this product: { official: { tree: url }, tuna: {...} }. */
function sourcesFor(product, registry) {
    const sources = { official: product.official };
    for (const mirror of registry) {
        const trees = {};
        for (const [tree, prefix] of Object.entries(product.mirrorPaths ?? {})) {
            trees[tree] = `${mirror.base}${mirror.paths?.[product.id] ?? prefix}`;
        }
        if (Object.keys(trees).length > 0) sources[mirror.id] = trees;
    }
    return sources;
}

const urlFor = (sources, sourceId, file) => {
    const base = sources[sourceId]?.[file.tree];
    return base ? `${base}${file.path}` : null;
};

async function finishRelease(sources, release) {
    // Sizes: checksum files sometimes carry them; otherwise ask the official server.
    await pool(release.files, 4, async (file) => {
        if (!file.size) file.size = await sizeOf(urlFor(sources, 'official', file));
    });
    // Checksum files can list images the server no longer hosts (Kali's live ISOs are torrent-only).
    const hosted = await pool(release.files, 4, (file) => (file.size ? true : officialHas(urlFor(sources, 'official', file))));
    release.files = release.files.filter((file, index) => hosted[index]);
    if (release.files.length === 0) return null;

    // A mirror is offered for a release only when it serves the release's first mirrored file.
    // Files in a tree the mirror does not carry (Ubuntu arm64, archived Kali) stay on the official server.
    const probe = release.files.find((file) => Object.keys(sources).some((id) => id !== 'official' && sources[id][file.tree]));
    const mirrorIds = probe ? Object.keys(sources).filter((id) => id !== 'official' && sources[id][probe.tree]) : [];
    const available = await pool(mirrorIds, 8, (id) => mirrorHas(urlFor(sources, id, probe)));

    return {
        id: release.id,
        label: release.label,
        ...(release.lts ? { lts: true } : {}),
        ...(release.build ? { build: release.build } : {}),
        ...(release.released ? { released: release.released } : {}),
        mirrors: mirrorIds.filter((id, index) => available[index]),
        files: [...release.files].sort((a, b) => EDITION_ORDER.indexOf(a.edition) - EDITION_ORDER.indexOf(b.edition)).map((file) => ({
            edition: EDITIONS[file.edition] ?? file.edition,
            arch: file.arch,
            name: file.name,
            tree: file.tree,
            path: file.path,
            size: file.size ?? null,
            ...(file.sha256 ? { sha256: file.sha256 } : {}),
            ...(file.sha512 ? { sha512: file.sha512 } : {}),
            ...(file.md5 ? { md5: file.md5 } : {}),
        })),
    };
}

function publicProduct(product) {
    // Scraper inputs stay out of the published catalogue.
    const { scraper, official, mirrorPaths, versions, eol, releases, linkApi, listing, armPage, labelMatch, versionSort, folders, filePatterns, major, ...rest } = product;
    return rest;
}

/* ------------------------------------------------------- support dates */

const eolCache = new Map();

/** Release cycles from endoflife.date, or null when the service is unreachable. */
async function eolCycles(slug) {
    if (!eolCache.has(slug)) {
        eolCache.set(slug, (async () => {
            try {
                const body = await text(`https://endoflife.date/api/${slug}.json`);
                return body ? JSON.parse(body) : null;
            } catch (error) {
                console.error(`endoflife.date/${slug}: ${error.message}`);
                return null;
            }
        })());
    }
    return eolCache.get(slug);
}

const isoDate = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);

/**
 * Adds released / eol / supported to each version. With `eol.versions`, the
 * product's release list itself comes from endoflife.date (newest `keep` cycles
 * that have shipped), keeping the portal links of the hand-written entries.
 */
async function withSupportDates(product, versions, keep) {
    if (!product.eol?.slug) return versions;
    const cycles = await eolCycles(product.eol.slug);
    if (!cycles) return versions;

    const today = new Date().toISOString().slice(0, 10);
    let list = versions;
    if (product.eol.versions) {
        const links = versions[0]?.links ?? [];
        list = cycles
            .filter((cycle) => isoDate(cycle.releaseDate) && cycle.releaseDate <= today)
            .slice(0, keep)
            .map((cycle) => ({ id: String(cycle.cycle), label: String(cycle.cycle), links }));
        if (list.length === 0) list = versions;
    }

    return list.map((version) => {
        const key = product.eol.cycles?.[version.id] ?? (product.eol.major ? String(version.id).split(/[.-]/)[0] : version.id);
        const cycle = cycles.find((entry) => String(entry.cycle) === String(key));
        if (!cycle) return version;
        const released = isoDate(cycle.releaseDate);
        const eol = isoDate(cycle.eol);
        const supported = eol ? eol >= today : cycle.eol === false;
        const latest = typeof cycle.latest === 'string' ? cycle.latest : null;
        return { ...version, ...(released ? { released } : {}), ...(eol ? { eol } : {}), ...(latest ? { latest } : {}), supported };
    });
}

/* ----------------------------------------------------------- image links */

/**
 * Hand-written Chinese ISO editions (SQL Server) sit in the config as eD2k or
 * magnet links. Each image is published once with its file name and size, so
 * the page never parses a link and two links for the same ISO stay one entry.
 */
function parseImageLink(value) {
    const url = String(value ?? '').trim();

    if (/^ed2k:\/\/\|file\|/i.test(url)) {
        const [, , encodedName, rawSize, hash] = url.split('|');
        const file = decodeURIComponent(encodedName ?? '');
        if (!file || !/^\d+$/.test(rawSize ?? '') || !/^[0-9a-f]{32}$/i.test(hash ?? '')) {
            throw new Error(`malformed eD2k link: ${url}`);
        }
        return { kind: 'ed2k', url, file, size: Number(rawSize) };
    }

    if (/^magnet:\?/i.test(url)) {
        const params = new URLSearchParams(url.slice(url.indexOf('?') + 1));
        if (!/^urn:btih:[0-9a-f]{40}$/i.test(params.get('xt') ?? '')) {
            throw new Error(`magnet link without a 40-character btih: ${url}`);
        }
        const size = Number(params.get('xl'));
        return {
            kind: 'magnet',
            url,
            file: params.get('dn') ?? null,
            size: Number.isFinite(size) && size > 0 ? size : null,
        };
    }

    throw new Error(`unsupported image link: ${url}`);
}

/** Replaces `images` with the parsed form, checking that its links agree. */
function normalizeImages(version) {
    const source = version.images ?? [];
    if (source.length === 0) return version;

    const images = source.map((image) => {
        const links = (image.links ?? []).map(parseImageLink);
        if (links.length === 0) throw new Error(`image "${image.label ?? '(no label)'}" has no links`);

        const file = links.find((link) => link.file)?.file ?? null;
        const size = links.find((link) => link.size)?.size ?? null;
        for (const link of links) {
            if (file && link.file && link.file !== file) throw new Error(`image ${file}: links disagree on the file name`);
            if (size && link.size && link.size !== size) throw new Error(`image ${file}: links disagree on the size`);
        }

        const label = String(image.label ?? '').replace(/\s+/g, ' ').trim();
        return {
            label: label || file,
            file,
            size,
            links: links.map(({ kind, url }) => ({ kind, url })),
        };
    });

    return { ...version, images };
}

/* -------------------------------------------------------- mirror health */

/** Whether each mirror answers at all, and how fast from the CI runner (informational). */
async function mirrorHealth(registry) {
    const checked = new Date().toISOString();
    return pool(registry, 8, async (mirror) => {
        const started = Date.now();
        try {
            const response = await request(mirror.base, { method: 'HEAD', timeout: 15_000 });
            return { id: mirror.id, ok: response.status < 500, status: response.status, ms: Date.now() - started, checked };
        } catch (error) {
            return { id: mirror.id, ok: false, status: 0, ms: null, checked, error: error.name === 'AbortError' ? 'timeout' : error.message };
        }
    });
}

async function main() {
    const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
    const keep = config.keep ?? 3;

    let previous = { products: [] };
    try {
        previous = JSON.parse(await readFile(OUTPUT_PATH, 'utf8'));
    } catch {
        /* first run */
    }
    const previousById = new Map((previous.products ?? []).map((product) => [product.id, product]));

    const failures = [];
    const products = [];

    for (const product of config.products) {
        if (ONLY.size > 0 && !ONLY.has(product.id)) {
            const kept = previousById.get(product.id);
            if (kept) products.push(kept);
            continue;
        }

        if (!product.scraper) {
            const versions = await withSupportDates(product, product.versions.slice(0, keep).map(normalizeImages), keep);
            products.push({ ...publicProduct(product), versions });
            continue;
        }

        try {
            if (product.linksOnly) {
                const versions = await withSupportDates(product, (await scrapers[product.scraper](product, keep)).slice(0, keep), keep);
                if (!versions.length) throw new Error('no releases found');
                products.push({ ...publicProduct(product), versions });
                console.error(`${product.id}: ${versions.map((version) => version.label).join(' · ')}`);
                continue;
            }
            const candidates = await scrapers[product.scraper](product, keep);
            const allSources = sourcesFor(product, config.mirrors);
            const releases = [];
            for (const release of candidates) {
                if (releases.length >= keep) break;
                const finished = await finishRelease(allSources, release);
                if (finished) releases.push(finished);
            }
            if (releases.length === 0) throw new Error('no releases found');

            // Publish only the sources that serve at least one release.
            const used = new Set(['official', ...releases.flatMap((release) => release.mirrors)]);
            const sources = Object.fromEntries(Object.entries(allSources).filter(([id]) => used.has(id)));
            products.push({ ...publicProduct(product), sources, versions: await withSupportDates(product, releases, keep) });
            console.error(`${product.id}: ${releases.map((release) => `${release.label} [${release.files.length} files; ${release.mirrors.join(', ')}]`).join(' · ')}`);
        } catch (error) {
            const kept = previousById.get(product.id);
            failures.push(`${product.id}: ${error.message}`);
            if (kept) {
                console.error(`${product.id}: ${error.message} — keeping the previous entry`);
                products.push(kept);
            } else {
                console.error(`${product.id}: ${error.message} — no previous entry to keep`);
            }
        }
    }

    const health = new Map((await mirrorHealth(config.mirrors)).map((entry) => [entry.id, entry]));
    const down = [...health.values()].filter((entry) => !entry.ok).map((entry) => entry.id);
    if (down.length) console.error(`mirrors not answering: ${down.join(', ')}`);

    const output = {
        updated: new Date().toISOString(),
        keep,
        platforms: config.platforms,
        mirrors: config.mirrors.map(({ id, label, country, region, base }) => {
            const { ok, ms, checked } = health.get(id) ?? {};
            return { id, label, country, region, base, health: { ok: Boolean(ok), ms: ms ?? null, checked } };
        }),
        products,
    };

    const json = `${JSON.stringify(output, null, 2)}\n`;
    if (DRY_RUN) {
        process.stdout.write(json);
    } else {
        await writeFile(OUTPUT_PATH, json);
        console.error(`wrote ${path.relative(ROOT, OUTPUT_PATH)}: ${products.length} products`);
    }

    // Fail the run only when a product disappeared entirely.
    const missing = config.products.filter((product) => !products.some((entry) => entry.id === product.id));
    if (missing.length > 0) {
        console.error(`missing products: ${missing.map((product) => product.id).join(', ')}`);
        process.exitCode = 1;
    } else if (failures.length > 0) {
        console.error(`::warning::${failures.length} vendor(s) unreachable; kept previous data: ${failures.join('; ')}`);
    }
}

await main();
