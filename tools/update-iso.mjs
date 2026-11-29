#!/usr/bin/env node
/**
 * Regenerates data/iso.json — the Linux, VMware and SQL Server side of the index.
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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.join(ROOT, 'data', 'iso.config.json');
const OUTPUT_PATH = path.join(ROOT, 'data', 'iso.json');
const DRY_RUN = process.argv.includes('--dry-run');
const USER_AGENT = 'iso.404x.io-catalog-updater (+https://github.com/Jas0n0ss/msdl)';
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
            headers: { 'user-agent': USER_AGENT },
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
        const majors = newestFirst((await listDirs(base)).filter((name) => /^\d+$/.test(name))).slice(0, keep);
        const releases = [];

        for (const major of majors) {
            const files = [];
            let minor = null;
            for (const arch of ['x86_64', 'aarch64']) {
                const dir = `${major}/isos/${arch}/`;
                const { sums, sizes } = parseBsdSums(await text(`${base}${dir}CHECKSUM`));
                for (const [name, sha256] of sums) {
                    const match = name.match(new RegExp(`^Rocky-(\\d+\\.\\d+)-(?:\\d{8}\\.\\d+-)?${arch}-(dvd1?|minimal|boot)\\.iso$`));
                    if (!match) continue;
                    minor = minor && compareVersions(minor, match[1]) > 0 ? minor : match[1];
                    files.push({ edition: match[2].replace(/1$/, ''), arch, name, tree: 'main', path: `${dir}${name}`, sha256, size: sizes.get(name) ?? null });
                }
            }
            // A directory can hold the previous point release's images for a while; keep the newest.
            // Each image is published twice (dated and undated); the undated name outlives respins.
            const current = files
                .filter((file) => file.name.startsWith(`Rocky-${minor}-`))
                .filter((file, _, all) => !/-\d{8}\.\d+-/.test(file.name) || !all.some((other) => other !== file && other.edition === file.edition && other.arch === file.arch && !/-\d{8}\.\d+-/.test(other.name)));
            if (current.length > 0) releases.push({ id: major, label: minor, files: current });
        }
        return releases;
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
    desktop: 'Desktop',
    'live-server': 'Server',
    dvd: 'DVD',
    boot: 'Boot',
    minimal: 'Minimal',
    netinst: 'Network install',
    installer: 'Installer',
    live: 'Live',
};

// Most useful image first on every page.
const EDITION_ORDER = ['desktop', 'installer', 'dvd', 'dvd1', 'live-server', 'live', 'minimal', 'netinst', 'boot'];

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
    const hosted = await pool(release.files, 4, (file) => (file.size ? true : mirrorHas(urlFor(sources, 'official', file))));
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
        mirrors: mirrorIds.filter((id, index) => available[index]),
        files: [...release.files].sort((a, b) => EDITION_ORDER.indexOf(a.edition) - EDITION_ORDER.indexOf(b.edition)).map((file) => ({
            edition: EDITIONS[file.edition] ?? file.edition,
            arch: file.arch,
            name: file.name,
            tree: file.tree,
            path: file.path,
            size: file.size ?? null,
            sha256: file.sha256,
        })),
    };
}

function publicProduct(product) {
    const { scraper, official, mirrorPaths, versions, eol, ...rest } = product;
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
        const key = product.eol.cycles?.[version.id] ?? version.id;
        const cycle = cycles.find((entry) => String(entry.cycle) === String(key));
        if (!cycle) return version;
        const released = isoDate(cycle.releaseDate);
        const eol = isoDate(cycle.eol);
        const supported = eol ? eol >= today : cycle.eol === false;
        return { ...version, ...(released ? { released } : {}), ...(eol ? { eol } : {}), supported };
    });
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
        if (!product.scraper) {
            const versions = await withSupportDates(product, product.versions.slice(0, keep), keep);
            products.push({ ...publicProduct(product), versions });
            continue;
        }

        try {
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
