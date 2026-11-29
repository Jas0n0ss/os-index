#!/usr/bin/env node
/**
 * Writes the shared site header (brand, ISO download menu, page links, language
 * and theme toggles) into every page, so the pages stay plain static HTML with
 * no build step but never drift apart.
 *
 *   node tools/sync-header.mjs          rewrite the headers in place
 *   node tools/sync-header.mjs --check  fail when a page's header is out of date (CI)
 */

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = process.argv.includes('--check');

/** Page file → the nav entry it should mark as current. */
const PAGES = {
    'index.html': 'iso',
    'iso.html': 'iso',
    'chocolatey.html': 'chocolatey',
    'office.html': 'office',
    'activation.html': 'activation',
};

const MARK = '<svg class="brand-mark" aria-hidden="true" focusable="false" viewBox="0 0 20 20"><rect x="2.5" y="2.5" width="6" height="6" rx="1.6" fill="currentColor"/><rect x="11.5" y="2.5" width="6" height="6" rx="1.6" fill="currentColor"/><rect x="2.5" y="11.5" width="6" height="6" rx="1.6" fill="currentColor"/><rect x="11.5" y="11.5" width="6" height="6" rx="1.6" fill="currentColor" opacity=".4"/></svg>';
const GITHUB = '<svg class="icon" aria-hidden="true" focusable="false" viewBox="0 0 20 20"><path d="M10 1.8a8.3 8.3 0 0 0-2.6 16.2c.4.1.6-.2.6-.4v-1.5c-2.3.5-2.8-1.1-2.8-1.1-.4-1-.9-1.2-.9-1.2-.8-.5 0-.5 0-.5.8 0 1.3.9 1.3.9.8 1.3 2 .9 2.5.7 0-.6.3-1 .6-1.2-1.9-.2-3.8-1-3.8-4.2 0-.9.3-1.7.8-2.3 0-.2-.3-1.1.1-2.3 0 0 .7-.2 2.3.9a8 8 0 0 1 4.2 0c1.6-1.1 2.3-.9 2.3-.9.4 1.2.1 2.1.1 2.3.5.6.8 1.4.8 2.3 0 3.2-2 4-3.9 4.2.3.3.6.8.6 1.6v2.4c0 .2.2.5.6.4A8.3 8.3 0 0 0 10 1.8Z" fill="currentColor"/></svg>';
const SUN = '<svg class="icon theme-icon-light" aria-hidden="true" focusable="false" viewBox="0 0 20 20"><circle cx="10" cy="10" r="3.4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 2v1.8M10 16.2V18M18 10h-1.8M3.8 10H2M15.7 4.3l-1.3 1.3M5.6 14.4l-1.3 1.3M15.7 15.7l-1.3-1.3M5.6 5.6 4.3 4.3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
const MOON = '<svg class="icon theme-icon-dark" aria-hidden="true" focusable="false" viewBox="0 0 20 20"><path d="M16.2 12.3A6.6 6.6 0 0 1 7.7 3.8a6.6 6.6 0 1 0 8.5 8.5Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
const CHEVRON = '<svg class="chev" aria-hidden="true" focusable="false" viewBox="0 0 10 10"><path d="m2 3.5 3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';

function header(current) {
    const link = (key, href, label) =>
        `<a class="nav-link nav-secondary" href="${href}"${current === key ? ' aria-current="page"' : ''}>${label}</a>`;
    return `<header class="site-header">
        <div class="shell header-inner">
            <a class="brand" href="index.html" aria-label="iso.404x.io — home">
                ${MARK}
                <span class="brand-word">iso<span class="brand-dim">.404x.io</span></span>
            </a>

            <nav class="header-nav" aria-label="Primary">
                <button class="nav-link iso-trigger" type="button" popovertarget="iso-menu" aria-expanded="false" aria-controls="iso-menu"${current === 'iso' ? ' data-current="true"' : ''}>ISO downloads ${CHEVRON}</button>
                <div class="mega" id="iso-menu" popover="auto">
                    <p class="mega-fallback"><a href="index.html">Windows</a><a href="iso.html#linux">Linux</a><a href="iso.html#vmware">VMware</a></p>
                </div>
                ${link('chocolatey', 'chocolatey.html', 'Chocolatey')}
                ${link('office', 'office.html', 'Office')}
                ${link('activation', 'activation.html', 'Activation')}
                <a class="nav-link" href="https://github.com/Jas0n0ss/msdl" target="_blank" rel="noreferrer noopener" aria-label="Source on GitHub">
                    ${GITHUB}
                    <span class="nav-link-text">Source</span>
                </a>
                <button class="nav-link lang-toggle" type="button" data-lang-toggle aria-label="切换到中文">中文</button>
                <button class="theme-toggle" id="theme-toggle" data-theme-toggle type="button" aria-label="Switch to dark appearance">
                    ${SUN}
                    ${MOON}
                </button>
            </nav>
        </div>
    </header>`;
}

let stale = 0;
for (const [file, current] of Object.entries(PAGES)) {
    const target = path.join(ROOT, file);
    const source = await readFile(target, 'utf8');
    let next = source.replace(/<header class="site-header">[\s\S]*?<\/header>/, header(current));
    if (!next.includes('src="js/nav.js"')) {
        next = next.replace(/(<script defer src="js\/i18n\.js"><\/script>)/, '$1\n    <script defer src="js/nav.js"></script>');
    }
    if (next === source) continue;
    stale += 1;
    if (CHECK) console.error(`${file}: header is out of date — run node tools/sync-header.mjs`);
    else {
        await writeFile(target, next);
        console.log(`${file}: header updated`);
    }
}

if (CHECK && stale > 0) process.exit(1);
if (CHECK) console.log(`headers in sync across ${Object.keys(PAGES).length} pages`);
