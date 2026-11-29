/* ISO download menu, shared by every page.
   Each page ships the trigger and an empty native popover (#iso-menu); this
   script fills it from data/products.json (Windows) and data/iso.json (Linux,
   VMware, SQL Server). The browser handles open/close, Esc and light dismiss. */
(() => {
    'use strict';

    const menu = document.getElementById('iso-menu');
    if (!menu) return;

    const narrow = window.matchMedia('(max-width: 760px)');
    const triggers = () => document.querySelectorAll('[popovertarget="iso-menu"]');

    const escapeHtml = (value) =>
        String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

    const ICONS = {
        windows: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M1 2.3 6.7 1.5v5.4H1zm6.4-.9L15 .3v6.6H7.4zM1 7.6h5.7V13L1 12.2zm6.4 0H15v6.6l-7.6-1.1z"/></svg>',
        linux: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 1c-1.7 0-2.6 1.4-2.6 3.2 0 1-.2 1.6-.8 2.5C3.7 8 2.8 9.6 3 11.3c-.6.3-1 .9-.8 1.4.3.8 1.6.6 2.5 1.2.9.6 2 .6 2.5-.2h1.6c.5.8 1.6.8 2.5.2.9-.6 2.2-.4 2.5-1.2.2-.5-.2-1.1-.8-1.4.2-1.7-.7-3.3-1.6-4.6-.6-.9-.8-1.5-.8-2.5C10.6 2.4 9.7 1 8 1Z"/></svg>',
        vmware: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="3" width="13" height="8.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5 14h6" stroke="currentColor" stroke-width="1.5"/></svg>',
    };

    const here = new URL(window.location.href);
    const page = here.pathname.split('/').pop().replace(/\.html$/, '') || 'index';
    const isCurrent = (href) => {
        const target = new URL(href, here);
        const targetPage = target.pathname.split('/').pop().replace(/\.html$/, '') || 'index';
        if (targetPage !== page) return false;
        for (const key of ['id', 'family']) {
            if ((target.searchParams.get(key) ?? '') !== (here.searchParams.get(key) ?? '')) return false;
        }
        return true;
    };

    function item({ href, name, version, sub, tags = [] }) {
        const current = isCurrent(href) ? ' aria-current="page"' : '';
        const badges = tags.map((tag) => `<span class="tag tag-${tag.kind}">${escapeHtml(tag.label)}</span>`).join('');
        return `<li><a class="mega-item" href="${escapeHtml(href)}"${current}>
            <span class="mega-name">${escapeHtml(name)}${badges}</span>
            <span class="mega-ver">${escapeHtml(version ?? '')}</span>
            ${sub ? `<span class="mega-sub">${escapeHtml(sub)}</span>` : ''}
        </a></li>`;
    }

    function column(id, label, count, unit, body) {
        const open = !narrow.matches || id === 'linux' ? 'true' : 'false';
        return `<section class="mega-col" aria-labelledby="mega-${id}">
            <h2 class="mega-title"><button class="mega-head" type="button" id="mega-${id}" aria-expanded="${open}" aria-controls="mega-list-${id}" tabindex="${narrow.matches ? 0 : -1}">
                <span class="plat plat-${id}">${ICONS[id]}</span>
                <span>${escapeHtml(label)}</span>
                <span class="mega-count">${count} <span>${escapeHtml(unit)}</span></span>
            </button></h2>
            <div class="mega-list" id="mega-list-${id}">${body}</div>
        </section>`;
    }

    const tagsFor = (product) => [
        ...(product.gated ? [{ kind: 'gated', label: 'Sign-in' }] : []),
        ...(product.tag === 'cn' ? [{ kind: 'cn', label: 'China' }] : []),
    ];

    const isoItem = (product) => {
        const latest = product.versions?.[0];
        return item({
            href: `iso.html?id=${encodeURIComponent(product.id)}`,
            name: product.shortName ?? product.name,
            version: latest ? `${latest.label}${latest.lts ? ' LTS' : ''}` : '',
            sub: product.hosts,
            tags: tagsFor(product),
        });
    };

    function render(windowsData, isoData) {
        const isoProducts = isoData?.products ?? [];
        const byPlatform = (platform) => isoProducts.filter((product) => product.platform === platform);

        const families = windowsData?.families ?? [
            { id: 'windows-11', label: 'Windows 11' },
            { id: 'windows-10', label: 'Windows 10' },
            { id: 'windows-server', label: 'Windows Server' },
            { id: 'windows-7', label: 'Windows 7' },
        ];
        const latestOf = (familyId) => windowsData?.products?.find((product) => product.family === familyId)?.version ?? '';

        const windowsItems = [
            ...families.map((family) => item({ href: `index.html?family=${family.id}`, name: family.label, version: latestOf(family.id) })),
            item({ href: 'office.html', name: 'Office', version: 'LTSC 2024' }),
            ...byPlatform('windows').map(isoItem),
        ];

        const linux = byPlatform('linux');
        const vmware = byPlatform('vmware');
        const vmwareGroup = (group, label) => {
            const entries = vmware.filter((product) => product.group === group);
            return entries.length ? `<p class="mega-group">${escapeHtml(label)}</p><ul>${entries.map(isoItem).join('')}</ul>` : '';
        };

        menu.innerHTML = `
            ${column('windows', 'Windows', windowsItems.length, 'products', `<ul>${windowsItems.join('')}</ul>`)}
            ${column('linux', 'Linux', linux.length, 'distributions', `<ul>${linux.map(isoItem).join('')}</ul>`)}
            ${column('vmware', 'VMware', vmware.length, 'products', vmwareGroup('desktop', 'Desktop hypervisors') + vmwareGroup('server', 'Servers'))}
            <div class="mega-more"><a href="chocolatey.html">Chocolatey</a><a href="activation.html">Activation</a></div>
            <div class="mega-foot">
                <span class="dot" aria-hidden="true"></span>
                <span class="mega-note">Links go to each vendor's own servers or the mirror nearest you, checked daily.</span>
                <a href="iso.html">Browse all ISOs</a>
            </div>`;
    }

    async function load(url) {
        try {
            const response = await fetch(url, { cache: 'no-cache' });
            return response.ok ? await response.json() : null;
        } catch {
            return null;
        }
    }

    let rendered = false;
    async function fill() {
        if (rendered) return;
        rendered = true;
        const [windowsData, isoData] = await Promise.all([load('data/products.json'), load('data/iso.json')]);
        render(windowsData, isoData);
    }

    menu.addEventListener('toggle', (event) => {
        const open = event.newState === 'open';
        triggers().forEach((button) => button.setAttribute('aria-expanded', String(open)));
        if (open) fill();
    });

    // Narrow layout: platform headings are accordion buttons, one open at a time.
    menu.addEventListener('click', (event) => {
        const head = event.target.closest('.mega-head');
        if (!head || !narrow.matches) return;
        menu.querySelectorAll('.mega-head').forEach((other) => {
            other.setAttribute('aria-expanded', String(other === head && head.getAttribute('aria-expanded') !== 'true'));
        });
    });

    narrow.addEventListener('change', () => {
        menu.querySelectorAll('.mega-head').forEach((head) => {
            head.setAttribute('aria-expanded', String(!narrow.matches || head.id === 'mega-linux'));
            head.tabIndex = narrow.matches ? 0 : -1;
        });
    });

    // Fetch ahead of the first open so the menu appears filled.
    const warm = () => fill();
    if ('requestIdleCallback' in window) window.requestIdleCallback(warm, { timeout: 2500 });
    else window.setTimeout(warm, 1200);

    // Debug/preview hook: ?menu=open shows the menu on load.
    if (here.searchParams.get('menu') === 'open') {
        fill().then(() => menu.showPopover?.());
    }
})();
