/* ==========================================================================
   Linux, virtualisation and SQL Server images (iso.html)
   iso.html           overview of every platform
   iso.html?id=ubuntu one product: its latest three releases, per architecture,
                      served from the mirror nearest the visitor.
   Data: data/iso.json, regenerated daily by tools/update-iso.mjs.
   ========================================================================== */

(() => {
    'use strict';

    const MIRROR_KEY = 'iso-mirror';
    const main = document.getElementById('main');
    const tr = (text) => window.msdlI18n?.translate(text) ?? text;

    const escapeHtml = (value) =>
        String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const safeUrl = (value) => (/^https:\/\//i.test(String(value ?? '')) ? String(value) : '#');
    /** Download addresses that leave HTTP: eD2k and BitTorrent magnets. */
    const protocolUrl = (value) =>
        /^(https:\/\/|magnet:\?xt=urn:btih:[0-9a-f]{40}(&|$)|ed2k:\/\/\|file\|)/i.test(String(value ?? '')) ? String(value) : '#';
    const hostOf = (url) => {
        try {
            return new URL(url).host;
        } catch {
            return '';
        }
    };

    function formatSize(bytes) {
        if (!bytes) return '';
        const gib = bytes / 1024 ** 3;
        return gib >= 1 ? `${gib.toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
    }

    const ICON_DOWNLOAD = '<svg class="icon" aria-hidden="true" focusable="false" viewBox="0 0 20 20"><path d="M10 3v8.4m0 0 3.2-3.2M10 11.4 6.8 8.2M4 16h12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const ICON_EXTERNAL = '<svg class="icon" aria-hidden="true" focusable="false" viewBox="0 0 20 20"><path d="M8 4.2h7.8V12M15.8 4.2 6.2 13.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    const EDITION_NOTES = {
        Desktop: 'Graphical desktop installer',
        Server: 'Server installer, no desktop',
        DVD: 'Full offline installer',
        Boot: 'Small boot image, installs over the network',
        Minimal: 'Minimal package set',
        'Network install': 'Installs packages over the network',
        Installer: 'Offline installer',
        Live: 'Boots straight into a live desktop',
        'Atlas package': 'Open it with Atlas Manager on a fresh Windows install',
        'Atlas Manager': 'Applies the package; run it on Windows',
    };

    const PLATFORM_LABELS = { windows: 'Microsoft', linux: 'Linux', database: 'Database', virt: 'Virtualisation', router: 'Router', tools: 'Tools' };

    /* ------------------------------------------------------------ location */

    const REGION_OF = {};
    const assign = (region, codes) => codes.split(' ').forEach((code) => { REGION_OF[code] = region; });
    assign('cn', 'CN');
    assign('asia', 'HK MO TW JP KR KP SG MY TH VN ID PH IN BD PK LK NP MM KH LA MN BN BT MV KZ KG UZ TJ TM AF');
    assign('oceania', 'AU NZ PG FJ NC PF WS TO VU SB GU');
    assign('americas', 'US CA MX GT BZ SV HN NI CR PA CU DO HT JM PR BS BB TT CO VE EC PE BO CL AR UY PY BR GY SR');
    // Europe, plus the Middle East and Africa, whose best-connected mirrors are usually European.
    const regionFor = (country) => REGION_OF[country] ?? (country ? 'europe' : null);

    const TIMEZONE_COUNTRY = {
        'Asia/Shanghai': 'CN', 'Asia/Chongqing': 'CN', 'Asia/Harbin': 'CN', 'Asia/Urumqi': 'CN',
        'Asia/Hong_Kong': 'HK', 'Asia/Taipei': 'TW', 'Asia/Tokyo': 'JP', 'Asia/Seoul': 'KR', 'Asia/Singapore': 'SG',
        'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Pacific/Auckland': 'NZ',
        'Europe/Berlin': 'DE', 'Europe/Amsterdam': 'NL', 'Europe/Zurich': 'CH', 'Europe/Copenhagen': 'DK', 'Europe/London': 'GB',
        'America/New_York': 'US', 'America/Chicago': 'US', 'America/Denver': 'US', 'America/Los_Angeles': 'US',
    };

    function guessFromTimezone() {
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
        if (TIMEZONE_COUNTRY[zone]) return { country: TIMEZONE_COUNTRY[zone], region: regionFor(TIMEZONE_COUNTRY[zone]) };
        const area = zone.split('/')[0];
        const region = { Asia: 'asia', Australia: 'oceania', Pacific: 'oceania', Europe: 'europe', Africa: 'europe', America: 'americas' }[area];
        return { country: null, region: region ?? null };
    }

    /** Visitor location: Cloudflare's edge says where the request came from; the time zone is the fallback. */
    async function detectLocation() {
        if (window.isoUi?.location) return window.isoUi.location;
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 2500);
            const response = await fetch('/cdn-cgi/trace', { cache: 'no-store', signal: controller.signal });
            clearTimeout(timer);
            if (response.ok) {
                const country = (await response.text()).match(/^loc=([A-Z]{2})$/m)?.[1];
                if (country && country !== 'XX' && country !== 'T1') return { country, region: regionFor(country), source: 'network' };
            }
        } catch {
            /* not behind Cloudflare (local preview) or blocked */
        }
        return { ...guessFromTimezone(), source: 'timezone' };
    }

    const countryName = (code) => {
        if (!code) return '';
        try {
            const lang = window.msdlI18n?.lang === 'zh' ? 'zh-CN' : 'en';
            return new Intl.DisplayNames([lang], { type: 'region' }).of(code) ?? code;
        } catch {
            return code;
        }
    };

    /* --------------------------------------------------------------- state */

    const state = {
        data: null,
        windows: null,
        location: { country: null, region: null },
        product: null,
        version: null,
        arch: null,
        mirror: 'auto',
        // Which "after the download" tab is open; kept across re-renders.
        next: 'usb',
        os: /Win/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? '') ? 'windows' : /Mac/i.test(navigator.platform ?? '') ? 'macos' : 'linux',
        // productId:versionId → { fastest, ms: { mirrorId: milliseconds } } from the in-browser speed test
        speed: {},
    };

    let storedMirror = 'auto';
    try {
        storedMirror = localStorage.getItem(MIRROR_KEY) ?? 'auto';
    } catch {
        /* storage blocked */
    }

    const registry = () => new Map((state.data?.mirrors ?? []).map((mirror) => [mirror.id, mirror]));

    /** Mirrors serving this release, nearest first: same country, then same region. */
    const healthy = (mirror) => mirror.health?.ok !== false;

    function rankedMirrors(release) {
        const known = registry();
        const list = (release.mirrors ?? []).map((id) => known.get(id)).filter(Boolean);
        const { country, region } = state.location;
        const score = (mirror) => (country && mirror.country === country ? 0 : region && mirror.region === region ? 1 : 2);
        return list
            .map((mirror, index) => ({ mirror, index }))
            .sort((a, b) => score(a.mirror) - score(b.mirror) || a.index - b.index)
            .map((entry) => ({ ...entry.mirror, near: score(entry.mirror) < 2 }));
    }

    const speedKey = (release) => `${state.product?.id}:${release.id}`;

    /** The mirror auto mode picks: the fastest one measured from this browser, else the nearest healthy one, else the vendor's server. */
    function autoMirror(release) {
        const measured = state.speed[speedKey(release)]?.fastest;
        if (measured && (measured === 'official' || release.mirrors?.includes(measured))) return measured;
        const best = rankedMirrors(release).find(healthy);
        return best?.near ? best.id : 'official';
    }

    /**
     * Speed test: time a HEAD request to the nearest few mirrors and the vendor's
     * server, from the visitor's own connection, and let auto mode use the fastest.
     * Opaque (no-cors) responses are enough: only the round trip is measured.
     */
    async function measureMirrors(product, release) {
        const key = speedKey(release);
        if (state.speed[key] || !window.fetch) return;
        state.speed[key] = { pending: true, ms: {} };
        const probeFile = release.files[0];
        const candidates = [
            ...rankedMirrors(release).filter(healthy).filter((mirror) => mirror.near).slice(0, 3),
            ...rankedMirrors(release).filter(healthy).filter((mirror) => !mirror.near).slice(0, 1),
        ].map((mirror) => mirror.id);
        candidates.push('official');

        const time = async (id) => {
            const base = product.sources?.[id]?.[probeFile.tree] ?? product.sources?.official?.[probeFile.tree];
            if (!base) return Infinity;
            let best = Infinity;
            for (let attempt = 0; attempt < 2; attempt += 1) {
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), 3000);
                const started = performance.now();
                try {
                    await fetch(base, { method: 'HEAD', mode: 'no-cors', cache: 'no-store', signal: controller.signal });
                    best = Math.min(best, performance.now() - started);
                } catch {
                    /* timeout or blocked: leave as Infinity */
                } finally {
                    clearTimeout(timer);
                }
            }
            return best;
        };

        const results = await Promise.all(candidates.map(async (id) => [id, await time(id)]));
        const ms = Object.fromEntries(results.filter(([, value]) => Number.isFinite(value)).map(([id, value]) => [id, Math.round(value)]));
        const fastest = Object.entries(ms).sort((a, b) => a[1] - b[1])[0]?.[0] ?? null;
        state.speed[key] = { ms, fastest };
        if (state.product === product && state.version === release.id && state.mirror === 'auto') renderProduct();
    }

    function activeMirror(release) {
        if (state.mirror !== 'auto' && (state.mirror === 'official' || release.mirrors?.includes(state.mirror))) return state.mirror;
        return autoMirror(release);
    }

    function fileUrl(product, mirrorId, file) {
        const base = product.sources?.[mirrorId]?.[file.tree] ?? product.sources?.official?.[file.tree];
        return base ? `${base}${file.path}` : '#';
    }

    /* -------------------------------------------------------------- render */

    const markFor = (id, monogram) => window.isoLogoFor?.(id, 'iso-mark') || escapeHtml(monogram);
    /** Official logos sit on a neutral tile; products without one keep a monogram on their brand colour. */
    const tile = (id, color, monogram, extra = '') => {
        const mark = window.isoLogoFor?.(id, 'iso-mark');
        return mark
            ? `<span class="iso-logo has-logo${extra}" aria-hidden="true">${mark}</span>`
            : `<span class="iso-logo${extra}" style="background:${escapeHtml(color ?? '#607078')}" aria-hidden="true">${escapeHtml(monogram)}</span>`;
    };
    const logo = (product, extra = '') => tile(product.id, product.color, product.monogram ?? product.name[0], extra);

    const tagsFor = (product) =>
        (product.gated ? `<span class="tag tag-gated">${escapeHtml(tr('Sign-in'))}</span>` : '') +
        (product.tag === 'cn' ? `<span class="tag tag-cn">${escapeHtml(tr('China'))}</span>` : '');

    function renderOverview() {
        document.title = `${tr('ISO downloads')} — ${window.isoSite?.name ?? location.host}`;
        const products = state.data.products;
        const windowsFamilies = (state.windows?.families ?? []).map((family) => ({
            href: (() => {
                const product = state.windows.products.find((entry) => entry.family === family.id && entry.arch !== 'arm64');
                return product ? `windows.html#${encodeURIComponent(product.id)}` : `windows.html?family=${family.id}`;
            })(),
            name: family.label,
            version: state.windows.products.find((product) => product.family === family.id)?.version ?? '',
            color: '#0078d4',
            monogram: family.label.replace(/^Windows\s*/, '').slice(0, 2) || 'W',
            id: family.id,
        }));

        const card = ({ href, name, version, color, monogram, tags = '', id }) => `
            <a class="iso-card" href="${escapeHtml(href)}">
                ${tile(id, color, monogram)}
                <strong>${escapeHtml(name)}${tags}</strong>
                <span class="iso-card-ver" title="${escapeHtml(version)}">${escapeHtml(version)}</span>
            </a>`;

        const productCard = (product) =>
            card({
                href: `iso.html?id=${encodeURIComponent(product.id)}`,
                name: product.shortName ?? product.name,
                version: product.versions.map((version) => tr(version.label)).join(' · '),
                color: product.color,
                monogram: product.monogram,
                tags: tagsFor(product),
                id: product.id,
            });

        // One section per platform, split into the groups data/iso.config.json defines.
        const groupsOf = (platform) => state.data.platforms?.find((entry) => entry.id === platform)?.groups ?? [];
        const section = (id, groups) => `
            <section class="iso-platform" id="${id}" aria-labelledby="platform-${id}">
                <header><h2 id="platform-${id}">${escapeHtml(tr(PLATFORM_LABELS[id]))}</h2></header>
                <div class="iso-groups">${groups.filter((entry) => entry.cards.length).map((entry) => `
                    <div class="iso-group">
                        <h3 class="iso-group-title">${escapeHtml(tr(entry.label))}</h3>
                        <div class="iso-group-list">${entry.cards.join('')}</div>
                    </div>`).join('')}
                </div>
            </section>`;
        const platformGroups = (platform, extra = {}) => groupsOf(platform).map((entry) => ({
            label: entry.label,
            cards: [...(extra[entry.id] ?? []), ...products.filter((product) => product.platform === platform && product.group === entry.id).map(productCard)],
        }));

        const fileCount = products.reduce((count, product) => count + product.versions.reduce((sum, version) => sum + (version.files?.length ?? 0), 0), 0);
        const indexChecked = state.data.updated ? new Date(state.data.updated).toISOString().slice(0, 10) : '—';

        main.innerHTML = `
            <section class="iso-hero" aria-labelledby="iso-title">
                <div class="iso-hero-copy">
                    <h1 id="iso-title">Official images and installers, in one index.</h1>
                    <p>Windows, Linux, virtualisation, database and Java downloads with the latest three releases of each. Checksums are read from every vendor daily, and Linux images come from the mirror nearest you.</p>
                </div>
                <aside class="manifest iso-manifest" aria-label="${escapeHtml(tr('Index status'))}">
                    <div class="manifest-head"><span class="pulse" aria-hidden="true"></span><p class="manifest-title">${escapeHtml(tr('Index'))}</p></div>
                    <dl class="manifest-grid">
                        <div class="manifest-cell"><dt>${escapeHtml(tr('Products'))}</dt><dd>${products.length}</dd></div>
                        <div class="manifest-cell"><dt>${escapeHtml(tr('Platforms'))}</dt><dd>${(state.data.platforms ?? []).length}</dd></div>
                        <div class="manifest-cell"><dt>${escapeHtml(tr('Files'))}</dt><dd>${fileCount}</dd></div>
                        <div class="manifest-cell"><dt>${escapeHtml(tr('Updated'))}</dt><dd>${escapeHtml(indexChecked)}</dd></div>
                    </dl>
                    <p class="manifest-foot">${escapeHtml(tr('Checksums read daily from every vendor.'))}</p>
                </aside>
            </section>
            ${section('linux', platformGroups('linux'))}
            ${section('windows', (() => {
                const groups = platformGroups('windows', { windows: windowsFamilies.map(card) });
                groups.splice(1, 0, { label: 'Office & post-install', cards: [
                    card({ href: 'office.html', name: 'Office', version: 'LTSC 2024', color: '#d83b01', monogram: 'O', id: 'office' }),
                    card({ href: 'chocolatey.html', name: 'Chocolatey', version: 'post-install', color: '#80b5e3', monogram: 'C', id: 'chocolatey' }),
                    card({ href: 'activation.html', name: 'Activation', version: 'post-install', color: '#2b2b33', monogram: 'A', id: 'activation' }),
                ] });
                return groups;
            })())}
            ${section('database', platformGroups('database'))}
            ${section('virt', platformGroups('virt'))}
            ${section('router', platformGroups('router'))}
            ${section('tools', platformGroups('tools'))}
            <section class="iso-platform" id="support" aria-labelledby="platform-support">
                <header><h2 id="platform-support">${escapeHtml(tr('Support timeline'))}</h2></header>
                ${timeline(products.flatMap((product) => product.versions.map((version) => ({
                    name: `${product.shortName ?? product.name} ${version.label}`,
                    released: version.released,
                    eol: version.eol,
                }))).sort((a, b) => (a.eol ?? '').localeCompare(b.eol ?? '')), { caption: 'From release to end of support, per version (source: endoflife.date)' })}
            </section>
            <div style="height:80px"></div>`;

        // Old links used #vmware for what is now the Virtualisation section.
        const hash = window.location.hash.slice(1) === 'vmware' ? 'virt' : window.location.hash.slice(1);
        if (hash) document.getElementById(hash)?.scrollIntoView();
    }

    function versionNote(release, index) {
        if (release.supported === false) return 'EOL';
        if (release.lts) return 'LTS';
        if (index === 0) return 'latest';
        if (release.build) {
            const raw = String(release.build);
            // Windows-style builds are dates (20261102); VMware build numbers are not.
            const date = /^(\d{4})(\d{2})(\d{2})$/.exec(raw);
            if (date && Number(date[2]) >= 1 && Number(date[2]) <= 12 && Number(date[3]) >= 1 && Number(date[3]) <= 31) {
                return `${date[1]}-${date[2]}-${date[3]}`;
            }
            return raw;
        }
        return '';
    }

    function renderProduct() {
        const { product } = state;
        const release = product.versions.find((entry) => entry.id === state.version) ?? product.versions[0];
        state.version = release.id;
        document.title = `${tr(product.name)} ${tr((['playbook', 'tool', 'software', 'installer'].includes(product.kind)) ? 'download' : 'ISO download')} — ${window.isoSite?.name ?? location.host}`;

        const versions = product.versions
            .map((entry, index) => `
                <li><a href="?id=${encodeURIComponent(product.id)}&amp;v=${encodeURIComponent(entry.id)}" data-version="${escapeHtml(entry.id)}"${entry.id === release.id ? ' aria-current="true"' : ''}>
                    <span>${escapeHtml(entry.label)}</span>
                    <span class="iso-ver-note">${escapeHtml(tr(versionNote(entry, index)))}</span>
                </a></li>`)
            .join('');

        const source = product.gated
            ? `<span>${escapeHtml(tr('Distributed by'))}</span> <b>${escapeHtml(product.vendor)}</b>`
            : `<span>${escapeHtml(tr('Served from'))}</span> <b>${escapeHtml(hostOf(Object.values(product.sources?.official ?? {})[0] ?? product.homepage))}</b>`;
        const checked = state.data.updated ? new Date(state.data.updated).toISOString().slice(0, 16).replace('T', ' ') : '';

        main.innerHTML = `
            <nav class="iso-crumbs" aria-label="Breadcrumb">
                <a href="iso.html">${escapeHtml(tr(['software', 'installer'].includes(product.kind) ? 'Downloads' : 'ISO downloads'))}</a><span aria-hidden="true">/</span>
                <a href="iso.html#${product.platform}">${escapeHtml(PLATFORM_LABELS[product.platform])}</a><span aria-hidden="true">/</span>
                <span aria-current="page">${escapeHtml(product.shortName ?? product.name)}</span>
            </nav>
            <div class="iso-head">
                ${logo(product)}
                <div>
                    <h1>${escapeHtml(product.name)}</h1>
                    <p>${escapeHtml(tr(product.summary))}</p>
                </div>
                <p class="iso-source">${source}<br><span>${escapeHtml(tr('Checked'))}</span> <span class="mono">${escapeHtml(checked)} UTC</span></p>
            </div>
            <div class="iso-body">
                <aside class="iso-versions" aria-labelledby="versions-label">
                    <h2 class="iso-label" id="versions-label">${escapeHtml(tr('Releases'))}</h2>
                    <ul>${versions}</ul>
                    ${releaseFacts(product, release)}
                    ${relatedProducts(product)}
                </aside>
                <section class="iso-pane" aria-live="polite">${product.gated || !release.files?.length ? gatedPane(product, release) : filesPane(product, release)}
                    ${imagesPane(release)}
                    ${alternativesPane(product, release)}
                    ${timeline(product.versions.map((entry) => ({ name: entry.label, released: entry.released, eol: entry.eol })), { caption: 'Support timeline' })}
                </section>
            </div>`;
        if (!product.gated && release.files?.length) measureMirrors(product, release);
    }

    /** Facts about the selected release, shown under the release list. */
    function releaseFacts(product, release) {
        const archs = [...new Set((release.files ?? []).map((file) => file.arch))];
        const rows = [
            [tr('Vendor'), escapeHtml(product.vendor)],
            release.released && [tr('Released'), escapeHtml(release.released)],
            release.eol && [tr('Supported until'), `${escapeHtml(release.eol)}${release.supported === false ? ` <span class="tag tag-gated">EOL</span>` : ''}`],
            archs.length && [tr('Architectures'), escapeHtml(archs.join(', '))],
            release.files?.length && [tr('Files'), String(release.files.length)],
        ].filter(Boolean);
        return `
            <div class="iso-rail-block iso-facts">
                <h2 class="iso-label">${escapeHtml(tr('This release'))}</h2>
                <dl>${rows.map(([key, value]) => `<div><dt>${escapeHtml(key)}</dt><dd>${value}</dd></div>`).join('')}</dl>
                <a class="iso-rail-link" href="${escapeHtml(safeUrl(product.homepage))}" target="_blank" rel="noreferrer noopener">${escapeHtml(tr('Official page'))} ${ICON_EXTERNAL}</a>
            </div>`;
    }

    /** Other products from the same menu group, so a short page still leads somewhere. */
    function relatedProducts(product) {
        const group = state.data.platforms?.find((entry) => entry.id === product.platform)?.groups?.find((entry) => entry.id === product.group);
        const others = state.data.products.filter((entry) => entry.platform === product.platform && entry.group === product.group && entry.id !== product.id).slice(0, 6);
        if (!group || !others.length) return '';
        return `
            <div class="iso-rail-block iso-related">
                <h2 class="iso-label">${escapeHtml(tr('Also in {group}').replace('{group}', tr(group.label)))}</h2>
                <ul>${others.map((entry) => `
                    <li><a href="?id=${encodeURIComponent(entry.id)}">${tile(entry.id, entry.color, entry.monogram ?? entry.name[0], ' iso-logo-xs')}<span>${escapeHtml(entry.shortName ?? entry.name)}</span><span class="iso-ver-note">${escapeHtml(entry.versions[0]?.label ?? '')}</span></a></li>`).join('')}
                </ul>
            </div>`;
    }

    /** The checksum a vendor publishes next to a plain link (SHA-256 preferred, else MD5). */
    function hashLine(link) {
        const [kind, value] = link.sha256 ? ['SHA256', link.sha256] : link.md5 ? ['MD5', link.md5] : [];
        if (!value) return '';
        return `<span class="iso-hash">${kind} <span title="${escapeHtml(value)}">${escapeHtml(value.slice(0, 8))}…${escapeHtml(value.slice(-4))}</span> <button class="link-button" type="button" data-copy="${escapeHtml(value)}">${escapeHtml(tr('Copy'))}</button></span>`;
    }

    /**
     * For a product that needs an account (RHEL), the compatible rebuilds in this index
     * that download directly: same major version, DVD image for the chosen architecture.
     */
    function alternativesPane(product, release) {
        const alternatives = (product.alternatives ?? [])
            .map((id) => state.data.products.find((entry) => entry.id === id))
            .filter((entry) => entry?.versions?.length);
        if (!alternatives.length) return '';
        const major = String(release.id).split('.')[0];
        const wantArm = /aarch64|arm64/.test(state.arch ?? '');
        const cards = alternatives.map((alt) => {
            const version = alt.versions.find((entry) => String(entry.id).split('.')[0] === major || String(entry.label).split('.')[0] === major) ?? alt.versions[0];
            const files = version.files ?? [];
            const onArch = files.filter((file) => /aarch64|arm64/.test(file.arch) === wantArm);
            const file = onArch.find((entry) => /dvd/i.test(entry.edition)) ?? onArch[0] ?? files[0];
            const page = `iso.html?id=${encodeURIComponent(alt.id)}&v=${encodeURIComponent(version.id)}`;
            return `
                <div class="iso-alt">
                    <a class="iso-alt-head" href="${escapeHtml(page)}">${logo(alt)}<span><strong>${escapeHtml(alt.shortName ?? alt.name)} ${escapeHtml(version.label)}</strong><span>${escapeHtml(alt.vendor)}</span></span></a>
                    ${file ? `<span class="iso-gated-file"><a class="button" href="${escapeHtml(safeUrl(fileUrl(alt, 'official', file)))}" rel="noreferrer noopener">${ICON_DOWNLOAD} ${escapeHtml(file.name)}</a>${hashLine({ sha256: file.sha256 })}</span>` : ''}
                    <a class="iso-alt-more" href="${escapeHtml(page)}">${escapeHtml(tr('Nearest mirror and other images'))}</a>
                </div>`;
        }).join('');
        return `
            <section class="iso-alts" aria-labelledby="alts-title">
                <h2 class="iso-label" id="alts-title">${escapeHtml(tr('No account? These are built from the same source'))}</h2>
                <p class="iso-mirror-note">${escapeHtml(tr('Rocky Linux and AlmaLinux rebuild RHEL from Red Hat’s published source, so packages and behaviour match; CentOS Stream is where the next RHEL release is developed. All three download directly, no sign-in.'))}</p>
                <div class="iso-alt-grid">${cards}</div>
            </section>`;
    }

    function gatedPane(product, release) {
        const links = (release.links ?? [])
            .map((link, index) => link.direct
                ? `<span class="iso-gated-file"><a class="button" href="${escapeHtml(safeUrl(link.url))}" rel="noreferrer noopener">${ICON_DOWNLOAD} ${escapeHtml(tr(link.label))}</a>${hashLine(link)}</span>`
                : link.sha256
                    ? `<span class="iso-gated-file"><a class="button button-secondary" href="${escapeHtml(safeUrl(link.url))}" target="_blank" rel="noreferrer noopener">${escapeHtml(link.label)} ${ICON_EXTERNAL}</a>${hashLine(link)}</span>`
                    : `<a class="button${index ? ' button-secondary' : ''}" href="${escapeHtml(safeUrl(link.url))}" target="_blank" rel="noreferrer noopener">${escapeHtml(tr(link.label))} ${ICON_EXTERNAL}</a>`)
            .join('');
        const signInLinks = product.gated && (release.links ?? []).some((link) => link.direct);
        const intro = product.linkNote
            ? tr(product.linkNote)
            : signInLinks
            ? tr('Each button opens the vendor’s sign-in with your own {account}, then downloads that file.').replace('{account}', tr(product.gated))
            : product.gated
            ? tr('This vendor only hands out its downloads after you sign in with a {account}. Pick a release here, then download it from the vendor’s portal.').replace('{account}', tr(product.gated))
            : product.vendor === 'Microsoft'
                ? tr('Microsoft hands these installers out from its own pages. Pick a release here, then download it from Microsoft.')
                : (release.links ?? []).some((link) => link.direct)
                    ? tr('Direct downloads from {vendor}’s own servers.').replace('{vendor}', product.vendor)
                    : tr('{vendor} only serves this download from its own page. Pick a release here, then download it there.').replace('{vendor}', product.vendor);
        return `
            <div class="iso-gated">
                <h2 class="iso-label">${escapeHtml(product.name)} ${escapeHtml(release.label)}</h2>
                <p>${escapeHtml(intro)}</p>
                <div class="actions">${links}</div>
            </div>
            ${product.directLink === 'redhat-api' ? redHatTokenPane(release) : ''}
            <p class="iso-links"><a href="${escapeHtml(safeUrl(product.homepage))}" target="_blank" rel="noreferrer noopener">${escapeHtml(tr('Product page'))}</a></p>`;
    }

    /**
     * SQL Server's Chinese ISO editions, which Microsoft only publishes over
     * eD2k and BitTorrent. One row per link, so two links to the same ISO stay
     * two ways of getting one file.
     */
    function imagesPane(release) {
        const images = (release.images ?? []).flatMap((image) =>
            (image.links ?? []).map((link) => ({ ...image, kind: link.kind, url: link.url })),
        );
        if (images.length === 0) return '';

        return `
            <section class="iso-images" aria-labelledby="images-title">
                <h2 class="iso-label" id="images-title">${escapeHtml(tr('Chinese ISO images'))}</h2>
                <p class="iso-mirror-note">${escapeHtml(tr('Microsoft’s Simplified Chinese images, shared over eD2k and BitTorrent. The button hands the link to your download client; copy it if the client asks for one.'))}</p>
                <div class="iso-files" style="margin-top:14px">
                    ${images
                        .map(
                            (image) => `
                        <div class="iso-image">
                            <div>
                                <h3>${escapeHtml(tr(image.label))} <small class="iso-image-kind">${escapeHtml(image.kind === 'magnet' ? 'BitTorrent' : 'eD2k')}</small></h3>
                                <div class="iso-meta">
                                    ${image.file ? `<span class="name">${escapeHtml(image.file)}</span>` : ''}
                                    ${image.size ? `<span>${escapeHtml(formatSize(image.size))}</span>` : ''}
                                </div>
                            </div>
                            <a class="button" href="${escapeHtml(protocolUrl(image.url))}">${ICON_DOWNLOAD} ${escapeHtml(tr('Download'))}</a>
                            <button class="link-button" type="button" data-copy="${escapeHtml(image.url)}">${escapeHtml(tr('Copy link'))}</button>
                        </div>`,
                        )
                        .join('')}
                </div>
            </section>`;
    }

    /**
     * RHEL: with the visitor's own (free) Red Hat account, Red Hat's documented
     * Customer Portal API hands out a signed direct ISO link. The script runs on
     * the visitor's machine, so their token never reaches this site.
     */
    function redHatTokenPane(release) {
        const version = release.latest ?? `${release.id}.0`;
        const arch = state.arch === 'aarch64' ? 'aarch64' : 'x86_64';
        const script = [
            '# 1. Free account: https://developers.redhat.com/register',
            '# 2. Offline token: https://access.redhat.com/management/api  →  Generate token',
            "OFFLINE_TOKEN='paste-your-token-here'",
            'ACCESS=$(curl -s https://sso.redhat.com/auth/realms/redhat-external/protocol/openid-connect/token \\',
            '  -d grant_type=refresh_token -d client_id=rhsm-api -d refresh_token="$OFFLINE_TOKEN" | jq -r .access_token)',
            `HREF=$(curl -s -H "Authorization: Bearer $ACCESS" https://api.access.redhat.com/management/v1/images/rhel/${version}/${arch} \\`,
            "  | jq -r '[.body[] | select(.filename | test(\"dvd\\\\.iso$\"))][0].downloadHref')",
            '# Prints a signed direct download link (valid for a few hours):',
            `curl -s -o /dev/null -w '%{redirect_url}\\n' -H "Authorization: Bearer $ACCESS" "$HREF"`,
        ].join('\n');
        return `
            <section class="iso-guide" aria-labelledby="rh-title">
                <div class="iso-guide-head">
                    <h2 class="iso-label" id="rh-title">${escapeHtml(tr('Get a direct ISO link with your own Red Hat account'))}</h2>
                    <div class="seg" role="group" aria-label="${escapeHtml(tr('Architecture'))}">
                        ${['x86_64', 'aarch64'].map((entry) => `<button type="button" data-arch="${entry}" aria-pressed="${entry === arch}">${entry}</button>`).join('')}
                    </div>
                </div>
                <p class="iso-mirror-note">${escapeHtml(tr('Red Hat’s official API turns a free Developer account into a direct link for RHEL {version}. Run this on your own computer (needs curl and jq); your token never touches this site.').replace('{version}', version))}</p>
                <pre class="iso-cmd"><code>${escapeHtml(script)}</code><button class="link-button" type="button" data-copy="${escapeHtml(script)}">${escapeHtml(tr('Copy'))}</button></pre>
            </section>`;
    }

    function filesPane(product, release) {
        const archs = [...new Set(release.files.map((file) => file.arch))];
        if (!archs.includes(state.arch)) {
            const armHost = /arm|aarch64/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? '');
            state.arch = (armHost && archs.find((arch) => /arm64|aarch64/.test(arch))) || archs[0];
        }

        const mirrorId = activeMirror(release);
        const speed = state.speed[speedKey(release)] ?? {};
        const known = registry();
        const ranked = rankedMirrors(release);
        const auto = autoMirror(release);
        const autoLabel = (auto === 'official' ? tr('Official server') : tr(known.get(auto)?.label ?? auto)) + (speed.ms?.[auto] ? ` · ${speed.ms[auto]} ms` : speed.pending ? ` · ${tr('testing…')}` : '');
        const regions = ['cn', 'asia', 'oceania', 'europe', 'americas'];
        const REGION_LABELS = { cn: 'Mainland China', asia: 'Asia', oceania: 'Oceania', europe: 'Europe', americas: 'Americas' };
        const groups = regions
            .map((region) => {
                const entries = ranked.filter((mirror) => mirror.region === region).sort((a, b) => a.label.localeCompare(b.label));
                if (!entries.length) return '';
                return `<optgroup label="${escapeHtml(tr(REGION_LABELS[region]))}">${entries
                    .map((mirror) => `<option value="${escapeHtml(mirror.id)}"${state.mirror === mirror.id ? ' selected' : ''}${healthy(mirror) ? '' : ' disabled'}>${escapeHtml(tr(mirror.label))}${speed.ms?.[mirror.id] ? ` · ${speed.ms[mirror.id]} ms` : ''}${healthy(mirror) ? '' : ` · ${escapeHtml(tr('down'))}`}</option>`)
                    .join('')}</optgroup>`;
            })
            .join('');

        const where = state.location.country
            ? countryName(state.location.country)
            : state.location.region ? tr(REGION_LABELS[state.location.region]) : '';
        const note = !(release.mirrors ?? []).length
            ? tr('Downloads come straight from the vendor.')
            : state.mirror !== 'auto'
            ? tr('Chosen by you. Pick Automatic to follow your location again.')
            : !where
                ? tr('Location unknown, so the vendor’s own server is used.')
                : speed.fastest
                    ? tr('Fastest of {n} servers measured from your browser, starting with those near {where}.').replace('{n}', String(Object.keys(speed.ms).length)).replace('{where}', where)
                    : auto === 'official'
                        ? tr('No mirror near {where} carries this release, so the vendor’s own server is used.').replace('{where}', where)
                        : tr('Nearest mirror for visitors in {where}.').replace('{where}', where);

        const files = release.files
            .filter((file) => file.arch === state.arch)
            .map((file) => `
                <div class="iso-file">
                    <h3>${escapeHtml(tr(file.edition))} <small class="iso-edition-note">${escapeHtml(tr(EDITION_NOTES[file.edition] ?? ''))}</small></h3>
                    <div class="iso-meta">
                        <span class="name">${escapeHtml(file.name)}</span>
                        ${file.size ? `<span>${escapeHtml(formatSize(file.size))}</span>` : ''}
                        ${file.sha256 || file.sha512 || file.md5
                            ? `<span class="iso-hash">${file.sha256 ? 'SHA256' : file.sha512 ? 'SHA512' : 'MD5'} <span title="${escapeHtml(file.sha256 ?? file.sha512 ?? file.md5)}">${escapeHtml((file.sha256 ?? file.sha512 ?? file.md5).slice(0, 8))}…${escapeHtml((file.sha256 ?? file.sha512 ?? file.md5).slice(-4))}</span>
                            <button class="link-button" type="button" data-copy="${escapeHtml(file.sha256 ?? file.sha512 ?? file.md5)}">${escapeHtml(tr('Copy'))}</button></span>`
                            : `<span class="iso-hash">${escapeHtml(tr('No checksum published'))}</span>`}
                    </div>
                    <details class="iso-commands">
                        <summary>${escapeHtml(tr('Verify commands'))}</summary>
                        <div class="iso-cmds">
                            <button class="link-button" type="button" data-copy="${escapeHtml(commands(fileUrl(product, mirrorId, file), file).sh)}" title="curl + checksum (Linux, macOS)">curl</button>
                            <button class="link-button" type="button" data-copy="${escapeHtml(commands(fileUrl(product, mirrorId, file), file).ps)}" title="PowerShell (Windows)">PowerShell</button>
                        </div>
                    </details>
                    <a class="button button-quiet" href="${escapeHtml(safeUrl(fileUrl(product, mirrorId, file)))}" rel="noreferrer noopener">${ICON_DOWNLOAD} ${escapeHtml(tr(file.name.endsWith('.iso') ? 'Download ISO' : 'Download'))}</a>
                </div>`)
            .join('');

        return `
            <div class="iso-controls">
                ${archs.length > 1 ? `<div class="iso-field"><span id="arch-label">${escapeHtml(tr('Architecture'))}</span>
                    <div class="seg" role="group" aria-labelledby="arch-label">${archs
                        .map((arch) => `<button type="button" data-arch="${escapeHtml(arch)}" aria-pressed="${arch === state.arch}">${escapeHtml(arch)}</button>`)
                        .join('')}</div></div>` : ''}
                <label class="iso-field"><span>${escapeHtml(tr('Download from'))}</span>
                    <select class="iso-select" id="mirror-select">
                        <option value="auto"${state.mirror === 'auto' ? ' selected' : ''}>${escapeHtml(tr('Automatic'))} · ${escapeHtml(autoLabel)}</option>
                        <option value="official"${state.mirror === 'official' ? ' selected' : ''}>${escapeHtml(tr('Official server'))} · ${escapeHtml(hostOf(Object.values(product.sources.official)[0]))}</option>
                        ${groups}
                    </select>
                </label>
            </div>
            <p class="iso-mirror-note" id="mirror-note">${escapeHtml(note)}</p>
            <div class="iso-files" style="margin-top:14px">${files}</div>
            <p class="iso-links">
                <a href="${escapeHtml(safeUrl(product.homepage))}" target="_blank" rel="noreferrer noopener">${escapeHtml(tr('Vendor download page'))}</a>
            </p>
            ${product.kind === 'playbook'
                ? `<section class="iso-guide"><h2 class="iso-label">${escapeHtml(tr('How to apply it'))}</h2><ol>
                    <li>${escapeHtml(tr('Install a clean copy of Windows 11 or 10 first (see the Windows downloads).'))}</li>
                    <li>${escapeHtml(tr('Download both files above and check their SHA-256.'))}</li>
                    <li>${escapeHtml(tr('Run Atlas Manager, open the Atlas package, and follow the steps. Back up your data first.'))}</li>
                </ol></section>`
                : nextSteps(product, release)}`;
    }

    /**
     * The guides that follow a download (USB stick, virtual machine, install, signature),
     * as one tabbed panel instead of four stacked boxes.
     */
    function nextSteps(product, release) {
        const file = release.files.find((entry) => entry.arch === state.arch) ?? release.files[0];
        // A program (Rufus, Etcher…) is run, not written to a stick or booted in a VM.
        const bootable = /\.(iso|img)$/i.test(file?.name ?? '');
        const panes = [
            ['usb', 'USB stick', bootable ? guidePane(file) : ''],
            ['vm', 'Virtual machine', bootable ? vmPane(product, file) : ''],
            ['install', 'Install', installPane(product)],
            ['gpg', 'Verify signature', gpgPane(product, release)],
        ].filter(([, , html]) => html);
        if (!panes.length) return '';
        const active = panes.some(([id]) => id === state.next) ? state.next : panes[0][0];
        return `
            <section class="iso-next" aria-label="${escapeHtml(tr('After the download'))}">
                <div class="iso-tabs" role="tablist" aria-label="${escapeHtml(tr('After the download'))}">${panes.map(([id, label]) => `
                    <button type="button" role="tab" id="next-tab-${id}" aria-controls="next-panel-${id}" aria-selected="${id === active}" tabindex="${id === active ? 0 : -1}" data-next="${id}">${escapeHtml(tr(label))}</button>`).join('')}
                </div>
                ${panes.map(([id, , html]) => `<div class="iso-tabpanel" role="tabpanel" id="next-panel-${id}" aria-labelledby="next-tab-${id}"${id === active ? '' : ' hidden'}>${html}</div>`).join('')}
            </section>`;
    }

    /** Shell one-liners that download a file and verify its SHA-256. */
    function commands(url, file) {
        const hash = file.sha256 ?? file.sha512 ?? file.md5 ?? null;
        if (!hash) {
            return {
                sh: `curl -fLO '${url}'`,
                ps: `Invoke-WebRequest '${url}' -OutFile '${file.name}'`,
            };
        }
        const sha = file.sha256 ? { bits: 256, algo: 'SHA256' } : file.sha512 ? { bits: 512, algo: 'SHA512' } : { bits: 128, algo: 'MD5' };
        const sh = sha.bits === 128
            ? `curl -fLO '${url}' && md5sum '${file.name}'`
            : `curl -fLO '${url}' && echo '${hash}  ${file.name}' | (sha${sha.bits}sum -c 2>/dev/null || shasum -a ${sha.bits} -c)`;
        const ps = `Invoke-WebRequest '${url}' -OutFile '${file.name}'; if ((Get-FileHash -Algorithm ${sha.algo} '${file.name}').Hash -eq '${hash.toUpperCase()}') { 'OK: checksum matches' } else { 'MISMATCH: delete the file' }`;
        return { sh, ps };
    }

    const GUIDE = {
        windows: {
            label: 'Windows',
            steps: [
                'Download Rufus (rufus.ie) or Ventoy (ventoy.net). Ventoy lets one stick boot several ISOs.',
                'Plug in a USB stick of 8 GB or more. Everything on it will be erased.',
                'In Rufus: pick the stick, SELECT the ISO, leave the defaults, press START.',
            ],
            command: null,
        },
        macos: {
            label: 'macOS',
            steps: ['Find the stick (for example /dev/disk4) with the first command.', 'Write the image with the second; use the raw device (rdisk) for speed.'],
            command: (name) => `diskutil list external
diskutil unmountDisk /dev/diskN
sudo dd if='${name}' of=/dev/rdiskN bs=4m status=progress && diskutil eject /dev/diskN`,
        },
        linux: {
            label: 'Linux',
            steps: ['Find the stick (for example /dev/sdb) with lsblk. Writing to the wrong disk destroys it.', 'Write the image, then flush before unplugging.'],
            command: (name) => `lsblk -d -o NAME,SIZE,MODEL
sudo dd if='${name}' of=/dev/sdX bs=4M status=progress oflag=sync`,
        },
    };

    /* ---- virtual machine one-liners for the selected ISO ---- */
    const VM_TOOLS = {
        qemu: { label: 'QEMU (Win/macOS/Linux)', cmd: (name, vm, arm) => arm
            ? `qemu-img create -f qcow2 ${vm}.qcow2 40G\nqemu-system-aarch64 -M virt -accel hvf:kvm:tcg -cpu host -m 4096 -smp 4 \\\n  -bios QEMU_EFI.fd -drive file=${vm}.qcow2,if=virtio -cdrom '${name}' -device virtio-gpu-pci -display default`
            : `qemu-img create -f qcow2 ${vm}.qcow2 40G\nqemu-system-x86_64 -accel kvm:hvf:whpx:tcg -m 4096 -smp 4 \\\n  -drive file=${vm}.qcow2,if=virtio -cdrom '${name}' -boot d -nic user,model=virtio` },
        virt: { label: 'virt-install (Linux)', cmd: (name, vm) => `sudo virt-install --name ${vm} --memory 4096 --vcpus 4 \\\n  --disk size=40,format=qcow2 --cdrom "$PWD/${name}" \\\n  --os-variant detect=on,require=off --graphics spice --boot uefi` },
        hyperv: { label: 'Hyper-V (Windows)', cmd: (name, vm) => `New-VM -Name ${vm} -Generation 2 -MemoryStartupBytes 4GB -NewVHDPath "$PWD\\${vm}.vhdx" -NewVHDSizeBytes 40GB\nSet-VMProcessor ${vm} -Count 4\nAdd-VMDvdDrive -VMName ${vm} -Path "$PWD\\${name}"\nSet-VMFirmware ${vm} -FirstBootDevice (Get-VMDvdDrive -VMName ${vm}) -SecureBootTemplate MicrosoftUEFICertificateAuthority\nStart-VM ${vm}` },
        vbox: { label: 'VirtualBox (all)', cmd: (name, vm) => `VBoxManage createvm --name ${vm} --ostype Linux_64 --register\nVBoxManage modifyvm ${vm} --memory 4096 --cpus 4 --firmware efi --nic1 nat\nVBoxManage createmedium disk --filename ${vm}.vdi --size 40960\nVBoxManage storagectl ${vm} --name SATA --add sata --controller IntelAhci\nVBoxManage storageattach ${vm} --storagectl SATA --port 0 --type hdd --medium ${vm}.vdi\nVBoxManage storageattach ${vm} --storagectl SATA --port 1 --type dvddrive --medium '${name}'\nVBoxManage startvm ${vm}` },
    };

    function vmPane(product, file) {
        state.vm ??= 'qemu';
        const arm = /arm64|aarch64/.test(file.arch);
        const vm = product.id.replace(/[^a-z0-9]/g, '');
        const current = VM_TOOLS[state.vm];
        const command = current.cmd(file.name, vm, arm);
        return `
            <section class="iso-guide" aria-labelledby="vm-title">
                <div class="iso-guide-head">
                    <h2 class="iso-label" id="vm-title">${escapeHtml(tr('Try it in a virtual machine'))}</h2>
                    <div class="seg" role="group" aria-label="${escapeHtml(tr('Hypervisor'))}">${Object.entries(VM_TOOLS)
                        .map(([id, entry]) => `<button type="button" data-vm="${id}" aria-pressed="${id === state.vm}">${escapeHtml(entry.label)}</button>`).join('')}</div>
                </div>
                <p class="iso-mirror-note">${escapeHtml(tr('4 GB RAM, 4 vCPUs and a 40 GB disk; run it in the folder that holds the ISO.'))}${arm && state.vm === 'qemu' ? ` ${escapeHtml(tr('Arm64 guests need the QEMU_EFI.fd firmware (package qemu-efi-aarch64).'))}` : ''}</p>
                <pre class="iso-cmd"><code>${escapeHtml(command)}</code><button class="link-button" type="button" data-copy="${escapeHtml(command)}">${escapeHtml(tr('Copy'))}</button></pre>
            </section>`;
    }

    /* ---- install walkthrough: shared steps plus what differs per distribution ---- */
    const INSTALLERS = {
        ubuntu: ['Subiquity / Ubiquity', 'ext4', 'Secure Boot works as is.'],
        'centos-stream': ['Anaconda', 'XFS', 'Secure Boot works as is.'],
        rocky: ['Anaconda', 'XFS', 'Secure Boot works as is.'],
        deepin: ['deepin installer', 'ext4', 'Turn Secure Boot off if the stick does not boot.'],
        openeuler: ['Anaconda', 'XFS', 'Turn Secure Boot off if the stick does not boot.'],
        kali: ['Debian installer', 'ext4', 'Secure Boot works as is; pick “Graphical install”.'],
        almalinux: ['Anaconda', 'XFS', 'Secure Boot works as is.'],
        debian: ['Debian installer', 'ext4', 'Secure Boot works as is; netinst downloads the rest during setup.'],
        fedora: ['Anaconda (Live: “Install to hard drive”)', 'Btrfs', 'Secure Boot works as is.'],
        opensuse: ['Agama / YaST', 'Btrfs', 'Secure Boot works as is.'],
        arch: ['archinstall (type archinstall at the prompt)', 'ext4 or Btrfs', 'Turn Secure Boot off unless you will sign your own boot chain.'],
        proxmox: ['Proxmox installer', 'ZFS or ext4', 'Secure Boot is supported from Proxmox VE 8.1.'],
        truenas: ['TrueNAS installer', 'ZFS (boot pool)', 'Install to a small dedicated boot disk, not your data disks.'],
    };

    function installPane(product) {
        const info = INSTALLERS[product.id];
        if (!info) return '';
        const steps = [
            tr('Back up the target disk; installing can erase it.'),
            tr('Boot from the USB stick: open the boot menu (F12, F11, Esc or F8 at power-on; hold Option on a Mac) and pick the UEFI entry for the stick.'),
            tr(info[2]),
            tr('Start the installer ({installer}), choose language, keyboard and time zone.').replace('{installer}', info[0]),
            tr('Disk: “use entire disk” is fine for a dedicated machine. Manual layout: 1 GB EFI (FAT32) + root ({fs}) + optional swap.').replace('{fs}', info[1]),
            tr('Create your user, let it install, remove the stick and reboot.'),
            tr('Update right away (apt / dnf), then add your software from the Toolbox post-install builder.'),
        ];
        return `
            <section class="iso-guide" aria-labelledby="install-title">
                <h2 class="iso-label" id="install-title">${escapeHtml(tr('Install it'))}</h2>
                <ol>${steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>
                <p class="iso-links"><a href="tools.html#postinstall">${escapeHtml(tr('Post-install commands'))}</a></p>
            </section>`;
    }

    /* ---- GPG: verify the vendor-signed checksum file, then the ISO ---- */
    function gpgPane(product, release) {
        const file = release.files.find((entry) => entry.arch === state.arch) ?? release.files[0];
        const base = product.sources?.official?.[file.tree];
        if (!base) return '';
        const dir = `${base}${file.path.split('/').slice(0, -1).join('/')}/`;
        const recipes = {
            ubuntu: [
                `curl -fLO ${dir}SHA256SUMS -fLO ${dir}SHA256SUMS.gpg`,
                'gpg --keyserver hkps://keyserver.ubuntu.com --recv-keys 843938DF228D22F7B3742BC0D94AA3F0EFE21092',
                'gpg --verify SHA256SUMS.gpg SHA256SUMS',
                `sha256sum -c SHA256SUMS --ignore-missing   # ${file.name}: OK`,
            ],
            kali: [
                `curl -fLO ${dir}SHA256SUMS -fLO ${dir}SHA256SUMS.gpg`,
                'curl -fsSL https://archive.kali.org/archive-key.asc | gpg --import',
                'gpg --verify SHA256SUMS.gpg SHA256SUMS',
                `sha256sum -c SHA256SUMS --ignore-missing   # ${file.name}: OK`,
            ],
            debian: [
                `curl -fLO ${dir}SHA256SUMS -fLO ${dir}SHA256SUMS.sign`,
                'gpg --keyserver keyring.debian.org --recv-keys DF9B9C49EAA9298432589D76DA87E80D6294BE9B',
                'gpg --verify SHA256SUMS.sign SHA256SUMS',
                `sha256sum -c SHA256SUMS --ignore-missing   # ${file.name}: OK`,
            ],
            fedora: [
                `curl -fsSL ${dir} | grep -o 'Fedora-[A-Za-z0-9._-]*-CHECKSUM' | head -1 | xargs -I{} curl -fL -o CHECKSUM ${dir}{}`,
                'curl -fsSLO https://fedoraproject.org/fedora.gpg',
                'gpgv --keyring ./fedora.gpg CHECKSUM',
                `sha256sum -c CHECKSUM --ignore-missing   # ${file.name}: OK`,
            ],
            almalinux: [
                `curl -fLO ${dir}CHECKSUM`,
                `curl -fsSL https://repo.almalinux.org/almalinux/RPM-GPG-KEY-AlmaLinux-${release.id} | gpg --import`,
                'gpg --verify CHECKSUM',
                `sha256sum -c CHECKSUM --ignore-missing   # ${file.name}: OK`,
            ],
            arch: [
                `curl -fLO ${dir}${file.name}.sig`,
                'gpg --auto-key-locate clear,wkd --locate-external-key pierre@archlinux.org',
                `gpg --verify ${file.name}.sig ${file.name}`,
            ],
            rocky: [
                `curl -fLO ${dir}CHECKSUM -fLO ${dir}CHECKSUM.asc`,
                `curl -fsSL https://dl.rockylinux.org/pub/rocky/RPM-GPG-KEY-Rocky-${release.id} | gpg --import`,
                'gpg --verify CHECKSUM.asc CHECKSUM',
                `sha256sum -c CHECKSUM --ignore-missing   # ${file.name}: OK`,
            ],
        };
        const steps = recipes[product.id];
        if (!steps) return '';
        const script = steps.join('\n');
        return `
            <section class="iso-guide" aria-labelledby="gpg-title">
                <h2 class="iso-label" id="gpg-title">${escapeHtml(tr('Verify the signature (GPG)'))}</h2>
                <p class="iso-mirror-note">${escapeHtml(tr('The checksum proves the download is intact; the vendor’s signature on the checksum file proves it is genuine. “Good signature” plus “OK” means both.'))}</p>
                <pre class="iso-cmd"><code>${escapeHtml(script)}</code><button class="link-button" type="button" data-copy="${escapeHtml(script)}">${escapeHtml(tr('Copy'))}</button></pre>
            </section>`;
    }

    function guidePane(file) {
        const current = GUIDE[state.os] ?? GUIDE.linux;
        const tabs = Object.entries(GUIDE)
            .map(([id, entry]) => `<button type="button" data-os="${id}" aria-pressed="${id === state.os}">${escapeHtml(entry.label)}</button>`)
            .join('');
        return `
            <section class="iso-guide" aria-labelledby="guide-title">
                <div class="iso-guide-head">
                    <h2 class="iso-label" id="guide-title">${escapeHtml(tr('Make a bootable USB stick'))}</h2>
                    <div class="seg" role="group" aria-label="${escapeHtml(tr('Your computer'))}">${tabs}</div>
                </div>
                <ol>${current.steps.map((step) => `<li>${escapeHtml(tr(step))}</li>`).join('')}</ol>
                ${current.command ? `<pre class="iso-cmd"><code>${escapeHtml(current.command(file.name))}</code><button class="link-button" type="button" data-copy="${escapeHtml(current.command(file.name))}">${escapeHtml(tr('Copy'))}</button></pre>` : ''}
            </section>`;
    }

    const monthLabel = (date) => date.slice(0, 7);

    /** Horizontal support bars: release → end of support, with a "today" marker. */
    function timeline(rows, { caption }) {
        const dated = rows.filter((row) => row.released && row.eol);
        if (!dated.length) return '';
        const today = new Date().toISOString().slice(0, 10);
        const start = dated.reduce((min, row) => (row.released < min ? row.released : min), today);
        const end = dated.reduce((max, row) => (row.eol > max ? row.eol : max), today);
        const span = new Date(end) - new Date(start) || 1;
        const pct = (date) => ((new Date(date) - new Date(start)) / span) * 100;
        const years = [];
        for (let year = Number(start.slice(0, 4)) + 1; year <= Number(end.slice(0, 4)); year += 1) years.push(year);
        return `
            <figure class="tl">
                <figcaption class="iso-label">${escapeHtml(tr(caption))}</figcaption>
                <div class="tl-grid">
                    <div class="tl-overlay" aria-hidden="true">
                        ${years.filter((year) => pct(`${year}-01-01`) < 93).map((year, index) => `<span class="tl-year${index % 2 ? ' minor' : ''}" style="left:${pct(`${year}-01-01`).toFixed(2)}%">${year}</span>`).join('')}
                        <i class="tl-today" style="left:${pct(today).toFixed(2)}%">${escapeHtml(tr('today'))}</i>
                    </div>
                    ${dated.map((row) => `
                        <div class="tl-row${row.eol < today ? ' is-ended' : ''}">
                            <span class="tl-name">${escapeHtml(row.name)}</span>
                            <span class="tl-track">
                                <span class="tl-bar" style="left:${pct(row.released).toFixed(2)}%;width:${(pct(row.eol) - pct(row.released)).toFixed(2)}%" title="${escapeHtml(row.released)} → ${escapeHtml(row.eol)}"></span>
                            </span>
                            <span class="tl-dates">${escapeHtml(monthLabel(row.released))} → ${escapeHtml(monthLabel(row.eol))}${row.eol < today ? ` <b>${escapeHtml(tr('ended'))}</b>` : ''}</span>
                        </div>`).join('')}
                </div>
            </figure>`;
    }

    function renderNotFound(id) {
        document.title = `${tr('Not in the index')} — ${window.isoSite?.name ?? location.host}`;
        main.innerHTML = `
            <section class="iso-hero">
                <h1>${escapeHtml(tr('That product is not in the index.'))}</h1>
                <p>${escapeHtml(id)} — <a href="iso.html">${escapeHtml(tr('See every ISO'))}</a></p>
            </section>`;
    }

    function render() {
        const params = new URLSearchParams(window.location.search);
        const id = params.get('id');
        if (!id) {
            state.product = null;
            renderOverview();
            return;
        }
        const product = state.data.products.find((entry) => entry.id === id);
        if (!product) {
            renderNotFound(id);
            return;
        }
        if (state.product !== product) {
            state.product = product;
            state.version = params.get('v');
            state.arch = params.get('arch');
        }
        renderProduct();
    }

    function syncUrl() {
        if (!state.product) return;
        const params = new URLSearchParams({ id: state.product.id });
        if (state.version && state.version !== state.product.versions[0].id) params.set('v', state.version);
        if (state.arch && !state.product.gated) params.set('arch', state.arch);
        history.replaceState(null, '', `?${params}`);
    }

    /* -------------------------------------------------------------- events */

    // Tabs: left and right arrows move between them, as in a native tab list.
    main.addEventListener('keydown', (event) => {
        const tab = event.target.closest('[data-next]');
        if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        const tabs = [...main.querySelectorAll('[data-next]')];
        const index = tabs.indexOf(tab);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        event.preventDefault();
        tabs[next].focus();
        tabs[next].click();
    });

    main.addEventListener('click', async (event) => {
        const version = event.target.closest('[data-version]');
        if (version) {
            event.preventDefault();
            state.version = version.dataset.version;
            syncUrl();
            renderProduct();
            return;
        }
        const nextTab = event.target.closest('[data-next]');
        if (nextTab) {
            state.next = nextTab.dataset.next;
            main.querySelectorAll('[data-next]').forEach((tab) => {
                const on = tab === nextTab;
                tab.setAttribute('aria-selected', String(on));
                tab.tabIndex = on ? 0 : -1;
                document.getElementById(tab.getAttribute('aria-controls')).hidden = !on;
            });
            return;
        }
        const vmButton = event.target.closest('[data-vm]');
        if (vmButton) {
            state.vm = vmButton.dataset.vm;
            renderProduct();
            return;
        }
        const os = event.target.closest('[data-os]');
        if (os) {
            state.os = os.dataset.os;
            renderProduct();
            return;
        }
        const arch = event.target.closest('[data-arch]');
        if (arch) {
            state.arch = arch.dataset.arch;
            syncUrl();
            renderProduct();
            return;
        }
        const copy = event.target.closest('[data-copy]');
        if (copy) {
            const label = copy.dataset.label ?? copy.textContent;
            copy.dataset.label = label;
            try {
                await navigator.clipboard.writeText(copy.dataset.copy);
                copy.textContent = tr('Copied');
            } catch {
                copy.textContent = tr('Copy failed');
            }
            setTimeout(() => { copy.textContent = label; }, 1600);
        }
    });

    main.addEventListener('change', (event) => {
        if (event.target.id !== 'mirror-select') return;
        state.mirror = event.target.value;
        try {
            if (state.mirror === 'auto') localStorage.removeItem(MIRROR_KEY);
            else localStorage.setItem(MIRROR_KEY, state.mirror);
        } catch {
            /* storage blocked */
        }
        renderProduct();
        document.getElementById('mirror-select')?.focus();
    });

    document.addEventListener('msdl:lang', () => {
        if (state.data) render();
    });

    /* ---------------------------------------------------------------- boot */

    async function init() {
        try {
            const [isoResponse, windowsResponse, location] = await Promise.all([
                fetch('data/iso.json', { cache: 'no-cache' }),
                fetch('data/products.json', { cache: 'no-cache' }).catch(() => null),
                detectLocation(),
            ]);
            if (!isoResponse.ok) throw new Error(`HTTP ${isoResponse.status}`);
            state.data = await isoResponse.json();
            state.windows = windowsResponse?.ok ? await windowsResponse.json() : null;
            state.location = location;
            state.mirror = storedMirror;
            main.removeAttribute('aria-busy');
            const stamp = document.getElementById('footer-stamp');
            if (stamp && state.data.updated) stamp.textContent = `data/iso.json · ${new Date(state.data.updated).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
            render();
        } catch (error) {
            main.removeAttribute('aria-busy');
            main.innerHTML = `<section class="iso-hero"><h1>${escapeHtml(tr('The image list could not be loaded.'))}</h1><p>${escapeHtml(error.message)}</p></section>`;
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
})();
