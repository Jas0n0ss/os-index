/* Shared chrome for every page: the accent (MATRIX_GREEN / AMBER_CRT) and
   light/dark switches, visitor location for mirror choice, and the telemetry
   footer (FPS, viewport, build, uptime). Exposes window.isoUi for page scripts. */
(() => {
    'use strict';

    // Site identity comes from the page (written by tools/sync-header.mjs from site.config.json).
    const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.getAttribute('content');
    window.isoSite = { name: meta('site-name') ?? window.location.host, origin: meta('site-origin') ?? window.location.origin };

    const ACCENT_KEY = 'iso-accent';
    const THEME_KEY = 'iso-theme';
    const root = document.documentElement;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const $$ = (selector) => [...document.querySelectorAll(selector)];
    const remember = (key, value) => {
        try {
            localStorage.setItem(key, value);
        } catch {
            /* storage blocked */
        }
    };

    /* ---------------------------------------------------- accent and theme */

    function setAccent(name, persist = true) {
        const accent = name === 'amber' ? 'amber' : 'green';
        root.dataset.accent = accent;
        $$('[data-accent-toggle]').forEach((button) => {
            const label = accent === 'amber' ? 'AMBER_CRT' : 'MATRIX_GREEN';
            button.setAttribute('aria-label', `Accent colour: ${label}`);
            button.title = `${label} → ${accent === 'amber' ? 'MATRIX_GREEN' : 'AMBER_CRT'}`;
        });
        if (persist) remember(ACCENT_KEY, accent);
        document.dispatchEvent(new CustomEvent('iso:accent', { detail: { accent } }));
    }

    function setTheme(name, persist = true) {
        const theme = name === 'light' ? 'light' : 'dark';
        root.dataset.theme = theme;
        $$('[data-theme-toggle]').forEach((button) => {
            button.setAttribute('aria-label', theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode');
        });
        document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f7f7f5' : '#09090b');
        if (persist) remember(THEME_KEY, theme);
        // Canvas drawings read the palette when they paint; let them repaint.
        document.dispatchEvent(new CustomEvent('iso:accent', { detail: { accent: root.dataset.accent, theme } }));
    }

    document.addEventListener('click', (event) => {
        if (event.target.closest('[data-accent-toggle]')) setAccent(root.dataset.accent === 'amber' ? 'green' : 'amber');
        if (event.target.closest('[data-theme-toggle]')) setTheme(root.dataset.theme === 'light' ? 'dark' : 'light');
    });

    /* ------------------------------------------------------------ location */

    const REGION = {};
    const assign = (region, codes) => codes.split(' ').forEach((code) => { REGION[code] = region; });
    assign('cn', 'CN');
    assign('asia', 'HK MO TW JP KR KP SG MY TH VN ID PH IN BD PK LK NP MM KH LA MN BN BT MV KZ KG UZ TJ TM AF');
    assign('oceania', 'AU NZ PG FJ NC PF WS TO VU SB GU');
    assign('americas', 'US CA MX GT BZ SV HN NI CR PA CU DO HT JM PR BS BB TT CO VE EC PE BO CL AR UY PY BR GY SR');
    const regionFor = (country) => REGION[country] ?? (country ? 'europe' : null);
    const REGION_LABEL = { cn: 'CN_MAINLAND', asia: 'ASIA', oceania: 'OCEANIA', europe: 'EUROPE', americas: 'AMERICAS' };

    function fromTimezone() {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
        if (/Shanghai|Chongqing|Harbin|Urumqi/.test(tz)) return { country: 'CN', region: 'cn', tz, source: 'timezone' };
        const area = { Asia: 'asia', Australia: 'oceania', Pacific: 'oceania', Europe: 'europe', Africa: 'europe', America: 'americas' }[tz.split('/')[0]];
        return { country: null, region: area ?? null, tz, source: 'timezone' };
    }

    /** One request gives both readouts: Cloudflare's trace endpoint answers with the visitor's country. */
    const location = (async () => {
        const fallback = fromTimezone();
        const started = performance.now();
        let latency = null;
        let result = fallback;
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 2500);
            const response = await fetch('/cdn-cgi/trace', { cache: 'no-store', signal: controller.signal });
            clearTimeout(timer);
            latency = Math.round(performance.now() - started);
            if (response.ok) {
                const country = (await response.text()).match(/^loc=([A-Z]{2})$/m)?.[1];
                if (country && country !== 'XX' && country !== 'T1') result = { country, region: regionFor(country), tz: fallback.tz, source: 'network' };
            }
        } catch {
            /* not behind Cloudflare (local preview) or blocked */
        }
        return { ...result, latency };
    })();

    /* ----------------------------------------------------------- telemetry */

    function telemetry() {
        const fps = $$('[data-tele-fps]');
        const viewport = $$('[data-tele-viewport]');
        const uptime = $$('[data-tele-uptime]');
        $$('[data-tele-build]').forEach((el) => {
            if (el.textContent.includes('__BUILD__')) el.textContent = 'v2.0 [build dev]';
        });

        const showViewport = () => viewport.forEach((el) => {
            el.textContent = `${innerWidth}×${innerHeight}@${(devicePixelRatio || 1).toFixed(1)}x`;
        });
        showViewport();
        addEventListener('resize', showViewport, { passive: true });

        if (fps.length && !reduced) {
            let frames = 0;
            let since = performance.now();
            const tick = (now) => {
                frames += 1;
                if (now - since >= 500) {
                    const value = String(Math.round((frames * 1000) / (now - since))).padStart(3, '0');
                    fps.forEach((el) => { el.textContent = value; });
                    frames = 0;
                    since = now;
                }
                requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        } else {
            fps.forEach((el) => { el.textContent = 'OFF'; });
        }

        const started = Date.now();
        setInterval(() => {
            const seconds = Math.floor((Date.now() - started) / 1000);
            const value = [seconds / 3600, (seconds / 60) % 60, seconds % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
            uptime.forEach((el) => { el.textContent = value; });
        }, 1000);
    }

    /* ----------------------------------------------------------------- boot */

    let storedAccent = 'green';
    let storedTheme = null;
    try {
        storedAccent = localStorage.getItem(ACCENT_KEY) ?? 'green';
        storedTheme = localStorage.getItem(THEME_KEY);
    } catch {
        /* storage blocked */
    }
    setAccent(storedAccent, false);
    // Without a saved choice, follow the system setting (and keep following it).
    const prefersLight = window.matchMedia('(prefers-color-scheme: light)');
    setTheme(storedTheme ?? (prefersLight.matches ? 'light' : 'dark'), false);
    prefersLight.addEventListener('change', (event) => {
        try {
            if (localStorage.getItem(THEME_KEY)) return;
        } catch {
            /* storage blocked */
        }
        setTheme(event.matches ? 'light' : 'dark', false);
    });

    // The chrome is static HTML, so it is already parsed when this deferred script runs.
    telemetry();

    window.isoUi = { setAccent, setTheme, location, regionFor, REGION_LABEL };

    /* ------------------------------------------------------ offline cache */
    // Served over HTTPS (or localhost), the site installs as an app and keeps working offline.
    if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost')) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/sw.js').catch(() => { /* blocked or unsupported: the site works without it */ });
        });
    }
})();
