/* ==========================================================================
   Home hub (index.html)
   Mirror-ring instrument, catalogue bento and the web terminal, all fed from
   data/iso.json and data/products.json. Accent, telemetry and the status bar
   live in ui.js; location lookup is shared through window.isoUi.
   ========================================================================== */

(() => {
    'use strict';

    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
    const esc = (value) =>
        String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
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
                name: product.shortName ?? product.name,
                vendor: product.vendor,
                gated: Boolean(product.gated),
                cn: product.tag === 'cn',
                versions: product.versions.map((version) => version.label + (version.lts ? ' LTS' : '')),
                files: product.versions.reduce((count, version) => count + (version.files ?? []).length, 0),
                mirrored: (product.versions[0].mirrors ?? []).length,
            })),
            mirrors: iso.mirrors ?? [],
        };
    }

    const productHref = (id) => `iso.html?id=${encodeURIComponent(id)}`;
    const nearestMirror = () =>
        data.mirrors.find((mirror) => where.country && mirror.country === where.country) ??
        data.mirrors.find((mirror) => mirror.region === where.region) ??
        null;

    /* --------------------------------------------------------------- render */

    const chips = (product) =>
        (product.gated ? '<span class="chip warn">SIGN-IN</span>' : '') + (product.cn ? '<span class="chip cn">CN</span>' : '');
    const row = (href, name, version, logo) =>
        `<li><a class="bc-row" href="${esc(href)}"><span>${(logo && window.isoLogoFor?.(logo, 'mega-logo')) || (logo ? '<span class="mega-logo mega-logo-empty" aria-hidden="true"></span>' : '')}${name}</span><span class="v">${esc(version)}</span></a></li>`;

    function render() {
        const products = data.products;
        const linux = products.filter((product) => product.platform === 'linux');
        const virt = products.filter((product) => product.platform === 'virt');
        const sql = products.filter((product) => product.platform === 'windows');

        $('#win-rows').innerHTML = [
            ...data.windows.map((entry) => row(entry.href, esc(entry.name), entry.versions[0] ?? '', entry.id)),
            ...sql.map((product) => row(productHref(product.id), esc(product.name), product.versions[0], product.id)),
            row('office.html', 'Office', 'LTSC 2024', 'office'),
        ].join('');
        $('#lin-rows').innerHTML = linux.map((product) => row(productHref(product.id), esc(product.name) + chips(product), product.versions[0], product.id)).join('');
        $('#vm-rows').innerHTML = virt.map((product) => row(productHref(product.id), esc(product.name) + chips(product), product.versions[0], product.id)).join('');

        $('#matrix tbody').innerHTML = linux
            .map((product) => `<tr><td><a href="${esc(productHref(product.id))}">${esc(product.name)}</a></td>${[0, 1, 2]
                .map((index) => `<td class="${product.versions[index] ? (index === 0 ? 'n0' : '') : 'na'}">${esc(product.versions[index] ?? '—')}</td>`)
                .join('')}<td class="opt dim">${esc(product.vendor)}</td></tr>`)
            .join('');

        $('#lin-files').textContent = String(linux.reduce((count, product) => count + product.files, 0));
        $('#lin-mir').textContent = `${linux.filter((product) => product.mirrored > 0).length}/${linux.length}`;
        const images = products.reduce((count, product) => count + product.files, 0) + data.windows.reduce((count, entry) => count + entry.versions.length, 0);
        $('#m-images').textContent = String(images);
        $('#m-mirrors').textContent = String(data.mirrors.length + 1);
        $('#mir-count').textContent = String(data.mirrors.length).padStart(2, '0');
        const updated = new Date(data.updated).toISOString();
        $('#sync-line').textContent = `SNAPSHOT // ${updated.slice(0, 10)} ${updated.slice(11, 16)} UTC`;
        renderMirrors();
    }

    function renderMirrors() {
        const counts = Object.fromEntries(REGIONS.map((region) => [region, data.mirrors.filter((mirror) => mirror.region === region).length]));
        const max = Math.max(1, ...Object.values(counts));
        $('#mir-bars').innerHTML = REGIONS.map((region) => `
            <div class="bar${region === where.region ? ' you' : ''}">
                <span>${REGION_LABEL[region]}</span>
                <span class="track"><span class="fill" data-w="${counts[region] / max}"></span></span>
                <span class="n">${counts[region]}</span>
            </div>`).join('');
        requestAnimationFrame(() => $$('#mir-bars .fill').forEach((fill) => fill.style.setProperty('--w', fill.dataset.w)));

        const near = nearestMirror();
        const up = data.mirrors.filter((mirror) => mirror.health?.ok !== false).length;
        const health = `<span class="${up === data.mirrors.length ? 'acc' : 'warn'}">UP ${up}/${data.mirrors.length}</span> // `;
        $('#mir-you').innerHTML = health + (where.region
            ? `YOU → <span class="cy">${esc(REGION_LABEL[where.region])}</span>${near ? ` // LOCK <span class="hi">${esc(near.label)}</span>` : ' // VENDOR ORIGIN'}`
            : 'REGION UNKNOWN // VENDOR ORIGIN');
        $('#hud-near').textContent = `LOCK → ${near ? near.label.toUpperCase() : 'VENDOR ORIGIN'}`;
        scope.setNear(near);
    }

    /* ------------------------------------------------------------- scramble */

    function scramble(element, delay) {
        const final = element.dataset.scramble;
        if (reduced) return;
        const glyphs = '!<>-_\\/[]{}=+*^?#01ABCDEFX';
        const queue = [...final].map((ch, index) => ({
            ch,
            start: Math.floor(Math.random() * 14) + index * 2,
            end: Math.floor(Math.random() * 14) + 22 + index * 2,
        }));
        let frame = -Math.round(delay / 16);
        const tick = () => {
            let done = 0;
            element.innerHTML = queue
                .map((c) => {
                    if (frame >= c.end) {
                        done += 1;
                        return esc(c.ch);
                    }
                    if (frame >= c.start && c.ch !== ' ') return `<span class="dim">${esc(glyphs[(Math.random() * glyphs.length) | 0])}</span>`;
                    return esc(c.ch);
                })
                .join('');
            frame += 1;
            if (done < queue.length) requestAnimationFrame(tick);
        };
        tick();
        // Animation frames can be throttled in background tabs; never leave the headline scrambled.
        setTimeout(() => {
            element.textContent = final;
            frame = 1e6;
        }, 2600 + delay);
    }

    /* ------------------------------------------------------ the mirror ring */

    const scope = (() => {
        const canvas = $('#scope');
        const ctx = canvas.getContext('2d');
        const cyan = '0, 240, 255';
        let w = 0;
        let h = 0;
        let rx = -0.95;
        let ry = 0;
        let tx = 0;
        let ty = 0;
        let t = 0;
        let mx = 0;
        let my = 0;
        let near = null;
        let nodes = [];
        let raf = 0;
        let last = 0;
        const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb').trim() || '0, 255, 102';

        function resize() {
            const rect = canvas.getBoundingClientRect();
            const dpr = Math.min(devicePixelRatio || 1, 2);
            w = rect.width;
            h = rect.height;
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }

        function project([x, y, z]) {
            const cy = Math.cos(ry);
            const sy = Math.sin(ry);
            const cx = Math.cos(rx + ty);
            const sx = Math.sin(rx + ty);
            let X = x * cy - z * sy;
            let Z = x * sy + z * cy;
            const Y = y * cx - Z * sx;
            Z = y * sx + Z * cx;
            X += tx * 0.4;
            const f = 3.2 / (3.2 + Z);
            const s = Math.min(w, h) * 0.34;
            return [w / 2 + X * s * f, h / 2 + Y * s * f, Z, f];
        }

        const ring = (r, y = 0, segments = 96) =>
            Array.from({ length: segments + 1 }, (_, i) => {
                const a = (i / segments) * Math.PI * 2;
                return [Math.cos(a) * r, y, Math.sin(a) * r];
            });

        function line(points, rgb, alpha, width = 1) {
            ctx.beginPath();
            points.forEach((point, index) => {
                const [X, Y] = project(point);
                if (index) ctx.lineTo(X, Y);
                else ctx.moveTo(X, Y);
            });
            ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
            ctx.lineWidth = width;
            ctx.stroke();
        }

        function draw() {
            if (!w) return;
            const acc = accent();
            ctx.clearRect(0, 0, w, h);
            for (let i = 0; i <= 9; i += 1) {
                const r = 0.18 + (i / 9) * 0.82;
                line(ring(r), acc, i === 9 ? 0.85 : 0.16 + r * 0.18, i === 9 ? 1.4 : 1);
            }
            line(ring(0.14), acc, 0.9, 1.2);
            line(ring(0.14, -0.06), acc, 0.35);
            for (let i = 0; i < 24; i += 1) {
                const a = (i / 24) * Math.PI * 2;
                line([[Math.cos(a) * 0.18, 0, Math.sin(a) * 0.18], [Math.cos(a), 0, Math.sin(a)]], acc, 0.07);
            }
            const sweep = t * 0.9;
            line([[0, 0, 0], [Math.cos(sweep) * 1.18, 0, Math.sin(sweep) * 1.18]], cyan, 0.35);

            const b = 1.28;
            const yb = 0.42;
            line([[-b, yb, -b], [b, yb, -b], [b, yb, b], [-b, yb, b], [-b, yb, -b]], acc, 0.22);
            for (let i = -4; i <= 4; i += 1) {
                const k = (i / 4) * b;
                line([[k, yb, -b], [k, yb, b]], acc, 0.06);
                line([[-b, yb, k], [b, yb, k]], acc, 0.06);
            }
            [[-b, -b], [b, -b], [b, b], [-b, b]].forEach(([x, z]) => line([[x, yb, z], [x, yb - 0.14, z]], acc, 0.3));

            ctx.font = '10px "JetBrains Mono", monospace';
            const [ox, oy] = project([0, -0.28, 0]);
            nodes.forEach(({ mirror, angle }) => {
                const [X, Y, Z, f] = project([Math.cos(angle), 0, Math.sin(angle)]);
                const isNear = near && near.id === mirror.id;
                const size = isNear ? 3 + Math.sin(t * 4) * 1.5 : 2;
                ctx.fillStyle = `rgba(${isNear ? cyan : acc}, ${isNear ? 1 : 0.5 + f * 0.25})`;
                ctx.fillRect(X - size, Y - size, size * 2, size * 2);
                if (isNear) {
                    ctx.beginPath();
                    ctx.moveTo(ox, oy);
                    ctx.lineTo(X, Y);
                    ctx.setLineDash([4, 4]);
                    ctx.strokeStyle = `rgba(${cyan}, 0.9)`;
                    ctx.lineWidth = 1;
                    ctx.stroke();
                    ctx.setLineDash([]);
                    ctx.strokeRect(X - 9, Y - 9, 18, 18);
                    ctx.fillStyle = `rgba(${cyan}, 1)`;
                    ctx.fillText(mirror.label.toUpperCase(), X + 14, Y - 10);
                } else if (Z < -0.2 && w > 440) {
                    ctx.fillStyle = 'rgba(161, 161, 170, 0.55)';
                    ctx.fillText(mirror.id.toUpperCase(), X + 6, Y - 6);
                }
            });
            ctx.fillStyle = `rgba(${acc}, 1)`;
            ctx.fillRect(ox - 2, oy - 2, 4, 4);
            line([[0, 0, 0], [0, -0.28, 0]], acc, 0.6);
            const deg = (value) => (((value * 57.3) % 360) + 360) % 360;
            $('#hud-rot').textContent = `RX ${deg(rx + ty).toFixed(1).padStart(5, '0')}° RY ${deg(ry).toFixed(1).padStart(5, '0')}°`;
        }

        function loop(now) {
            const dt = Math.min(0.05, (now - last) / 1000 || 0);
            last = now;
            t += dt;
            ry += dt * 0.18;
            tx += (mx - tx) * 0.06;
            ty += (my - ty) * 0.06;
            draw();
            raf = requestAnimationFrame(loop);
        }

        function start() {
            resize();
            if (reduced) {
                draw();
                return;
            }
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(loop);
        }

        addEventListener('resize', () => {
            resize();
            draw();
        });
        addEventListener('pointermove', (event) => {
            mx = (event.clientX / innerWidth - 0.5) * 0.5;
            my = (event.clientY / innerHeight - 0.5) * 0.35;
        }, { passive: true });
        document.addEventListener('iso:accent', draw);
        new IntersectionObserver(([entry]) => {
            if (reduced) return;
            if (entry.isIntersecting) start();
            else cancelAnimationFrame(raf);
        }).observe(canvas);

        return {
            start,
            setNodes(mirrors) {
                nodes = mirrors.map((mirror, index) => ({ mirror, angle: (index / mirrors.length) * Math.PI * 2 }));
                $('#hud-nodes').textContent = `NODES ${String(nodes.length).padStart(2, '0')}`;
            },
            setNear(mirror) {
                near = mirror;
                draw();
            },
        };
    })();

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
    const PLATFORMS = ['linux', 'microsoft', 'virt', 'tools'];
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
                print(`${esc(SITE_NAME)} — an unofficial index of official OS images.\nWindows via Microsoft\'s own download service; Linux read from each vendor\'s\ndownload tree daily; VMware and RHEL link to the vendor portal.\nEvery product keeps its latest three releases (N, N-1, N-2).`);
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
                print(`<span class="ok">theme → ${name === 'amber' ? 'AMBER_CRT' : 'MATRIX_GREEN'}</span>`);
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

    /* ------------------------------------------------------------- bento fx */

    function decorate() {
        $$('.bcard').forEach((card) => {
            ['-5px', 'calc(100% - 4px)'].forEach((top) =>
                ['-5px', 'calc(100% - 4px)'].forEach((left) => {
                    const mark = document.createElement('i');
                    mark.className = 'hud-x';
                    mark.setAttribute('aria-hidden', 'true');
                    mark.style.top = top;
                    mark.style.left = left;
                    card.appendChild(mark);
                }));
        });
    }

    /* ----------------------------------------------------------------- boot */

    async function boot() {
        $$('[data-scramble]').forEach((element, index) => scramble(element, 120 + index * 260));
        decorate();
        print(`<span class="acc">${esc(SITE_NAME)}</span> terminal v2.0 — type <span class="acc">help</span> to begin.`);
        try {
            const [iso, win] = await Promise.all([
                fetch('data/iso.json', { cache: 'no-cache' }).then((response) => response.json()),
                fetch('data/products.json', { cache: 'no-cache' }).then((response) => response.json()).catch(() => null),
            ]);
            raw = iso;
            data = shape(iso, win);
            where = (await window.isoUi?.location) ?? where;
            scope.setNodes(data.mirrors);
            render();
            scope.start();
            print(`<span class="dim">last sync ${esc(new Date(data.updated).toISOString().slice(0, 16).replace('T', ' '))} UTC // ${data.mirrors.length} mirrors online</span>`);
        } catch (error) {
            print(`catalogue unavailable: ${esc(error.message)}`, 'err');
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
})();
