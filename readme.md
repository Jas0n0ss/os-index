os.404x.io
===========

**[os.404x.io](https://os.404x.io)** (formerly iso.404x.io and MSDL) is a static index of
official operating system images:

- **Windows** — every release Microsoft still serves (retail, Arm64, Server), the archived
  LTSC releases, plus Office;
- **Linux** — Ubuntu, CentOS Stream, Rocky Linux, Red Hat Enterprise Linux, Deepin, UOS,
  openEuler, Kali, TencentOS Server, OpenCloudOS, Alibaba Cloud Linux, Anolis and Talos;
- **Databases** — MySQL, MariaDB, PostgreSQL, Oracle Database and SQL Server;
- **Virtualisation** — Proxmox VE and VirtIO drivers;
- **Tools** — USB writers, disk tools, PXE, rescue images and the JDK builds (OpenJDK, Oracle JDK).

Every product lists its **latest three releases**. Linux downloads come from the mirror nearest
the visitor, worldwide, with the vendor's SHA-256 next to every file. There is also a Chocolatey
command builder that turns a list of software into one install line.

Plain HTML, CSS and JavaScript: no build step, no framework, no tracker. The catalogues are
regenerated from Microsoft's services, from each Linux vendor's download tree and from the
Chocolatey community feed by GitHub Actions, daily.

Pages
-----

| Page | What it does |
| --- | --- |
| `index.html` | Home hub: mirror finder, new releases and a web terminal (`help`, `ls`, `info <id>`, `mirrors`, `theme`) |
| `windows.html` | Browse and download Windows, pick a product from the picker, copy a download link (`?family=windows-11` opens one family; old `/#<id>` links are forwarded here) |
| `iso.html` | Every ISO by platform; `iso.html?id=ubuntu` shows a product's last three releases per architecture, served from the nearest mirror |
| `chocolatey.html` | Install Chocolatey and build a `choco install` command — with the equivalent `winget` lines — from 150+ packages |
| `office.html` | Download and install Office: ODT route, ready-made C2R images, checks |
| `activation.html` | Step-by-step guide to the MAS one-line command for Windows and Office |
| `uup.html` | Build a Windows ISO from Windows Update packages with UUP dump: the site flow, the scripts for Windows / Linux / macOS, and the oscdimg / mkisofs commands |
| `404.html` | Self-contained not-found page |

**Activation** explains the Microsoft Activation Scripts one-liner
(`irm https://get.activated.win | iex`) in our own words: what each menu option does for Windows
and for Office, which one to pick, how to confirm the result, and what to watch out for. The
method belongs to the [massgrave.dev](https://massgrave.dev/) project, which is credited on the
page.

Products listed
---------------

| Family | Source | Notes |
| --- | --- | --- |
| Windows 11 | Software Download connector | x64 and Arm64, retail channel |
| Windows 10 | Software Download connector | The editions Microsoft still publishes |
| Windows Server | Microsoft Evaluation Center | 180-day evaluation ISOs, linked per language; the Chinese retail ISO is offered as a magnet link |
| Archive | `data/archive.config.json` | Windows 10 LTSC 2021/2019, LTSB 2016 and Windows 11 LTSC 2024 — HTTP mirrors of Microsoft's own ISOs |

The archive keeps the **latest three releases of each line** (Windows 10 LTSC 2021 → 2019 → 2016).
Those ISOs come from the HTTP mirrors
[massgrave.dev](https://massgrave.dev/genuine-installation-media) publishes for Microsoft's
media; magnet and HTTP links are preferred, eD2k is not used. **Windows 7 and 8.x stay
excluded**: the curation policy in `data/catalog.config.json` drops them and
`tools/validate-products.mjs` fails if one ever reaches `data/products.json`.

**Language policy.** Windows products list Chinese (Simplified) and English only: `locales` in
`data/catalog.config.json` filters the Evaluation Center links, `js/msdl.js` filters the
connector's SKU languages, and the validator rejects any other locale in an archive entry.

The data
--------

`data/products.json` is **generated, never edited by hand**:

```json
{
  "updated": "2026-11-11T05:58:38.505Z",
  "families": [{ "id": "windows-11", "label": "Windows 11" }],
  "products": [
    {
      "id": "3813",
      "family": "windows-11",
      "name": "Windows 11 26H2 (26300.9457)",
      "version": "26H2",
      "build": "26300.9457",
      "arch": "x64",
      "source": "connector",
      "skus": 38
    }
  ]
}
```

`data/catalog.config.json` is the curation policy: which families are published, what to
exclude, how many releases to retain per family, and which Evaluation Center pages to read.
Change that file to change what the site lists — CI applies it on the next run.

```bash
node tools/update-products.mjs             # regenerate data/products.json
node tools/update-products.mjs --dry-run   # print the result, write nothing
node tools/update-products.mjs --check     # exit 1 when the catalog is stale
node tools/validate-products.mjs           # structure + curation policy check
node tools/check-assets.mjs                # every local href/src/font resolves
```

Pinned products (`"pinned": true`) survive automatic pruning — that is how the Windows 10
entries stay listed.

### Archive releases

`data/archive.config.json` holds the Windows releases Microsoft no longer publishes on its
download pages. Each product lists its ISO files with a locale, an architecture, the file name
and an HTTP `url`; `tools/update-products.mjs` copies them into `data/products.json` with
`"source": "archive"` and pins them, so pruning never drops them.

```json
{
  "id": "windows-10-ltsc-2021",
  "name": "Windows 10 LTSC 2021",
  "version": "2021",
  "build": "19044.1288",
  "arch": "x64",
  "links": [
    {
      "locale": "zh-CN",
      "arch": "x64",
      "file": "zh-cn_windows_10_enterprise_ltsc_2021_x64_dvd_033b7312.iso",
      "url": "https://buzzheavier.com/h1yn52aj10ft"
    }
  ]
}
```

`windows.html` shows the family as **Archive**; its product pages list every file with a
download link and a copy button, no language step. `tools/validate-products.mjs` requires an
HTTPS link and an `.iso` file name, and `tools/check-links.mjs` probes every archive URL daily.
To add or refresh a release, edit the JSON file — the next catalog run carries it through.

### Chinese Windows Server ISOs

Each `evalPages` entry in `data/catalog.config.json` may also carry a `torrents` list: the
retail Simplified Chinese ISO, written as a magnet link plus a label.

```json
{
  "id": "windows-server-2025",
  "name": "Windows Server 2025",
  "url": "https://www.microsoft.com/en-us/evalcenter/download-windows-server-2025",
  "torrents": [
    {
      "label": "Simplified Chinese · November 2026",
      "magnet": "magnet:?xt=urn:btih:…&dn=zh-cn_windows_server_2025_….iso&xl=8855566336"
    }
  ]
}
```

The updater copies the list into `data/products.json` and derives the file name and byte size
from the magnet's `dn` and `xl` parameters, so nothing is written twice. `windows.html` shows
the magnet links above the evaluation language list, `tools/validate-products.mjs` rejects a
malformed magnet, `tools/check-links.mjs` skips them (they are not HTTP resources), and the
JSON API exposes them under each release.

### How the catalogues stay current

`.github/workflows/update-products.yml` runs every day at **04:17 UTC** and on demand. Each run:

1. re-reads every published product so renamed releases and new builds are picked up,
2. scans the next 300 product IDs for newly published releases,
3. refreshes the Windows Server evaluation links and their build numbers, and carries the
   Chinese ISO magnet links from the policy file,
4. carries the hand-kept archive releases from `data/archive.config.json`,
5. refreshes the Chocolatey package list,
6. validates both files and commits them when anything changed.

`.github/workflows/validate.yml` runs on every push and pull request: syntax-checks the scripts,
validates both data files against their policies, and verifies that every local stylesheet,
script, font and page reference exists.

Download links and the proxy
----------------------------

Microsoft's download connector sits behind a bot check ("Sentinel"). A plain request — including
the public `api.gravesoft.dev` proxy — gets `ErrorSettings.SentinelReject` when generating links,
so the product list works but the last step fails.

`server/` contains a service that fixes this. It opens Microsoft's download page in a headless
browser **once**, completes a real download flow, keeps the resulting `sessionID`, and from then
on serves cheap HTTP calls for every product and language (generated links are cached for ten
minutes). It mirrors the endpoints the page already uses:

```bash
cd server
npm install
npm start                                          # http://127.0.0.1:8787
curl 'http://127.0.0.1:8787/skuinfo?product_id=3262'
curl 'http://127.0.0.1:8787/proxy?product_id=3262&sku_id=19675'
```

Deploy it with `server/Dockerfile` on any Node 20+ host, then point the site at it with one line
in `index.html`:

```html
<meta name="iso-api" content="https://your-proxy.example">
```

Without a proxy the site still works — it shows a clear error plus a link to Microsoft's own
download page.

Linux, virtualisation, tools and SQL Server
-------------------------------------------

`data/iso.json` is **generated** by `tools/update-iso.mjs` from `data/iso.config.json`:

```bash
node tools/update-iso.mjs            # refresh data/iso.json
node tools/update-iso.mjs --dry-run  # print instead of writing
node tools/update-iso.mjs --only=anolis,talos  # re-read just these products, keep the rest
node tools/validate-iso.mjs          # structural check (runs in CI)
```

- Products with a `scraper` (Ubuntu, CentOS Stream, Rocky, Deepin, openEuler, Kali, TencentOS Server,
  OpenCloudOS, Anolis OS, Talos) are read from
  the vendor's own download tree: the directory listing gives the releases, the vendor's
  checksum file gives each ISO's SHA-256, and the checksum file or a HEAD request gives its size.
  Images the server no longer hosts are dropped.
- Products behind a vendor sign-in (RHEL without a token) and SQL Server keep their three
  releases in the config by hand and link to the vendor's portal.
- If a vendor is unreachable the previous entry is kept, so one flaky server never empties a page.

**Chinese SQL Server images.** A version can also carry an `images` list for editions Microsoft
only publishes over eD2k or BitTorrent:

```json
"images": [
  {
    "label": "Enterprise (x64)",
    "links": [
      "ed2k://|file|cn_sql_server_2019_enterprise_x64_dvd_2bfe815a.iso|1632086016|58C2…|/",
      "magnet:?xt=urn:btih:…&dn=…iso&xl=1632086016"
    ]
  }
]
```

`tools/update-iso.mjs` parses every link, checks that two links to the same ISO agree on the
file name and size, and publishes one `{ label, file, size, links: [{ kind, url }] }` entry per
edition. `tools/validate-iso.mjs` rejects a malformed link, `tools/check-links.mjs` skips eD2k
and magnet URLs (they are not HTTP resources), and the JSON API exposes the list.

**Nearest mirror.** `iso.config.json` lists public mirrors worldwide with their country and
region (mainland China, Asia, Oceania, Europe, Americas). For every release the updater asks
each mirror for the release's first file and only offers the mirrors that have it. In the
browser, `js/iso.js` reads the visitor's country from Cloudflare's `/cdn-cgi/trace` (time zone
as the fallback) and picks a mirror in the same country, then the same region, else the
vendor's own server. Visitors can override it; the choice is remembered. To add a mirror,
append it to `mirrors` with its base URL (and a `paths` override when it names a directory
differently); the next refresh probes it.

The shared header (brand, ISO menu, page links) lives in `tools/sync-header.mjs`, which writes it
into every page; CI fails when a page drifts (`node tools/sync-header.mjs --check`).

Toolbox (tools.html)
--------------------

- **Verify an ISO** — drop a file; a Web Worker (`js/sha256-worker.js`) streams it through
  SHA-256 in 8 MB slices and matches the result against every checksum in the index.
  Nothing is uploaded.
- **Unattended Windows install** — builds `autounattend.xml`: edition, language, local
  account, optional TPM/Secure Boot/RAM check bypass, no-network OOBE, optional disk wipe.
- **Post-install commands** — winget for Windows; apt / dnf / pacman / zypper for Linux.
- **JSON API** — `tools/build-api.mjs` writes `/api/v1/index.json` and
  `/api/v1/products/<id>.json` (releases, files, SHA-256/512, official and mirror URLs,
  support dates), CORS open.
- **Find the right image** — three questions (job, machine, priority) narrow the catalogue
  to a short list; every answer names the product, the release and the reason.
- **Install recipe** — pick an image and the OS you will write it from; get a checklist with
  the download URL, the checksum command, the right `dd`/Rufus step and the post-install link.
- **Router firmware matcher** — the builds published for the selected model, tagged stable /
  beta / source-only, plus the before-you-flash checklist.
- **Watchlist** — tick the products you run; the digest reports releases and end-of-life dates
  that are new since your last visit. Stored in `localStorage`, never sent anywhere.
- **Download managers** — free, mostly open-source downloaders (Mister, FDM, Motrix, Gopeed,
  aria2, yt-dlp, Persepolis, XDM) with licence, platforms and upstream links; the winget picker
  has a matching group.
- **Virtual machine builder** — pick an image, host (Windows / macOS / Linux), hypervisor (QEMU,
  Hyper-V, VirtualBox, virt-install) and resources; the page emits the create-and-boot script for
  that host, copyable or downloadable as `.ps1` / `.sh`.
- **VM deploy wizard** — `vm-deploy/` adds a local five-step wizard and CLI for Windows guests on
  ESXi, Proxmox VE and VMware Workstation. One JSON plan drives both `deploy.sh` and `deploy.ps1`,
  with the same fields, validation and five-stage flow.

### Agent surface

- **MCP** — `functions/mcp.js` serves `POST /mcp` (JSON-RPC, Streamable HTTP, no auth) with
  `search_products`, `get_product`, `resolve_download`, `find_by_checksum`, `list_eol` and
  `list_platforms`. Every result is resolved from `data/iso.json`, so an agent cannot be handed
  a URL the index does not publish. `GET /mcp` returns a discovery document.
- **`llms.txt`** — a plain-text map of the canonical pages, the JSON API, the MCP endpoint and
  the rules for citing the site (resolve, quote the SHA-256, warn on EOL).

Product pages also carry VM one-liners (QEMU, virt-install, Hyper-V, VirtualBox), an
install walkthrough and GPG verification for vendors that sign their checksums (Ubuntu,
Debian, Fedora, Rocky, AlmaLinux, Kali, Arch).

Desktop helper
--------------

`desktop/` is a small Electron app around the VM builder. The page keeps the form; the helper
does what the browser cannot: downloads the ISO to `~/Downloads/os404x/` (resumable), verifies
its SHA-256 against the catalogue, writes the generated script next to it and opens it in a real
terminal (PowerShell on Windows, Terminal on macOS, the default terminal on Linux). Without the
helper the page falls back to downloading the script.

The preload exposes `window.osDesktop.createVM(job)` only on `https://os.404x.io`; the main
process rejects any other origin, any non-https ISO URL, path-like file names and scripts that
are not `*.sh` / `*.ps1`. `npm test` in `desktop/` covers the validator and the downloader
(resume and checksum failure); `.github/workflows/desktop.yml` builds macOS, Windows and Linux
installers on a `desktop-v*` tag or by hand.

Catalogue sources
-----------------

The top menus are **Linux**, **Microsoft**, **Database**, **Virtualisation**, **Router** and **Tools**. Each
product's menu and overview group comes from `platforms[].groups` in `data/iso.config.json` (for
example Linux → General purpose, Enterprise (RHEL family), Desktop & security, China, NAS &
storage; Database → Open source, Commercial; Tools → Runtimes for the JDKs), and
`tools/validate-iso.mjs` fails if a product names a group its platform does not define.

| Product | Source | Notes |
| --- | --- | --- |
| Ubuntu, CentOS Stream, Rocky, AlmaLinux, Debian, Linux Mint, Fedora, openSUSE Leap, Arch, Manjaro, Alpine, deepin, openEuler, Kali | each vendor's download tree | checksums from the vendor; openSUSE Leap 16 publishes SHA-512 |
| Proxmox VE, TrueNAS | vendor download servers | Proxmox under Virtualisation, TrueNAS under Linux → NAS & storage |
| Atlas OS, Ventoy, Rufus, balenaEtcher, Raspberry Pi Imager, iVentoy, netboot.xyz, iPXE, ShredOS | GitHub releases | GitHub's recorded SHA-256 per asset |
| Memtest86+, SystemRescue, Hiren's BootCD PE | vendor sites | SHA-256 from each vendor |
| GParted Live, Clonezilla Live | SourceForge | MD5 (GParted) / SHA-256 from clonezilla.org |
| fnOS | fnnas.com | x86 and UEFI ARM ISOs with MD5; per-board ARM images linked |
| UOS desktop | UnionTech link API | `/uos/` route on the API worker fetches a fresh link per download |
| VirtIO drivers | fedorapeople.org | no published ISO checksum; direct links |
| fnOS (飞牛 NAS) | fnnas.com download page | current version only; the vendor blocks downloads linked from other sites, so the page links to its download page |
| SQL Server 2025 / 2022 / 2019 | Microsoft fwlinks and Chinese ISOs | direct Developer installers; Chinese editions as eD2k and magnet links (Microsoft → Database) |
| Windows LTSC | massgrave.dev HTTP mirrors | Microsoft's own ISOs, kept by hand in `data/archive.config.json`, latest three releases per line |
| UUP dump | Microsoft's Windows Update servers | `uup.html` documents building any current or Insider ISO; ready-made mirrors are on massgrave.dev |
| RHEL | Red Hat Customer Portal API | optional `RH_OFFLINE_TOKEN` secret: the daily job reads point releases and SHA-256 (metadata only); downloads stay on Red Hat's portal with each visitor's own login, plus a bring-your-own-token script |
| UOS server | vendor portal | sign-in or registration required; no official public route |
| TencentOS Server | Tencent mirror | ISOs and SHA-256 read from mirrors.tencent.com every run |
| OpenCloudOS | OpenCloudOS mirror | ISOs and sizes read from mirrors.opencloudos.tech; the project publishes no checksums, so the file card says so |
| Anolis OS | vendor mirror | ISOs and SHA-256 read from mirrors.openanolis.cn |
| Alibaba Cloud Linux | Alibaba OSS | no ISO: the product links the official x86-64 and arm64 cloud images (qcow2) for each release |
| Talos Linux | Sidero Labs GitHub releases | metal ISOs with GitHub's SHA-256 digests, read every run |
| VMware ESXi, vCenter, Workstation, Fusion, VMRC | vmware.digiboy.ir | community mirror of the Broadcom installers, scraped every run (no checksums published); ESXi and vCenter keep one release per major line (9, 8, 7) |
| MySQL, MariaDB, PostgreSQL | each project's download page | direct Windows binaries (MySQL CDN, MariaDB archive, EDB) plus the project's own download page and repositories |
| Oracle Database | Oracle download portal | full installers need an Oracle account; the free 23ai edition does not |
| OpenJDK | Eclipse Adoptium (Temurin) | direct JDK archives through the Adoptium API, plus the release browser |
| Oracle JDK | Oracle download portal | needs an Oracle account; different licence from the open builds |

Download tools
--------------

- **Nearest mirror, measured** — the page first ranks mirrors by the visitor's country and
  region, then times a HEAD request to the closest few plus the vendor's server from the
  visitor's own browser and uses the fastest. Mirrors the daily check found down are skipped.
  Every mirror origin must be in the CSP `connect-src` (`validate-iso.mjs` enforces it).
- **Copy command** — every ISO has `curl` and PowerShell one-liners that download it and
  verify its SHA-256.
- **Chinese Windows Server ISO** — every Server page carries the retail zh-CN image as a
  magnet link, next to Microsoft's evaluation ISOs.
- **Bootable USB** — Rufus/Ventoy, macOS and Linux `dd` steps on every product page.
- **Support timeline** — release and end-of-support dates from
  [endoflife.date](https://endoflife.date) (Ubuntu, CentOS Stream, Rocky, RHEL, SQL Server,
  Alpine, Linux Mint and more).
- **⌘K palette** — every page searches all products, releases and pages.
- **Terminal** — the home page's `download <id> [version] [arch]` starts the ISO from the
  nearest mirror and prints the checksum.
- **New-release feed** — `tools/build-feed.mjs` keeps `data/releases.json` (when each version
  first appeared) and writes `feed.xml` (Atom).
- **Link check** — `tools/check-links.mjs` probes every published ISO and portal link daily;
  404s open a *Broken download links* issue.
- **Share cards** — `tools/build-og.mjs` renders `img/og/*.png` and the app icon with headless
  Chrome. `functions/iso.js` (a Pages Function, routed only for `/iso` by `_routes.json`)
  puts the product's title, description and card into `iso.html?id=…` for link previews.
- **Offline** — `sw.js` precaches the shell and serves data network-first; with
  `manifest.webmanifest` the site installs as an app.

Chocolatey builder
------------------

`chocolatey.html` explains how to install Chocolatey and builds a `choco install` command from
156 verified packages, grouped by category and searchable. The selection is stored in
`localStorage` and mirrored into the URL (`chocolatey.html#git,vscode,7zip`), so a setup can be
shared. Each selected package that has a winget counterpart is also rendered as its own
`winget install --id …` line (mapped in `js/choco.js`); packages without one are called out, so
the choco line stays the complete fallback.

`data/chocolatey.json` is generated from the Chocolatey community feed:

```bash
node tools/update-chocolatey.mjs            # refresh titles, summaries, download counts
node tools/update-chocolatey.mjs --dry-run  # preview
```

Which packages appear is decided by `data/chocolatey.config.json` — add a package id with a
category and the updater validates it against the live feed, dropping anything that no longer
exists.

The design
----------

Hardcore terminal × industrial precision, one dark system across every page:

- **Colour** — obsidian `#09090B` with a 24 px dot matrix and a faint 96 px engineering grid;
  glass panels `rgba(24,24,27,.7)` with 1 px `#27272A` edges. The accent is `MATRIX_GREEN`
  (`#00FF66`) or `AMBER_CRT` (`#FF5E00`), switchable in the status bar and remembered; cyan
  `#00F0FF` is reserved for data highlights and hover states.
- **Type** — Space Grotesk for headings, JetBrains Mono for everything else with tabular
  numbers. Both are self-hosted (SIL OFL, `fonts/LICENSE.txt`).
- **Chrome** — a status bar (latency and region from one Cloudflare trace call) and a
  telemetry footer (FPS, viewport, build id, uptime), written into every page by
  `tools/sync-header.mjs`. The deploy workflow stamps the commit hash over `__BUILD__`.
- **Menu** — one *ISO downloads* popover: Windows (installers, then Office, Chocolatey and
  Activation), Linux, Virtualisation, Tools. Office, Chocolatey and Activation are Windows-only, so they live
  under Windows rather than in the top bar.
- **Motion** — GPU-only (`transform` / `opacity`), the hero canvas pauses off-screen, and
  `prefers-reduced-motion` turns every animation off.

Deploying to Cloudflare Pages
----------------------------

The site is static, so Pages serves the repository root as-is.

1. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git** and pick
   `Jas0n0ss/os-index`. Framework preset: *None*, build command: empty, output directory: `/`.
2. **Custom domains → Set up a custom domain** → `os.404x.io` in the Cloudflare dashboard.
   The Pages project is called `os-index` (`cloudflare.pagesProject` in `site.config.json`).
3. `.github/workflows/deploy-cloudflare.yml` deploys on every push once two repository secrets
   exist: `CLOUDFLARE_API_TOKEN` (Pages:Edit) and `CLOUDFLARE_ACCOUNT_ID`. If you use Pages' own
   Git integration instead, delete that workflow — running both deploys twice.

`_headers` sets security and cache headers (HTML revalidates, fonts are immutable, JSON is
cached for five minutes). `_redirects` maps the short paths (`/catalog`, `/choco`, `/activate`,
`/linux`, `/vmware`).

The download proxy is **not** part of Pages. It runs as a Worker with Browser Rendering
(`worker/`), which drives Microsoft's page in a real browser so Sentinel accepts the request:

```bash
cd worker && npm install && npx wrangler deploy
# https://api.os.404x.io/skuinfo?product_id=3813
# https://api.os.404x.io/proxy?product_id=3813&sku_id=27160
```

`index.html` points `<meta name="iso-api">` at that Worker. A Node container (`server/`) is kept
as an alternative for hosts without Browser Rendering.

Moving to another domain
------------------------

Nothing in the code names the domain. `site.config.json` holds the site name, public
origin, download API, repository and Cloudflare project names; `tools/sync-header.mjs`
writes them into every page (titles, Open Graph tags, `<meta name="site-name">`), the CSP
in `_headers`, the web app manifest and both `wrangler.toml` files, and CI reads the same
file. The Pages Function and the scripts use the request's own origin.

1. Edit `site.config.json` (`name`, `origin`, `api`, `cloudflare.*`).
2. `node tools/sync-header.mjs`, then commit. CI fails if a page was not synced.
3. Push: Pages and the API Worker deploy under the configured names.
4. In the Cloudflare dashboard, add the new domain to the Pages project (Custom domains).

To run elsewhere than Cloudflare, serve the repository root with any static host; only
the share-preview function (`functions/`), `_headers` and `_redirects` are Pages-specific.

Running locally
---------------

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

Any static file server works; the pages only need the `*.html` files, `css/`,
`js/`, `fonts/` and `data/`. Opening the files from disk will not work, because the pages fetch
their JSON.

Layout
------

```
index.html                  home hub (css/hub.css, js/hub.js)
windows.html                the Windows catalogue
iso.html                    Linux / virtualisation / tools / SQL Server images
chocolatey.html             the package builder
uup.html                    UUP dump ISO-building guide
404.html                    self-contained not-found page
css/style.css               design tokens, layout, components
js/msdl.js                  catalogue, picker, routing, download flow
js/ui.js                    accent switch, status bar, telemetry footer (all pages)
js/nav.js                   ISO download menu (all pages)
js/iso.js                   ISO pages and nearest-mirror choice
js/choco.js                 Chocolatey builder
data/products.json          generated Windows catalogue
data/catalog.config.json    curation policy
data/archive.config.json    hand-kept Windows LTSC releases
data/iso.json               generated Linux / virtualisation / tools catalogue
data/iso.config.json        its products, mirrors and curation policy
data/chocolatey.json        generated package catalogue
data/chocolatey.config.json package curation policy
fonts/                      JetBrains Mono woff2 subset (SIL OFL 1.1)
server/                     download-link proxy (Node + Playwright, Dockerfile included)
tools/                      catalog updaters + validators
.github/workflows/          scheduled refresh + validation
```

License
-------
This project is licensed under the terms of GNU Affero General Public License Version 3.
