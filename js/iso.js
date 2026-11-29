/* ==========================================================================
   iso.404x.io — Linux, VMware and SQL Server images (iso.html)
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
    };

    const PLATFORM_LABELS = { windows: 'Windows', linux: 'Linux', vmware: 'VMware' };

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
    };

    let storedMirror = 'auto';
    try {
        storedMirror = localStorage.getItem(MIRROR_KEY) ?? 'auto';
    } catch {
        /* storage blocked */
    }

    const registry = () => new Map((state.data?.mirrors ?? []).map((mirror) => [mirror.id, mirror]));

    /** Mirrors serving this release, nearest first: same country, then same region. */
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

    /** The mirror auto mode picks: the nearest one, or the vendor's own server when none is near. */
    function autoMirror(release) {
        const best = rankedMirrors(release)[0];
        return best?.near ? best.id : 'official';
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

    const logo = (product, extra = '') =>
        `<span class="iso-logo${extra}" style="background:${escapeHtml(product.color ?? '#607078')}" aria-hidden="true">${escapeHtml(product.monogram ?? product.name[0])}</span>`;

    const tagsFor = (product) =>
        (product.gated ? `<span class="tag tag-gated">${escapeHtml(tr('Sign-in'))}</span>` : '') +
        (product.tag === 'cn' ? `<span class="tag tag-cn">${escapeHtml(tr('China'))}</span>` : '');

    function renderOverview() {
        document.title = 'ISO downloads — iso.404x.io';
        const products = state.data.products;
        const windowsFamilies = (state.windows?.families ?? []).map((family) => ({
            href: `index.html?family=${family.id}`,
            name: family.label,
            version: state.windows.products.find((product) => product.family === family.id)?.version ?? '',
            color: '#0078d4',
            monogram: family.label.replace(/^Windows\s*/, '').slice(0, 2) || 'W',
        }));

        const card = ({ href, name, version, color, monogram, tags = '' }) => `
            <a class="iso-card" href="${escapeHtml(href)}">
                <span class="iso-logo" style="background:${escapeHtml(color)}" aria-hidden="true">${escapeHtml(monogram)}</span>
                <strong>${escapeHtml(name)}${tags}</strong>
                <span>${escapeHtml(version)}</span>
            </a>`;

        const productCard = (product) =>
            card({
                href: `iso.html?id=${encodeURIComponent(product.id)}`,
                name: product.shortName ?? product.name,
                version: product.versions.map((version) => version.label).join(' · '),
                color: product.color,
                monogram: product.monogram,
                tags: tagsFor(product),
            });

        const section = (id, cards) => `
            <section class="iso-platform" id="${id}" aria-labelledby="platform-${id}">
                <header><h2 id="platform-${id}">${escapeHtml(PLATFORM_LABELS[id])}</h2></header>
                <div class="iso-grid">${cards.join('')}</div>
            </section>`;

        main.innerHTML = `
            <section class="iso-hero" aria-labelledby="iso-title">
                <h1 id="iso-title">Official OS images, in one index.</h1>
                <p>Windows, Linux and VMware installers with the latest three releases of each. Checksums are read from every vendor daily, and downloads come from the mirror nearest you.</p>
            </section>
            ${section('windows', [
                ...windowsFamilies.map(card),
                card({ href: 'office.html', name: 'Office', version: 'LTSC 2024', color: '#d83b01', monogram: 'O' }),
                ...products.filter((product) => product.platform === 'windows').map(productCard),
            ])}
            ${section('linux', products.filter((product) => product.platform === 'linux').map(productCard))}
            ${section('vmware', products.filter((product) => product.platform === 'vmware').map(productCard))}
            <div style="height:80px"></div>`;

        if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    }

    function versionNote(release, index) {
        if (release.lts) return 'LTS';
        if (index === 0) return 'latest';
        if (release.build) return release.build.replace(/^(\d{4})(\d{2})(\d{2}).*/, '$1-$2-$3');
        return '';
    }

    function renderProduct() {
        const { product } = state;
        const release = product.versions.find((entry) => entry.id === state.version) ?? product.versions[0];
        state.version = release.id;
        document.title = `${product.name} ISO download — iso.404x.io`;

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
                <a href="iso.html">${escapeHtml(tr('ISO downloads'))}</a><span aria-hidden="true">/</span>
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
                </aside>
                <section class="iso-pane" aria-live="polite">${product.gated ? gatedPane(product, release) : filesPane(product, release)}</section>
            </div>`;
    }

    function gatedPane(product, release) {
        const links = (release.links ?? [])
            .map((link, index) => `<a class="button${index ? ' button-secondary' : ''}" href="${escapeHtml(safeUrl(link.url))}" target="_blank" rel="noreferrer noopener">${escapeHtml(tr(link.label))} ${ICON_EXTERNAL}</a>`)
            .join('');
        const intro = product.platform === 'windows'
            ? tr('Microsoft hands these installers out from its own pages. Pick a release here, then download it from Microsoft.')
            : tr('This vendor only hands out its images after you sign in with a {account}. Pick a release here, then download it from the vendor’s portal.').replace('{account}', tr(product.gated));
        return `
            <div class="iso-gated">
                <h2 class="iso-label">${escapeHtml(product.name)} ${escapeHtml(release.label)}</h2>
                <p>${escapeHtml(intro)}</p>
                <div class="actions">${links}</div>
            </div>
            <p class="iso-links"><a href="${escapeHtml(safeUrl(product.homepage))}" target="_blank" rel="noreferrer noopener">${escapeHtml(tr('Product page'))}</a></p>`;
    }

    function filesPane(product, release) {
        const archs = [...new Set(release.files.map((file) => file.arch))];
        if (!archs.includes(state.arch)) {
            const armHost = /arm|aarch64/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? '');
            state.arch = (armHost && archs.find((arch) => /arm64|aarch64/.test(arch))) || archs[0];
        }

        const mirrorId = activeMirror(release);
        const known = registry();
        const ranked = rankedMirrors(release);
        const auto = autoMirror(release);
        const autoLabel = auto === 'official' ? tr('Official server') : known.get(auto)?.label ?? auto;
        const regions = ['cn', 'asia', 'oceania', 'europe', 'americas'];
        const REGION_LABELS = { cn: 'Mainland China', asia: 'Asia', oceania: 'Oceania', europe: 'Europe', americas: 'Americas' };
        const groups = regions
            .map((region) => {
                const entries = ranked.filter((mirror) => mirror.region === region).sort((a, b) => a.label.localeCompare(b.label));
                if (!entries.length) return '';
                return `<optgroup label="${escapeHtml(tr(REGION_LABELS[region]))}">${entries
                    .map((mirror) => `<option value="${escapeHtml(mirror.id)}"${state.mirror === mirror.id ? ' selected' : ''}>${escapeHtml(mirror.label)}</option>`)
                    .join('')}</optgroup>`;
            })
            .join('');

        const where = state.location.country
            ? countryName(state.location.country)
            : state.location.region ? tr(REGION_LABELS[state.location.region]) : '';
        const note = state.mirror !== 'auto'
            ? tr('Chosen by you. Pick Automatic to follow your location again.')
            : !where
                ? tr('Location unknown, so the vendor’s own server is used.')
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
                        <span class="iso-hash">SHA256 <span title="${escapeHtml(file.sha256)}">${escapeHtml(file.sha256.slice(0, 8))}…${escapeHtml(file.sha256.slice(-4))}</span>
                            <button class="link-button" type="button" data-copy="${escapeHtml(file.sha256)}">${escapeHtml(tr('Copy'))}</button></span>
                    </div>
                    <a class="button" href="${escapeHtml(safeUrl(fileUrl(product, mirrorId, file)))}" rel="noreferrer noopener">${ICON_DOWNLOAD} ${escapeHtml(tr('Download ISO'))}</a>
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
            </p>`;
    }

    function renderNotFound(id) {
        document.title = 'Not in the index — iso.404x.io';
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

    main.addEventListener('click', async (event) => {
        const version = event.target.closest('[data-version]');
        if (version) {
            event.preventDefault();
            state.version = version.dataset.version;
            syncUrl();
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
            try {
                await navigator.clipboard.writeText(copy.dataset.copy);
                copy.textContent = tr('Copied');
            } catch {
                copy.textContent = tr('Copy failed');
            }
            setTimeout(() => { copy.textContent = tr('Copy'); }, 1600);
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
