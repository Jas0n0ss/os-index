/* ⌘K / Ctrl+K command palette, on every page.
   Searches every product and release (data/iso.json, data/products.json), the
   Windows tools and a few actions, and jumps there. Built on a native <dialog>,
   so focus trapping, Esc and the backdrop come from the browser. */
(() => {
    'use strict';

    const tr = (text) => window.msdlI18n?.translate(text) ?? text;
    const escapeHtml = (value) =>
        String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

    let items = null;
    let results = [];
    let active = 0;
    let dialog = null;

    async function loadItems() {
        if (items) return items;
        const load = (url) => fetch(url, { cache: 'no-cache' }).then((response) => (response.ok ? response.json() : null)).catch(() => null);
        const [iso, windows] = await Promise.all([load('data/iso.json'), load('data/products.json')]);
        const list = [];
        const platformLabel = { linux: 'Linux', windows: 'Microsoft', database: 'Database', virt: 'Virtualisation', router: 'Router', tools: 'Tools' };

        for (const product of iso?.products ?? []) {
            const latest = product.versions[0];
            list.push({
                group: platformLabel[product.platform],
                logo: product.id,
                title: product.name,
                hint: latest ? `${latest.label}${latest.lts ? ' LTS' : ''}` : '',
                href: `iso.html?id=${encodeURIComponent(product.id)}`,
                keys: `${product.name} ${product.shortName ?? ''} ${product.vendor} ${product.platform}`,
            });
            product.versions.slice(1).forEach((version) => list.push({
                group: platformLabel[product.platform],
                logo: product.id,
                title: `${product.shortName ?? product.name} ${version.label}`,
                hint: version.supported === false ? 'EOL' : version.lts ? 'LTS' : '',
                href: `iso.html?id=${encodeURIComponent(product.id)}&v=${encodeURIComponent(version.id)}`,
                keys: `${product.name} ${product.shortName ?? ''} ${version.label}`,
            }));
        }
        const latestByFamily = new Map();
        (windows?.products ?? []).forEach((product) => { if (!latestByFamily.has(product.family)) latestByFamily.set(product.family, product.version); });
        for (const family of windows?.families ?? []) {
            list.push({
                group: 'Microsoft',
                logo: family.id,
                title: family.label,
                hint: latestByFamily.get(family.id) ?? '',
                href: (() => {
                    const product = (windows?.products ?? []).find((entry) => entry.family === family.id && entry.arch !== 'arm64');
                    return product ? `windows.html#${encodeURIComponent(product.id)}` : `windows.html?family=${family.id}`;
                })(),
                keys: `${family.label} windows microsoft`,
            });
        }
        list.push(
            { group: 'Microsoft', logo: 'office', title: 'Office', hint: 'LTSC 2024', href: 'office.html', keys: 'office word excel microsoft' },
            { group: 'Microsoft', title: 'Build a Windows ISO (UUP dump)', hint: 'guide', href: 'uup.html', keys: 'uup dump build iso create image' },
            { group: 'Microsoft', logo: 'chocolatey', title: 'Chocolatey', hint: 'post-install', href: 'chocolatey.html', keys: 'chocolatey choco packages software' },
            { group: 'Microsoft', logo: 'activation', title: 'Activation', hint: 'MAS', href: 'activation.html', keys: 'activation activate mas kms hwid' },
            { group: 'Actions', title: 'Open the terminal', hint: '$', href: 'index.html#console', keys: 'terminal console shell cli' },
            { group: 'Toolbox', title: 'Virtual machine builder (ESXi, PVE, Workstation, VirtualBox)', hint: 'tool', href: 'vm-builder.html', keys: 'vm virtual machine esxi pve proxmox workstation virtualbox' },
            { group: 'Toolbox', title: 'Unattended Windows install (autounattend.xml)', hint: 'tool', href: 'unattend.html', keys: 'autounattend unattend answer file tpm bypass local account' },
            { group: 'Toolbox', title: 'Post-install commands (winget, apt, dnf…)', hint: 'tool', href: 'postinstall.html', keys: 'winget apt dnf pacman zypper post install software' },
            { group: 'Toolbox', title: 'JSON API', hint: 'api', href: 'api.html', keys: 'api json automation' },
            { group: 'Actions', title: 'Support timeline', hint: 'EOL', href: 'iso.html#support', keys: 'support timeline eol end of life' },
            { group: 'Actions', title: 'Subscribe to new releases (Atom feed)', hint: 'RSS', href: 'feed.xml', keys: 'rss atom feed subscribe new releases' },
            { group: 'Actions', title: 'Switch accent: Green / Amber', hint: 'theme', action: 'accent', keys: 'theme accent color green amber' },
        );
        items = list;
        return items;
    }

    function score(item, query) {
        if (!query) return 1;
        const haystack = `${item.title} ${item.keys} ${item.hint}`.toLowerCase();
        const words = query.toLowerCase().split(/\s+/).filter(Boolean);
        if (!words.every((word) => haystack.includes(word))) return 0;
        const title = item.title.toLowerCase();
        return title.startsWith(words[0]) ? 3 : title.includes(words[0]) ? 2 : 1;
    }

    function render(query) {
        const list = dialog.querySelector('.pal-list');
        results = (items ?? [])
            .map((item, index) => ({ item, index, score: score(item, query) }))
            .filter((entry) => entry.score > 0)
            .sort((a, b) => b.score - a.score || a.index - b.index)
            .slice(0, 40)
            .map((entry) => entry.item);
        active = Math.min(active, Math.max(0, results.length - 1));
        if (!items) {
            list.innerHTML = `<li class="pal-empty">${escapeHtml(tr('Loading the catalogue…'))}</li>`;
            return;
        }
        if (!results.length) {
            list.innerHTML = `<li class="pal-empty">${escapeHtml(tr('Nothing matches'))}</li>`;
            return;
        }
        let lastGroup = '';
        list.innerHTML = results.map((item, index) => {
            const header = item.group !== lastGroup ? `<li class="pal-group" role="presentation">${escapeHtml(tr(item.group))}</li>` : '';
            lastGroup = item.group;
            const mark = (item.logo && window.isoLogoFor?.(item.logo, 'mega-logo')) || '<span class="mega-logo mega-logo-empty" aria-hidden="true"></span>';
            return `${header}<li id="pal-${index}" class="pal-item" role="option" aria-selected="${index === active}" data-index="${index}">
                ${mark}<span class="pal-title">${escapeHtml(item.title)}</span><span class="pal-hint">${escapeHtml(item.hint)}</span></li>`;
        }).join('');
        dialog.querySelector('.pal-input').setAttribute('aria-activedescendant', `pal-${active}`);
        list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    }

    function choose(index) {
        const item = results[index];
        if (!item) return;
        dialog.close();
        if (item.action === 'accent') {
            const next = document.documentElement.dataset.accent === 'amber' ? 'green' : 'amber';
            window.isoUi?.setAccent(next);
            return;
        }
        window.location.href = item.href;
    }

    function build() {
        dialog = document.createElement('dialog');
        dialog.className = 'palette';
        dialog.setAttribute('aria-label', 'Command palette');
        dialog.innerHTML = `
            <div class="pal-bar">
                <span class="pal-prompt" aria-hidden="true">$ goto</span>
                <input class="pal-input" type="text" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list"
                    placeholder="${escapeHtml(tr('Search products, releases and pages'))}" spellcheck="false" autocomplete="off">
                <kbd>esc</kbd>
            </div>
            <ul class="pal-list" id="pal-list" role="listbox"></ul>
            <p class="pal-foot"><kbd>↑</kbd><kbd>↓</kbd> ${escapeHtml(tr('move'))} <kbd>↵</kbd> ${escapeHtml(tr('open'))}</p>`;
        document.body.appendChild(dialog);
        const input = dialog.querySelector('.pal-input');

        input.addEventListener('input', () => {
            active = 0;
            render(input.value);
        });
        input.addEventListener('keydown', (event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                active = (active + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % Math.max(results.length, 1);
                render(input.value);
            } else if (event.key === 'Enter') {
                event.preventDefault();
                choose(active);
            }
        });
        dialog.addEventListener('click', (event) => {
            const option = event.target.closest('[data-index]');
            if (option) choose(Number(option.dataset.index));
            else if (event.target === dialog) dialog.close();
        });
    }

    async function open() {
        if (!dialog) build();
        if (dialog.open) return;
        const input = dialog.querySelector('.pal-input');
        input.value = '';
        active = 0;
        dialog.showModal();
        render('');
        await loadItems();
        render(input.value);
    }

    document.addEventListener('keydown', (event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
            event.preventDefault();
            open();
        }
    });
    document.addEventListener('click', (event) => {
        if (event.target.closest('[data-palette-open]')) open();
    });

    window.isoPalette = { open };
})();
