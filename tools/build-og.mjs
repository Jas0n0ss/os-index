#!/usr/bin/env node
/**
 * Renders the social share cards (1200×630) and the 512 px app icon with
 * headless Chrome — no npm dependencies.
 *
 *   img/og/default.png        the site card
 *   img/og/<id>.png           one card per product, Windows family and tool page
 *   img/icon-512.png          PWA icon
 *
 * Cards carry the product's name, logo and vendor but no version numbers, so
 * they only change when a product is added. Run after editing data/iso.config.json:
 *
 *   node tools/build-og.mjs            (CHROME=/path/to/chrome to override)
 *   node tools/build-og.mjs --missing  only render cards that do not exist yet (CI)
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { site } from './site.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'img', 'og');
const ONLY_MISSING = process.argv.includes('--missing');

const CHROME = [
    process.env.CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
].find((candidate) => candidate && existsSync(candidate));
if (!CHROME) {
    console.error('No Chrome found; set CHROME=/path/to/chrome');
    process.exit(1);
}

const iso = JSON.parse(await readFile(path.join(ROOT, 'data', 'iso.json'), 'utf8'));
const windows = JSON.parse(await readFile(path.join(ROOT, 'data', 'products.json'), 'utf8'));
const logosSource = await readFile(path.join(ROOT, 'js', 'logos.js'), 'utf8');
// js/logos.js maps ids to files in img/logos/ (the vendors' own logos).
const logoBlock = logosSource.match(/window\.isoLogos = \{([\s\S]*?)\};/)[1];
const logos = Object.fromEntries([...logoBlock.matchAll(/'?([\w-]+)'?:\s*'([^']+)'/g)].map((m) => [m[1], m[2]]));
const darkInk = new Set(['kali']);
const logoData = async (file) => {
    const type = file.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
    return `data:${type};base64,${(await readFile(path.join(ROOT, 'img', 'logos', file))).toString('base64')}`;
};
const logoUris = Object.fromEntries(await Promise.all(Object.entries(logos).map(async ([id, file]) => [id, await logoData(file)])));
const alias = { 'windows-11': 'windows', 'windows-10': 'windows', 'windows-server': 'windows', activation: 'windows', workstation: 'vmware', fusion: 'vmware', esxi: 'vmware', vcenter: 'vmware' };
const fontData = async (file) => (await readFile(path.join(ROOT, 'fonts', file))).toString('base64');
const [mono, display] = await Promise.all([fontData('jetbrains-mono-latin.woff2'), fontData('space-grotesk-latin.woff2')]);

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const style = `
@font-face { font-family: M; src: url(data:font/woff2;base64,${mono}) format("woff2"); font-weight: 100 800; }
@font-face { font-family: D; src: url(data:font/woff2;base64,${display}) format("woff2"); font-weight: 300 700; }
* { box-sizing: border-box; margin: 0; }
html, body { width: 1200px; height: 630px; overflow: hidden; }
body { position: relative; background: #09090b; color: #a1a1aa; font-family: M, monospace;
  background-image: radial-gradient(circle at 1px 1px, rgba(250,250,250,.09) 1px, transparent 1.3px),
    linear-gradient(to right, rgba(250,250,250,.03) 1px, transparent 1px), linear-gradient(to bottom, rgba(250,250,250,.03) 1px, transparent 1px);
  background-size: 24px 24px, 96px 96px, 96px 96px; }
.frame { position: absolute; inset: 40px; border: 1px solid #27272a; background: rgba(24,24,27,.55); padding: 56px 64px; display: flex; flex-direction: column; }
.c { position: absolute; width: 22px; height: 22px; border: 0 solid #00ff66; }
.c.a { top: -1px; left: -1px; border-top-width: 3px; border-left-width: 3px; }
.c.b { top: -1px; right: -1px; border-top-width: 3px; border-right-width: 3px; }
.c.c2 { bottom: -1px; left: -1px; border-bottom-width: 3px; border-left-width: 3px; }
.c.d { bottom: -1px; right: -1px; border-bottom-width: 3px; border-right-width: 3px; }
.top { display: flex; justify-content: space-between; font-size: 20px; letter-spacing: .12em; color: #71717a; }
.top b { color: #00ff66; font-weight: 500; }
.row { display: flex; align-items: center; gap: 40px; margin-top: auto; }
.tile { width: 168px; height: 168px; display: grid; place-items: center; flex: none; border: 1px solid rgba(255,255,255,.14); }
.tile svg { width: 58%; height: 58%; fill: #fff; }
.tile span { font: 700 88px D, sans-serif; color: #fff; }
h1 { font: 700 84px/0.95 D, sans-serif; letter-spacing: -.045em; color: #fafafa; text-transform: uppercase; }
.vendor { margin-top: 16px; font-size: 24px; color: #a1a1aa; }
.foot { display: flex; justify-content: space-between; align-items: center; margin-top: auto; padding-top: 26px; border-top: 1px dashed #27272a; font-size: 20px; letter-spacing: .08em; }
.brand { color: #fafafa; font-weight: 700; letter-spacing: 0; font-size: 26px; }
.brand i { color: #00ff66; font-style: normal; }
.tag { color: #00f0ff; }
.big h1 { font-size: 104px; }
.big h1 em { color: #00ff66; font-style: normal; }
`;

function card({ title, vendor, color, logo, monogram, label }) {
    // Official logos sit on a neutral tile; monograms keep the brand colour.
    const key = alias[logo] ?? logo;
    const uri = logoUris[key];
    const mark = uri
        ? `<img src="${uri}" style="width:66%;height:66%;object-fit:contain${darkInk.has(key) ? ';filter:invert(1)' : ''}">`
        : `<span>${esc(monogram ?? title[0])}</span>`;
    if (uri) color = '#18181b';
    return `<!doctype html><meta charset="utf-8"><style>${style}</style>
<div class="frame"><i class="c a"></i><i class="c b"></i><i class="c c2"></i><i class="c d"></i>
  <div class="top"><span>[ ISO_INDEX // <b>${esc(label)}</b> ]</span><span>● ONLINE</span></div>
  <div class="row"><div class="tile" style="background:${esc(color)}">${mark}</div>
    <div><h1>${esc(title)}</h1><p class="vendor">${esc(vendor)}</p></div></div>
  <div class="foot"><span class="brand">${esc(site.name)}<i>_</i></span><span class="tag">LATEST 3 RELEASES · SHA-256 · NEAREST MIRROR</span></div>
</div>`;
}

const siteCard = `<!doctype html><meta charset="utf-8"><style>${style}</style>
<div class="frame big"><i class="c a"></i><i class="c b"></i><i class="c c2"></i><i class="c d"></i>
  <div class="top"><span>[ OFFICIAL IMAGES // VERIFIED DAILY // NEAREST MIRROR ]</span><span>● ONLINE</span></div>
  <div style="margin-top:auto"><h1>Every OS image.<br><em>One index.</em></h1>
  <p class="vendor">Windows · Linux · Virtualisation — the latest three releases of each.</p></div>
  <div class="foot"><span class="brand">${esc(site.name)}<i>_</i></span><span class="tag">UBUNTU · ROCKY · KALI · WINDOWS 11 · ESXI …</span></div>
</div>`;

const iconPage = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:512px;height:512px;background:#09090b}
.g{position:absolute;inset:112px;display:grid;grid-template-columns:1fr 1fr;gap:32px}.g i{background:#00ff66}.g i:last-child{opacity:.35}</style>
<div class="g"><i></i><i></i><i></i><i></i></div>`;

const jobs = [
    { file: path.join(OUT, 'default.png'), html: siteCard, size: '1200,630' },
    { file: path.join(ROOT, 'img', 'icon-512.png'), html: iconPage, size: '512,512' },
];
const platformLabel = { linux: 'LINUX', windows: 'MICROSOFT', virt: 'VIRTUALISATION', tools: 'TOOLS' };
for (const product of iso.products) {
    jobs.push({ file: path.join(OUT, `${product.id}.png`), size: '1200,630', html: card({ title: product.shortName ?? product.name, vendor: product.vendor, color: product.color, logo: product.id, monogram: product.monogram, label: platformLabel[product.platform] }) });
}
for (const family of windows.families) {
    jobs.push({ file: path.join(OUT, `${family.id}.png`), size: '1200,630', html: card({ title: family.label, vendor: 'Microsoft', color: '#0078d4', logo: family.id, label: 'MICROSOFT' }) });
}
for (const [id, title, color] of [['office', 'Office', '#d83b01'], ['chocolatey', 'Chocolatey', '#80b5e3'], ['activation', 'Activation', '#2b2b33']]) {
    jobs.push({ file: path.join(OUT, `${id}.png`), size: '1200,630', html: card({ title, vendor: 'Windows tools', color, logo: id, label: 'MICROSOFT' }) });
}

await mkdir(OUT, { recursive: true });
const work = await mkdtemp(path.join(os.tmpdir(), 'iso-og-'));
try {
    for (const job of jobs) {
        if (ONLY_MISSING && existsSync(job.file)) continue;
        const page = path.join(work, `${path.basename(job.file, '.png')}.html`);
        await writeFile(page, job.html);
        execFileSync(CHROME, [
            '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
            `--window-size=${job.size}`, `--screenshot=${job.file}`, '--virtual-time-budget=2000', pathToFileURL(page).href,
        ], { stdio: 'ignore' });
        console.log(`wrote ${path.relative(ROOT, job.file)}`);
    }
} finally {
    await rm(work, { recursive: true, force: true });
}
