/* ==========================================================================
   Home hub (index.html)
   Image finder, catalogue, release list and the web terminal, all fed from
   data/iso.json and data/products.json. Accent, telemetry and the status bar
   live in ui.js; location lookup is shared through window.isoUi.
   ========================================================================== */

(() => {
    'use strict';

    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
    const esc = (value) =>
        String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const tr = (text) => window.msdlI18n?.translate(text) ?? text;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const REGION_LABEL = { cn: 'CN_MAINLAND', asia: 'ASIA', oceania: 'OCEANIA', europe: 'EUROPE', americas: 'AMERICAS' };
    const REGIONS = ['cn', 'asia', 'oceania', 'europe', 'americas'];

    const SITE_NAME = window.isoSite?.name ?? location.host;
    let data = null;
    let raw = null; // data/iso.json as published, for the download command
    let where = { country: null, region: null, tz: '' };

    /* ------------------------------------------------------------------ data */

    function shape(iso, win) {
        const versions = {};
        (win?.products ?? []).forEach((product) => {
            versions[product.family] ??= [];
            if (!versions[product.family].includes(product.version)) versions[product.family].push(product.version);
        });
        return {
            updated: iso.updated,
            windows: (win?.families ?? []).map((family) => ({
                id: family.id,
                name: family.label,
                versions: (versions[family.id] ?? []).slice(0, 3),
                href: (() => {
                    const product = (win?.products ?? []).find((entry) => entry.family === family.id && entry.arch !== 'arm64');
                    return product ? `windows.html#${encodeURIComponent(product.id)}` : `windows.html?family=${family.id}`;
                })(),
            })),
            products: iso.products.map((product) => ({
                id: product.id,
                platform: product.platform,
                group: product.group,
                name: product.shortName ?? product.name,
                vendor: product.vendor,
                gated: Boolean(product.gated),
                cn: product.tag === 'cn',
                versions: product.versions.map((version) => version.label + (version.lts ? ' LTS' : '')),
                files: product.versions.reduce((count, version) => count + (version.files ?? []).length, 0),
                mirrored: (product.versions[0].mirrors ?? []).length,
            })),
            mirrors: iso.mirrors ?? [],
            platforms: iso.platforms ?? [],
        };
    }

    const productHref = (id) => `iso.html?id=${encodeURIComponent(id)}`;
    const nearestMirror = () =>
        data.mirrors.find((mirror) => where.country && mirror.country === where.country) ??
        data.mirrors.find((mirror) => mirror.region === where.region) ??
        null;

    /* --------------------------------------------------------------- render */

    const PLATFORM_NAME = { linux: 'Linux', windows: 'Microsoft', database: 'Database', virt: 'Virtualisation', tools: 'Tools' };
    const PAGES = [
        { id: 'office', name: 'Office', version: 'LTSC 2024', href: 'office.html', platform: 'windows', keys: 'office word excel' },
        { id: 'chocolatey', name: 'Chocolatey', version: 'choco', href: 'chocolatey.html', platform: 'windows', keys: 'chocolatey choco packages' },
        { id: 'activation', name: 'Activation', version: 'guide', href: 'activation.html', platform: 'windows', keys: 'activation activate' },
        { id: 'uup', name: 'UUP dump', version: 'build an ISO', href: 'uup.html', platform: 'windows', keys: 'uup dump build iso' },
    ];
    const POPULAR = ['windows-11', 'ubuntu', 'debian', 'fedora', 'rocky', 'linuxmint', 'proxmox', 'ventoy'];
    const mark = (id) => window.isoLogoFor?.(id, 'mega-logo') || '<span class="mega-logo mega-logo-empty" aria-hidden="true"></span>';
    const gatedTag = (entry) => (entry.gated ? `<span class="tag tag-gated">Sign-in</span>` : '');

    /** One searchable list: Windows families, every catalogue product and the Windows helper pages. */
    let entries = [];
    function buildEntries() {
        entries = [
            ...data.windows.map((entry) => ({ id: entry.id, name: entry.name, version: entry.versions[0] ?? '', href: entry.href, platform: 'windows', keys: `${entry.id} windows microsoft` })),
            ...data.products.map((product) => ({ id: product.id, name: product.name, version: product.versions[0] ?? '', href: productHref(product.id), platform: product.platform, gated: product.gated, keys: `${product.id} ${product.vendor}` })),
            ...PAGES,
        ];
    }

    const listItem = (entry, extra = '') => `
        <li><a class="home-row" href="${esc(entry.href)}">
            <span class="home-row-name">${mark(entry.id)}<span>${esc(entry.name)}</span>${gatedTag(entry)}</span>
            ${extra}<span class="home-row-ver">${esc(window.msdlI18n?.translate(entry.version) ?? entry.version)}</span>
        </a></li>`;

    function renderFinder(query = '') {
        const q = query.trim().toLowerCase();
        const words = q.split(/\s+/).filter(Boolean);
        const found = q
            ? entries.filter((entry) => words.every((word) => `${entry.name} ${entry.keys}`.toLowerCase().includes(word)))
            : POPULAR.map((id) => entries.find((entry) => entry.id === id)).filter(Boolean);
        $('#finder-list').innerHTML = found.length
            ? found.slice(0, 8).map((entry) => listItem(entry, `<span class="home-row-plat">${esc(PLATFORM_NAME[entry.platform] ?? '')}</span>`)).join('')
            : `<li class="finder-empty">Nothing matches “${esc(query.trim())}”. Try a vendor name, or <a href="iso.html">browse every image</a>.</li>`;
    }

    const catalogState = { platform: 'all', sort: 'default', dir: 1, query: '' };
    const PLATFORM_IDS = ['linux', 'windows', 'database', 'virt', 'tools'];
    const SORT_KEYS = ['name', 'vendor', 'release', 'kind'];

    const groupsOf = (platform) => data.platforms.find((entry) => entry.id === platform)?.groups ?? [];
    const byId = (id) => entries.find((entry) => entry.id === id);
    const productsOf = (platform) => {
        const order = groupsOf(platform).map((group) => group.id);
        return data.products
            .filter((product) => product.platform === platform)
            .sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))
            .map((product) => byId(product.id))
            .filter(Boolean);
    };
    const typeOf = (entry) => {
        const product = data.products.find((item) => item.id === entry.id);
        if (entry.gated) return 'Sign-in';
        if (data.windows.some((family) => family.id === entry.id)) return 'Windows';
        if (!product) return 'Page';
        if (product.kind === 'software') return 'Installer';
        return product.files > 0 ? 'ISO' : 'Download';
    };
    const PAGE_VENDORS = { office: 'Microsoft', chocolatey: 'Chocolatey', activation: '—', uup: 'Microsoft' };
    const vendorOf = (entry) => {
        const product = data.products.find((item) => item.id === entry.id);
        if (product?.vendor) return product.vendor;
        if (data.windows.some((family) => family.id === entry.id)) return 'Microsoft';
        return PAGE_VENDORS[entry.id] ?? '—';
    };

    const catalogSections = () => [
        ['linux', productsOf('linux'), 'iso.html#linux'],
        ['windows', [
            ...data.windows.map((family) => byId(family.id)).filter(Boolean),
            ...productsOf('windows'),
            ...PAGES.map((page) => byId(page.id)).filter(Boolean),
        ], 'windows.html'],
        ['database', productsOf('database'), 'iso.html#database'],
        ['virt', productsOf('virt'), 'iso.html#virt'],
        ['tools', productsOf('tools'), 'iso.html#tools'],
    ];

    const matchesQuery = (entry) => {
        const query = catalogState.query.trim().toLowerCase();
        if (!query) return true;
        return `${entry.name} ${entry.version ?? ''} ${vendorOf(entry)} ${typeOf(entry)}`.toLowerCase().includes(query);
    };

    const visibleSections = () => catalogSections()
        .filter(([platform]) => catalogState.platform === 'all' || platform === catalogState.platform)
        .map(([platform, items, href]) => [platform, items.filter(matchesQuery), href])
        .filter(([, items]) => items.length);

    const sortValue = (entry) => {
        switch (catalogState.sort) {
            case 'name': return entry.name;
            case 'vendor': return vendorOf(entry);
            case 'release': return entry.version ?? '';
            case 'kind': return typeOf(entry);
            default: return '';
        }
    };
    const sortRows = (items) => catalogState.sort === 'default'
        ? items
        : [...items].sort((a, b) => catalogState.dir * String(sortValue(a)).localeCompare(String(sortValue(b)), undefined, { numeric: true, sensitivity: 'base' }));

    const catalogRow = (entry) => `
        <tr>
            <td class="catalog-product">
                <a href="${esc(entry.href)}">${mark(entry.id)}<span class="catalog-name">${esc(entry.name)}</span>${gatedTag(entry)}</a>
            </td>
            <td class="catalog-vendor">${esc(vendorOf(entry))}</td>
            <td class="catalog-release">${esc((window.msdlI18n?.translate(entry.version) ?? entry.version) || '—')}</td>
            <td class="catalog-type">${esc(typeOf(entry))}</td>
        </tr>`;

    function syncCatalogUrl() {
        const params = new URLSearchParams(location.search);
        const put = (key, value, fallback) => {
            if (value === fallback) params.delete(key);
            else params.set(key, value);
        };
        put('platform', catalogState.platform, 'all');
        put('sort', catalogState.sort, 'default');
        put('dir', catalogState.dir < 0 ? 'desc' : 'asc', 'asc');
        put('q', catalogState.query.trim(), '');
        const search = params.toString();
        window.history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`);
    }

    function readCatalogUrl() {
        const params = new URLSearchParams(location.search);
        const platform = params.get('platform');
        if (platform && PLATFORM_IDS.includes(platform)) catalogState.platform = platform;
        const sort = params.get('sort');
        if (sort && SORT_KEYS.includes(sort)) catalogState.sort = sort;
        if (params.get('dir') === 'desc') catalogState.dir = -1;
        catalogState.query = (params.get('q') ?? '').slice(0, 80);
    }

    function renderRows() {
        const table = $('#home-catalog .catalog-table');
        if (!table) return;
        const sections = visibleSections();
        table.tBodies[0].innerHTML = sections.length
            ? sections.map(([platform, items, href]) => `
                <tr class="catalog-group">
                    <th colspan="4"><a href="${esc(href)}">${esc(PLATFORM_NAME[platform])}</a><span>${items.length}</span></th>
                </tr>
                ${sortRows(items).map(catalogRow).join('')}`).join('')
            : `<tr><td class="catalog-empty" colspan="4">${esc(tr('No products match'))} “${esc(catalogState.query.trim())}”.</td></tr>`;
    }

    function renderCatalog() {
        const sortHead = (key, label) => {
            const active = catalogState.sort === key;
            const dir = active && catalogState.dir < 0 ? 'descending' : active ? 'ascending' : 'none';
            return `<th scope="col" aria-sort="${dir}"><button type="button" data-sort="${key}">${esc(label)}<span class="catalog-sort-mark" aria-hidden="true">${active ? (catalogState.dir < 0 ? '↓' : '↑') : '↕'}</span></button></th>`;
        };

        const filters = [['all', 'All'], ...PLATFORM_IDS.map((id) => [id, PLATFORM_NAME[id]])]
            .map(([id, label]) => `<button type="button" data-platform="${id}" aria-pressed="${catalogState.platform === id}">${esc(tr(label))}</button>`)
            .join('');

        $('#home-catalog').innerHTML = `
            <div class="catalog-toolbar">
                <div class="catalog-filter" role="group" aria-label="${esc(tr('Platform'))}">${filters}</div>
                <label class="catalog-search">
                    <span class="visually-hidden">${esc(tr('Filter products'))}</span>
                    <input id="catalog-search" type="search" value="${esc(catalogState.query)}" placeholder="${esc(tr('Filter by product, vendor or release'))}" autocomplete="off" spellcheck="false">
                </label>
            </div>
            <table class="catalog-table">
                <thead>
                    <tr>
                        ${sortHead('name', 'Product')}
                        ${sortHead('vendor', 'Vendor')}
                        ${sortHead('release', 'Latest release')}
                        ${sortHead('kind', 'Kind')}
                    </tr>
                </thead>
                <tbody></tbody>
            </table>`;
        renderRows();
        syncCatalogUrl();
    }

    $('#home-catalog').addEventListener('click', (event) => {
        const sort = event.target.closest('[data-sort]');
        if (sort) {
            if (catalogState.sort === sort.dataset.sort) catalogState.dir *= -1;
            else {
                catalogState.sort = sort.dataset.sort;
                catalogState.dir = 1;
            }
            renderCatalog();
            $('#home-catalog [data-sort="' + sort.dataset.sort + '"]')?.focus();
            return;
        }
        const chip = event.target.closest('[data-platform]');
        if (chip) {
            catalogState.platform = chip.dataset.platform;
            renderCatalog();
            $('#home-catalog [data-platform="' + chip.dataset.platform + '"]')?.focus();
        }
    });

    $('#home-catalog').addEventListener('input', (event) => {
        if (event.target.id !== 'catalog-search') return;
        catalogState.query = event.target.value;
        renderRows();
        syncCatalogUrl();
    });

    async function renderRecent() {
        try {
            const log = await fetch('data/releases.json', { cache: 'no-cache' }).then((response) => response.json());
            const known = new Set(data.products.map((product) => product.id));
            const seen = new Set();
            const rows = (log.entries ?? [])
                // Newest by the vendor's own release date; entries without one were only first seen here.
                .filter((entry) => known.has(entry.product) && entry.released)
                .sort((a, b) => b.released.localeCompare(a.released))
                .filter((entry) => !seen.has(entry.product) && seen.add(entry.product))
                .slice(0, 8);
            $('#home-recent').innerHTML = rows.map((entry) => {
                const date = entry.released.slice(0, 10);
                return `<li><a href="${esc(productHref(entry.product))}&amp;v=${esc(encodeURIComponent(entry.key.split('@')[1] ?? ''))}">
                    <span class="home-row-name">${mark(entry.product)}<span>${esc(entry.name)}</span></span>
                    <span class="home-row-ver">${esc(window.msdlI18n?.translate(entry.version) ?? entry.version)}</span>
                    <time datetime="${esc(date)}">${esc(date)}</time>
                </a></li>`;
            }).join('');
        } catch {
            $('#home-recent').innerHTML = '<li class="finder-empty">The release log could not be loaded. <a href="feed.xml">Open the feed</a> instead.</li>';
        }
    }

    function render() {
        buildEntries();
        readCatalogUrl();
        renderFinder($('#finder-input').value);
        renderCatalog();
        const catalogParams = new URLSearchParams(window.location.search);
        if (!window.location.hash && ['platform', 'sort', 'q'].some((key) => catalogParams.has(key))) {
            $('#catalog')?.scrollIntoView({ block: 'start' });
        }
        renderRecent();
        const images = data.products.reduce((count, product) => count + product.files, 0) + data.windows.reduce((count, entry) => count + entry.versions.length, 0);
        const updated = new Date(data.updated);
        const when = `${updated.toISOString().slice(0, 10)} ${updated.toISOString().slice(11, 16)} UTC`;
        const products = entries.length - PAGES.length;
        $('#home-counts').textContent = document.documentElement.lang.startsWith('zh')
            ? `共 ${images} 个镜像，来自 ${products} 个产品，${data.mirrors.length} 个镜像站。最后检查于 ${when}。`
            : `${images} images from ${products} products, ${data.mirrors.length} mirrors. Last checked ${when}.`;
    }

    /* Finder keyboard: Enter opens the first match, arrows move between results. */
    function wireFinder() {
        const input = $('#finder-input');
        const list = $('#finder-list');
        input.addEventListener('input', () => renderFinder(input.value));
        input.addEventListener('keydown', (event) => {
            const first = $('a', list);
            if (event.key === 'Enter' && first) {
                event.preventDefault();
                location.href = first.href;
            } else if (event.key === 'ArrowDown' && first) {
                event.preventDefault();
                first.focus();
            }
        });
        list.addEventListener('keydown', (event) => {
            if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
            const links = $$('a.home-row', list);
            const index = links.indexOf(document.activeElement);
            if (index < 0) return;
            event.preventDefault();
            if (event.key === 'ArrowUp' && index === 0) input.focus();
            else links[Math.min(links.length - 1, Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)))].focus();
        });
    }

    /* ------------------------------------------------------------- terminal */

    const out = $('#term-out');
    const input = $('#term-input');
    const body = $('#term-body');
    const history = [];
    let historyIndex = 0;

    const print = (html, className = '') => {
        const line = document.createElement('p');
        if (className) line.className = className;
        line.innerHTML = html;
        out.appendChild(line);
        body.scrollTop = body.scrollHeight;
    };
    const pad = (text, size) => String(text).padEnd(size, ' ');
    const ids = () => [...data.products.map((product) => product.id), ...data.windows.map((entry) => entry.id), 'office', 'chocolatey', 'activation'];
    const PLATFORMS = ['linux', 'microsoft', 'database', 'virt', 'tools'];
    const PLATFORM_ALIASES = { windows: 'microsoft', vmware: 'virt', virtualisation: 'virt', virtualization: 'virt' };
    const TOOLS = { office: ['Office', 'office.html'], chocolatey: ['Chocolatey', 'chocolatey.html'], activation: ['Activation guide', 'activation.html'] };

    const COMMANDS = {
        help: {
            about: 'list commands',
            run() {
                print(Object.entries(COMMANDS)
                    .filter(([, command]) => !command.hidden)
                    .map(([name, command]) => `  <span class="acc">${pad(name, 10)}</span><span class="dim">${command.about}</span>`)
                    .join('\n'));
            },
        },
        about: {
            about: 'what this is',
            run() {
                print(`${esc(SITE_NAME)} — an unofficial index of official OS images.\nWindows via Microsoft\'s own download service; Linux read from each vendor\'s\ndownload tree daily; RHEL links to Red Hat's own download.\nEvery product keeps its latest three releases (N, N-1, N-2).`);
            },
        },
        ls: {
            about: 'ls [linux|microsoft|virt|tools]',
            run([platform]) {
                const groups = platform ? [PLATFORM_ALIASES[platform] ?? platform] : PLATFORMS;
                for (const group of groups) {
                    if (!PLATFORMS.includes(group)) {
                        print(`ls: cannot access '${esc(group)}': No such platform`, 'err');
                        return;
                    }
                    print(`<span class="cy">${group}/</span>`);
                    const rows = group === 'microsoft'
                        ? [
                            ...data.windows.map((entry) => [entry.id, entry.name, entry.versions.join(', ')]),
                            ...data.products.filter((product) => product.platform === 'windows').map((product) => [product.id, product.name, product.versions.join(', ')]),
                            ['office', 'Office', 'LTSC 2024'],
                            ['chocolatey', 'Chocolatey', 'post-install'],
                            ['activation', 'Activation', 'post-install'],
                        ]
                        : data.products.filter((product) => product.platform === group).map((product) => [product.id, product.name + (product.gated ? ' *' : ''), product.versions.join(', ')]);
                    print(rows.map(([id, name, versions]) => `  ${pad(id, 15)}<span class="hi">${esc(pad(name, 24))}</span><span class="dim">${esc(versions)}</span>`).join('\n'));
                }
                if (PLATFORM_ALIASES[platform] !== 'microsoft' && platform !== 'microsoft') print('<span class="dim">  * vendor sign-in required</span>');
            },
        },
        info: {
            about: 'info &lt;id&gt;  — releases and source',
            run([id]) {
                const product = data.products.find((entry) => entry.id === id);
                const family = data.windows.find((entry) => entry.id === id);
                if (TOOLS[id]) {
                    print(`<span class="hi">${TOOLS[id][0]}</span>\n  open      <a href="${TOOLS[id][1]}">${TOOLS[id][1]}</a>`);
                    return;
                }
                if (family) {
                    print(`<span class="hi">${esc(family.name)}</span>\n  releases  ${esc(family.versions.join('  '))}\n  source    Microsoft software download\n  open      <a href="${esc(family.href)}">${esc(family.href)}</a>`);
                    return;
                }
                if (!product) {
                    print(`info: unknown id '${esc(id ?? '')}'. try <span class="acc">ls</span>`, 'err');
                    return;
                }
                print(`<span class="hi">${esc(product.name)}</span> <span class="dim">by ${esc(product.vendor)}</span>
  releases  ${product.versions.map((version, index) => (index ? esc(version) : `<span class="acc">${esc(version)}</span>`)).join('  ')}
  images    ${product.files || 'vendor portal'}${product.mirrored ? `  //  mirrors ${product.mirrored}` : ''}
  access    ${product.gated ? '<span style="color:var(--warn)">vendor sign-in</span>' : 'public'}
  open      <a href="${esc(productHref(product.id))}">${esc(productHref(product.id))}</a>`);
            },
        },
        download: {
            about: 'download &lt;id&gt; [version] [arch] — start the ISO from the nearest mirror',
            run([id, wantVersion, wantArch]) {
                const product = raw?.products.find((entry) => entry.id === id);
                const family = data.windows.find((entry) => entry.id === id);
                if (family || TOOLS[id]) {
                    const href = family?.href ?? TOOLS[id][1];
                    print(`${esc(id)}: Microsoft generates these links per request — continue on <a href="${esc(href)}">${esc(href)}</a>`);
                    return;
                }
                if (!product) {
                    print(`download: unknown id '${esc(id ?? '')}'. try <span class="acc">ls linux</span>`, 'err');
                    return;
                }
                const release = wantVersion
                    ? product.versions.find((version) => version.id.toLowerCase() === wantVersion || version.label.toLowerCase().startsWith(wantVersion))
                    : product.versions[0];
                if (!release) {
                    print(`download: ${esc(product.name)} has no release '${esc(wantVersion)}'. releases: ${esc(product.versions.map((version) => version.id).join(', '))}`, 'err');
                    return;
                }
                if (!release.files?.length) {
                    const link = release.links?.[0];
                    print(`${esc(product.name)} ${esc(release.label)} needs a vendor sign-in${link ? `: <a href="${esc(link.url)}" target="_blank" rel="noreferrer noopener">${esc(link.label)}</a>` : ''}`);
                    return;
                }
                const archs = [...new Set(release.files.map((file) => file.arch))];
                const arch = wantArch && archs.includes(wantArch) ? wantArch : archs.find((entry) => /amd64|x86_64/.test(entry)) ?? archs[0];
                if (wantArch && !archs.includes(wantArch)) print(`<span class="dim">no ${esc(wantArch)} image; using ${esc(arch)} (available: ${esc(archs.join(', '))})</span>`);
                const file = release.files.find((entry) => entry.arch === arch);

                const registry = new Map(raw.mirrors.map((mirror) => [mirror.id, mirror]));
                const usable = (release.mirrors ?? []).map((mirrorId) => registry.get(mirrorId)).filter((mirror) => mirror && mirror.health?.ok !== false && product.sources?.[mirror.id]?.[file.tree]);
                const mirror = usable.find((entry) => where.country && entry.country === where.country) ?? usable.find((entry) => entry.region === where.region) ?? null;
                const base = (mirror && product.sources[mirror.id][file.tree]) ?? product.sources.official[file.tree];
                const url = `${base}${file.path}`;
                const size = file.size ? `${(file.size / 1024 ** 3).toFixed(1)} GB` : 'size unknown';

                print(`<span class="ok">fetching</span> ${esc(file.name)} <span class="dim">(${esc(size)})</span>
  from      ${esc(mirror?.label ?? 'vendor origin')} — <a href="${esc(url)}">${esc(url)}</a>
  sha256    ${esc(file.sha256)}
  verify    <span class="dim">sha256sum ${esc(file.name)}</span>   <span class="dim">|</span>   <span class="dim">Get-FileHash .\${esc(file.name)}</span>`);
                const link = document.createElement('a');
                link.href = url;
                link.rel = 'noreferrer noopener';
                link.download = file.name;
                document.body.appendChild(link);
                link.click();
                link.remove();
            },
        },
        get: {
            about: 'get &lt;id&gt;   — download page link',
            run([id]) {
                const product = data.products.find((entry) => entry.id === id);
                const family = data.windows.find((entry) => entry.id === id);
                const href = product ? productHref(product.id) : family?.href ?? TOOLS[id]?.[1];
                if (!href) {
                    print(`get: unknown id '${esc(id ?? '')}'`, 'err');
                    return;
                }
                print(`<span class="ok">resolved</span> ${esc(id)} → <a href="${esc(href)}">${esc(href)}</a>\n<span class="dim">the mirror is chosen on that page (${esc(nearestMirror()?.label ?? 'vendor origin')})</span>`);
            },
        },
        mirrors: {
            about: 'mirror network by region',
            run() {
                const near = nearestMirror();
                REGIONS.forEach((region) => {
                    const list = data.mirrors.filter((mirror) => mirror.region === region);
                    print(`<span class="${region === where.region ? 'cy' : 'acc'}">${pad(REGION_LABEL[region], 12)}</span>${list
                        .map((mirror) => (near && mirror.id === near.id ? `<span class="cy">[${esc(mirror.label)}]</span>` : esc(mirror.label)))
                        .join(', ')}`);
                });
            },
        },
        whoami: {
            about: 'your routing profile',
            run() {
                print(`guest\n  region    ${where.region ? REGION_LABEL[where.region] : 'unknown'}${where.country ? ` (${where.country})` : ''}\n  timezone  ${esc(where.tz)}\n  mirror    ${esc(nearestMirror()?.label ?? 'vendor origin')}`);
            },
        },
        theme: {
            about: 'theme [green|amber]',
            run([name]) {
                if (!name) {
                    print(`current: ${document.documentElement.dataset.accent ?? 'green'}. usage: theme green|amber`);
                    return;
                }
                if (!['green', 'amber'].includes(name)) {
                    print(`theme: unknown '${esc(name)}'`, 'err');
                    return;
                }
                window.isoUi?.setAccent(name);
                print(`<span class="ok">theme → ${name === 'amber' ? 'Amber' : 'Green'}</span>`);
            },
        },
        neofetch: {
            about: 'system summary',
            run() {
                const block = '<span class="acc">██████</span>';
                const ghost = '<span class="dim">██████</span>';
                const synced = new Date(data.updated).toISOString().slice(0, 16).replace('T', ' ');
                print(`  ${block}  ${block}   <span class="hi">guest</span>@<span class="hi">${esc(SITE_NAME)}</span>
  ${block}  ${block}   ------------------
  ${block}  ${block}   <span class="acc">Catalog</span>  ${data.windows.length + data.products.length + 1} products
                   <span class="acc">Policy</span>   N, N-1, N-2
  ${block}  ${ghost}   <span class="acc">Mirrors</span>  ${data.mirrors.length} + origin
  ${block}  ${ghost}   <span class="acc">Region</span>   ${where.region ? REGION_LABEL[where.region] : 'unknown'}
  ${block}  ${ghost}   <span class="acc">Sync</span>     ${esc(synced)} UTC`);
            },
        },
        date: { about: 'print UTC time', run() { print(new Date().toUTCString()); } },
        history: { about: 'command history', run() { print(history.map((entry, index) => `  ${String(index + 1).padStart(3)}  ${esc(entry)}`).join('\n') || '(empty)'); } },
        clear: { about: 'clear the screen', run() { out.innerHTML = ''; } },
        sudo: { hidden: true, run() { print('guest is not in the sudoers file. This incident will be reported.', 'err'); } },
        rm: { hidden: true, run() { print('rm: read-only filesystem. The ISOs are safe.', 'err'); } },
        exit: { hidden: true, run() { print('There is no exit. Only more ISOs.'); } },
    };

    function run(line) {
        const raw = line.trim();
        print(`<span class="prompt">guest@iso<span class="dim">:</span><span class="path">~</span>$</span> <span class="hi">${esc(raw)}</span>`);
        if (!raw) return;
        history.push(raw);
        historyIndex = history.length;
        if (!data) {
            print('catalogue still loading…', 'dim');
            return;
        }
        const [name, ...args] = raw.split(/\s+/);
        const command = COMMANDS[name.toLowerCase()];
        if (!command) {
            print(`zsh: command not found: ${esc(name)} — try <span class="acc">help</span>`, 'err');
            return;
        }
        command.run(args.map((arg) => arg.toLowerCase()));
    }

    $('#term-form').addEventListener('submit', (event) => {
        event.preventDefault();
        run(input.value);
        input.value = '';
    });

    input.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowUp' && history.length) {
            event.preventDefault();
            historyIndex = Math.max(0, historyIndex - 1);
            input.value = history[historyIndex];
        } else if (event.key === 'ArrowDown' && history.length) {
            event.preventDefault();
            historyIndex = Math.min(history.length, historyIndex + 1);
            input.value = history[historyIndex] ?? '';
        } else if (event.key === 'Tab') {
            event.preventDefault();
            const parts = input.value.split(/\s+/);
            const pool = parts.length > 1
                ? parts[0] === 'ls' ? PLATFORMS : parts[0] === 'theme' ? ['green', 'amber'] : parts.length > 2 && parts[0] === 'download' ? (raw?.products.find((entry) => entry.id === parts[1])?.versions.map((version) => version.id.toLowerCase()) ?? []) : data ? ids() : []
                : Object.keys(COMMANDS).filter((key) => !COMMANDS[key].hidden);
            const current = parts[parts.length - 1].toLowerCase();
            const hits = pool.filter((entry) => entry.startsWith(current));
            if (hits.length === 1) {
                parts[parts.length - 1] = hits[0];
                input.value = `${parts.join(' ')} `;
            } else if (hits.length > 1) {
                print(hits.join('  '), 'dim');
            }
        } else if (event.key === 'l' && event.ctrlKey) {
            event.preventDefault();
            out.innerHTML = '';
        }
    });

    body.addEventListener('click', () => {
        if (!getSelection().toString()) input.focus({ preventScroll: true });
    });
    // Fills the prompt without running it (used for commands that start a download).
    $$('[data-fill]').forEach((button) => button.addEventListener('click', () => {
        input.value = button.dataset.fill;
        input.focus({ preventScroll: true });
    }));
    $$('[data-run]').forEach((button) => button.addEventListener('click', () => {
        run(button.dataset.run);
        input.focus({ preventScroll: true });
    }));

    function focusTerminal() {
        $('#console').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
        setTimeout(() => input.focus({ preventScroll: true }), reduced ? 0 : 350);
    }
    $$('[data-focus-term]').forEach((button) => button.addEventListener('click', focusTerminal));
    // ⌘K is the site-wide command palette (palette.js); "Open the terminal" is one of its actions.
    if (window.location.hash === '#console') setTimeout(focusTerminal, 300);

    setInterval(() => {
        $('#term-clock').textContent = `${new Date().toISOString().slice(11, 19)}Z`;
    }, 1000);

    /* ----------------------------------------------------------------- boot */

    async function boot() {
        wireFinder();
        print(`<span class="acc">${esc(SITE_NAME)}</span> terminal v2.0 — type <span class="acc">help</span> to begin.`);
        try {
            const [iso, win] = await Promise.all([
                fetch('data/iso.json', { cache: 'no-cache' }).then((response) => response.json()),
                fetch('data/products.json', { cache: 'no-cache' }).then((response) => response.json()).catch(() => null),
            ]);
            raw = iso;
            data = shape(iso, win);
            where = (await window.isoUi?.location) ?? where;
            render();
            print(`<span class="dim">last sync ${esc(new Date(data.updated).toISOString().slice(0, 16).replace('T', ' '))} UTC // ${data.mirrors.length} mirrors online</span>`);
        } catch (error) {
            print(`catalogue unavailable: ${esc(error.message)}`, 'err');
        }
    }

    // Switching language rebuilds the lists and the count line.
    document.addEventListener('msdl:lang', () => { if (data) render(); });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
})();
