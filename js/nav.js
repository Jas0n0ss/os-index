/* Top menus, shared by every page: Linux, Microsoft, Virtualisation and Tools.
   Each page ships the three triggers with empty native popovers (#menu-linux,
   #menu-microsoft, #menu-virt, #menu-tools) plus one combined sheet for phones (#menu-all).
   This script fills them from data/iso.json and data/products.json. The browser
   handles open/close, Esc, light dismiss, and closing one menu when another opens. */
(() => {
    'use strict';

    const MENUS = ['linux', 'microsoft', 'database', 'virt', 'router', 'tools'];
    const panels = Object.fromEntries(MENUS.map((id) => [id, document.getElementById(`menu-${id}`)]));
    const sheet = document.getElementById('menu-all');
    if (!sheet && !panels.linux) return;

    const narrow = window.matchMedia('(max-width: 640px)');
    const here = new URL(window.location.href);
    const page = here.pathname.split('/').pop().replace(/\.html$/, '') || 'index';

    const escapeHtml = (value) =>
        String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

    const ICONS = {
        microsoft: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M1 2.3 6.7 1.5v5.4H1zm6.4-.9L15 .3v6.6H7.4zM1 7.6h5.7V13L1 12.2zm6.4 0H15v6.6l-7.6-1.1z"/></svg>',
        linux: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 1c-1.7 0-2.6 1.4-2.6 3.2 0 1-.2 1.6-.8 2.5C3.7 8 2.8 9.6 3 11.3c-.6.3-1 .9-.8 1.4.3.8 1.6.6 2.5 1.2.9.6 2 .6 2.5-.2h1.6c.5.8 1.6.8 2.5.2.9-.6 2.2-.4 2.5-1.2.2-.5-.2-1.1-.8-1.4.2-1.7-.7-3.3-1.6-4.6-.6-.9-.8-1.5-.8-2.5C10.6 2.4 9.7 1 8 1Z"/></svg>',
        database: '<svg viewBox="0 0 16 16" aria-hidden="true"><ellipse cx="8" cy="3.6" rx="5.2" ry="2.1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.8 3.6v8.8c0 1.2 2.3 2.1 5.2 2.1s5.2-.9 5.2-2.1V3.6M2.8 8c0 1.2 2.3 2.1 5.2 2.1s5.2-.9 5.2-2.1" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
        virt: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="3" width="13" height="8.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5 14h6" stroke="currentColor" stroke-width="1.5"/></svg>',
    };
    ICONS.router = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="6.4" width="12.4" height="6" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M4.4 12.4v1.4M11.6 12.4v1.4M3.4 9.6h2.2M8 9.6h1.2M8 9.6a2.2 2.2 0 0 1 4.4 0M6 6.2a5 5 0 0 1 8 0" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';
    ICONS.tools = '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M10.2 2.2a3.3 3.3 0 0 0-3.9 4.4L2 10.9a1.4 1.4 0 0 0 2 2l4.4-4.3a3.3 3.3 0 0 0 4.4-3.9l-2 2-1.7-.4-.4-1.7z"/></svg>';
    const LABELS = { linux: 'Linux', microsoft: 'Microsoft', database: 'Database', virt: 'Virtualisation', router: 'Router', tools: 'Tools' };

    const isCurrent = (href) => {
        const target = new URL(href, here);
        if ((target.pathname.split('/').pop().replace(/\.html$/, '') || 'index') !== page) return false;
        if (target.hash && target.hash !== here.hash) return false;
        return ['id', 'family'].every((key) => (target.searchParams.get(key) ?? '') === (here.searchParams.get(key) ?? ''));
    };

    const mark = (logo) => (logo && window.isoLogoFor ? window.isoLogoFor(logo, 'mega-logo') : '') || (logo ? '<span class="mega-logo mega-logo-empty" aria-hidden="true"></span>' : '');

    function item({ href, name, version, sub, tags = [], logo }) {
        const current = isCurrent(href) ? ' aria-current="page"' : '';
        const badges = tags.map((tag) => `<span class="tag tag-${tag.kind}">${escapeHtml(tag.label)}</span>`).join('');
        return `<li><a class="mega-item" href="${escapeHtml(href)}"${current}>
            <span class="mega-name">${mark(logo)}${escapeHtml(name)}${badges}</span>
            <span class="mega-ver">${escapeHtml(version ?? '')}</span>
            ${sub ? `<span class="mega-sub">${escapeHtml(sub)}</span>` : ''}
        </a></li>`;
    }

    const group = (label, items) => (items.length ? `<p class="mega-group">${escapeHtml(label)}</p><ul>${items.join('')}</ul>` : '');

    // The China group heading already says where those come from, so only sign-in is tagged.
    const tagsFor = (product) => (product.gated ? [{ kind: 'gated', label: 'Sign-in' }] : []);

    const isoItem = (product) => {
        const latest = product.versions?.[0];
        return item({
            href: `iso.html?id=${encodeURIComponent(product.id)}`,
            name: product.shortName ?? product.name,
            version: latest ? `${window.msdlI18n?.translate(latest.label) ?? latest.label}${latest.lts ? ' LTS' : ''}` : '',
            sub: product.hosts,
            tags: tagsFor(product),
            logo: product.id,
        });
    };

    /** The three menus as { id, count, unit, body, more }. */
    function sections(windowsData, isoData) {
        const products = isoData?.products ?? [];
        const of = (platform) => products.filter((product) => product.platform === platform);
        const families = windowsData?.families ?? [
            { id: 'windows-11', label: 'Windows 11' },
            { id: 'windows-10', label: 'Windows 10' },
            { id: 'windows-server', label: 'Windows Server' },
        ];
        const latestOf = (familyId) => windowsData?.products?.find((product) => product.family === familyId)?.version ?? '';
        // Straight to the newest x64 release of the family, not the whole catalogue.
        const newestHref = (familyId) => {
            const product = windowsData?.products?.find((entry) => entry.family === familyId && entry.arch !== 'arm64');
            return product ? `windows.html#${encodeURIComponent(product.id)}` : `windows.html?family=${familyId}`;
        };

        const windows = families.map((family) => item({ href: newestHref(family.id), name: family.label, version: latestOf(family.id), logo: family.id }));
        const inGroup = (platform, groupId) => of(platform).filter((product) => product.group === groupId).map(isoItem);
        // Every group a platform defines (data/iso.config.json → platforms[].groups), in order.
        const grouped = (platform) => (isoData?.platforms?.find((entry) => entry.id === platform)?.groups ?? [])
            .map((entry) => group(entry.label, inGroup(platform, entry.id)))
            .join('');
        // Every group the Microsoft platform defines, with the Windows families merged into the first.
        const windowsGroups = (isoData?.platforms?.find((entry) => entry.id === 'windows')?.groups ?? []).map((entry) => ({
            label: entry.label,
            items: entry.id === 'windows' ? [...windows, ...inGroup('windows', entry.id)] : inGroup('windows', entry.id),
        }));
        const sources = [
            item({ href: 'uup.html', name: 'UUP dump', version: 'ISO', sub: 'Build any build, language or edition from Windows Update', logo: null }),
            item({ href: 'https://massgrave.dev/genuine-installation-media', name: 'massgrave.dev', version: 'mirrors', sub: 'HTTP mirrors of Microsoft’s ISOs', logo: null }),
        ];
        const office = [
            item({ href: 'office.html', name: 'Office', version: 'LTSC 2024', sub: 'Deployment tool and C2R images', logo: 'office' }),
            item({ href: 'chocolatey.html', name: 'Chocolatey', version: 'choco', sub: 'One command installs your software', logo: 'chocolatey' }),
            item({ href: 'activation.html', name: 'Activation', version: 'MAS', sub: 'Windows and Office, step by step', logo: 'activation' }),
        ];
        const linux = of('linux');
        const database = of('database');
        const virt = of('virt');
        // The toolbox page's own utilities, which run in the browser.
        const browserTools = [
            item({ href: 'tools.html#picker', name: 'Find the right image', version: 'wizard', sub: 'Three questions, then a short list with reasons.', logo: null }),
            item({ href: 'tools.html#verify', name: 'Verify an ISO', version: 'SHA-256', sub: 'Hash a download locally, match it to the index', logo: null }),
            item({ href: 'tools.html#recipe', name: 'Install recipe', version: 'checklist', sub: 'Download, checksum, write command and post-install step.', logo: null }),
            item({ href: 'tools.html#router-match', name: 'Router firmware matcher', version: 'router', sub: 'Builds for the exact model, with the flashing checklist.', logo: null }),
            item({ href: 'tools.html#watchlist', name: 'Watchlist', version: 'digest', sub: 'New releases and end-of-life dates for your products.', logo: null }),
            item({ href: 'tools.html#download-managers', name: 'Download managers', version: 'resume', sub: 'Free downloaders for big files, with resume.', logo: null }),
            item({ href: 'tools.html#unattend', name: 'Unattended Windows install', version: 'XML', sub: 'Generate autounattend.xml', logo: null }),
            item({ href: 'tools.html#postinstall', name: 'Post-install commands', version: 'winget · apt', sub: 'One command for your usual software', logo: null }),
            item({ href: 'tools.html#api', name: 'JSON API', version: 'v1', sub: 'The whole catalogue for scripts', logo: null }),
        ];

        return [
            {
                id: 'linux',
                count: linux.length,
                unit: 'distributions',
                body: grouped('linux'),
                more: ['iso.html#linux', 'All Linux ISOs'],
            },
            {
                id: 'microsoft',
                count: windowsGroups.reduce((total, entry) => total + entry.items.length, 0) + office.length + sources.length,
                unit: 'entries',
                body: windowsGroups.map((entry) => group(entry.label, entry.items)).join('') + group('Office & post-install', office) + group('Sources', sources),
                more: ['windows.html', 'Windows catalogue'],
            },
            {
                id: 'database',
                count: database.length,
                unit: 'products',
                body: grouped('database'),
                more: ['iso.html#database', 'All database downloads'],
            },
            {
                id: 'virt',
                count: virt.length,
                unit: 'products',
                body: grouped('virt'),
                more: ['iso.html#virt', 'All virtualisation products'],
            },
            {
                id: 'router',
                count: of('router').length,
                unit: 'devices',
                body: grouped('router'),
                more: ['iso.html#router', 'All router firmware'],
            },
            {
                id: 'tools',
                count: of('tools').length + browserTools.length,
                unit: 'tools',
                body: grouped('tools') + group('In your browser', browserTools),
                more: ['iso.html#tools', 'All tools'],
            },
        ];
    }

    const title = (section) => `
            <span class="plat plat-${section.id}">${ICONS[section.id]}</span>
            <span>${escapeHtml(LABELS[section.id])}</span>
            <span class="mega-count">${section.count} <span>${escapeHtml(section.unit)}</span></span>`;

    function render(windowsData, isoData) {
        const list = sections(windowsData, isoData);

        // Desktop: one dropdown per menu.
        for (const section of list) {
            const panel = panels[section.id];
            if (!panel) continue;
            panel.innerHTML = `
                <p class="drop-head mega-title">${title(section)}</p>
                <div class="drop-body">${section.body}</div>
                <div class="mega-foot"><span class="dot" aria-hidden="true"></span><a href="${section.more[0]}">${escapeHtml(section.more[1])}</a></div>`;
        }

        // Phones: one sheet, each menu an accordion section; the one for this page starts open.
        if (sheet) {
            const currentId = here.searchParams.get('id');
            const currentPlatform = isoData?.products?.find((product) => product.id === currentId)?.platform;
            const openId = ['windows', 'office', 'chocolatey', 'activation'].includes(page) || currentPlatform === 'windows'
                ? 'microsoft'
                : currentPlatform === 'database' ? 'database'
                    : currentPlatform === 'virt' ? 'virt'
                    : page === 'tools' || currentPlatform === 'tools' ? 'tools' : 'linux';
            sheet.innerHTML = list.map((section) => `
                <section class="mega-col" aria-labelledby="sheet-${section.id}">
                    <h2 class="mega-title"><button class="mega-head" type="button" id="sheet-${section.id}" aria-expanded="${section.id === openId}" aria-controls="sheet-list-${section.id}">${title(section)}</button></h2>
                    <div class="mega-list" id="sheet-list-${section.id}">${section.body}<p class="mega-more-link"><a href="${section.more[0]}">${escapeHtml(section.more[1])}</a></p></div>
                </section>`).join('') +
                `<div class="mega-foot"><span class="dot" aria-hidden="true"></span><span>Links go to each vendor's own servers or the mirror nearest you, checked daily.</span></div>`;
        }
    }

    async function load(url) {
        try {
            const response = await fetch(url, { cache: 'no-cache' });
            return response.ok ? await response.json() : null;
        } catch {
            return null;
        }
    }

    let filled = null;
    const fill = () => {
        filled ??= Promise.all([load('data/products.json'), load('data/iso.json')]).then(([windowsData, isoData]) => render(windowsData, isoData));
        return filled;
    };

    for (const popover of [...Object.values(panels), sheet].filter(Boolean)) {
        popover.addEventListener('toggle', (event) => {
            const open = event.newState === 'open';
            document.querySelectorAll(`[popovertarget="${popover.id}"]`).forEach((button) => button.setAttribute('aria-expanded', String(open)));
            if (open) fill();
        });
    }

    // Phone sheet: section headings are accordion buttons, one open at a time.
    sheet?.addEventListener('click', (event) => {
        const headButton = event.target.closest('.mega-head');
        if (!headButton) return;
        sheet.querySelectorAll('.mega-head').forEach((other) => {
            other.setAttribute('aria-expanded', String(other === headButton && headButton.getAttribute('aria-expanded') !== 'true'));
        });
    });

    // A menu left open while the window crosses the phone breakpoint would lose its trigger.
    narrow.addEventListener('change', () => {
        [...Object.values(panels), sheet].forEach((popover) => {
            if (popover?.matches(':popover-open')) popover.hidePopover();
        });
    });

    // Fetch ahead of the first open so menus appear filled.
    if ('requestIdleCallback' in window) window.requestIdleCallback(() => fill(), { timeout: 2500 });
    else window.setTimeout(fill, 1200);

    // Preview hook: ?menu=linux|microsoft|virt|tools|all shows that menu on load.
    const preview = here.searchParams.get('menu');
    if (preview) {
        const id = `menu-${preview === 'open' ? 'linux' : preview}`;
        fill().then(() => document.getElementById(id)?.showPopover?.({ source: document.querySelector(`[popovertarget="${id}"]`) }));
    }
})();
