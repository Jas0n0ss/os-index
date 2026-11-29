/* Shared chrome for every page: the accent switch (MATRIX_GREEN / AMBER_CRT),
   the status-bar readout (latency, region) and the telemetry footer (FPS,
   viewport, build, uptime). Exposes window.isoUi for page scripts. */
(() => {
    'use strict';

    const ACCENT_KEY = 'iso-accent';
    const root = document.documentElement;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const $$ = (selector) => [...document.querySelectorAll(selector)];

    /* ------------------------------------------------------------- accent */

    function setAccent(name, persist = true) {
        const accent = name === 'amber' ? 'amber' : 'green';
        root.dataset.accent = accent;
        $$('[data-accent-set]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.accentSet === accent)));
        if (persist) {
            try {
                localStorage.setItem(ACCENT_KEY, accent);
            } catch {
                /* storage blocked */
            }
        }
        document.dispatchEvent(new CustomEvent('iso:accent', { detail: { accent } }));
    }

    document.addEventListener('click', (event) => {
        const button = event.target.closest('[data-accent-set]');
        if (button) setAccent(button.dataset.accentSet);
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
        $$('[data-sys-latency]').forEach((el) => { el.textContent = latency === null ? 'LOCAL' : `${latency}ms`; });
        $$('[data-sys-region]').forEach((el) => { el.textContent = result.region ? `${REGION_LABEL[result.region]}${result.country ? `/${result.country}` : ''}` : 'UNKNOWN'; });
        return result;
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

    let stored = 'green';
    try {
        stored = localStorage.getItem(ACCENT_KEY) ?? 'green';
    } catch {
        /* storage blocked */
    }
    setAccent(stored, false);

    // The chrome is static HTML, so it is already parsed when this deferred script runs.
    telemetry();

    window.isoUi = { setAccent, location, regionFor, REGION_LABEL };

    /* ------------------------------------------------------ offline cache */
    // Served over HTTPS (or localhost), the site installs as an app and keeps working offline.
    if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost')) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/sw.js').catch(() => { /* blocked or unsupported: the site works without it */ });
        });
    }
})();
