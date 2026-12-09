# os.404x.io desktop helper

A small Electron window around the VM builder on <https://os.404x.io/tools.html#vm-builder>.
The page still does the choosing; the helper does what a browser cannot:

1. downloads the ISO to `~/Downloads/os404x/` (resumable, with a progress bar in the page),
2. verifies the SHA-256 against the catalogue before using it,
3. writes the generated script next to the ISO and opens it in a real terminal
   (PowerShell on Windows, Terminal on macOS, the default terminal on Linux).

If the helper is not running, the page falls back to "Download script" and everything works
as before.

## Run it

```bash
cd desktop
npm install
npm start
```

`npm run smoke` opens the window, waits for the page to load and quits — useful in CI or
when checking a build. `npm test` runs the validator and the downloader tests (including
resume and checksum failure).

## Build installers

```bash
npm run dist
```

`electron-builder` writes `dist/` with a `.dmg`/`.zip` on macOS, an NSIS installer and `.zip`
on Windows, and an AppImage/`.deb` on Linux. The GitHub workflow
`.github/workflows/desktop.yml` builds all three on a tag `desktop-v*` (or by hand) and
uploads them as artifacts; code signing is deliberately left off.

## How the page talks to it

The preload script exposes one object on the os.404x.io origin:

```js
window.osDesktop.info()            // { version, platform, downloads }
window.osDesktop.createVM(job)     // { script, filename, host, hyper, iso }
window.osDesktop.onProgress(cb)    // download/create/error events
```

`job.iso` is `{ url, name, sha256 }`. The main process validates it before doing anything:

- the sender frame must be on `https://os.404x.io`,
- the script name must be `*.sh` or `*.ps1`, at most 200 KB,
- the ISO URL must be `https://`,
- the file name must be a plain name (no paths),
- a checksum, when present, must be a 64-character SHA-256.

The helper does not accept commands typed by the user or by another origin; it runs only the
script the VM builder generated. The script itself is not sandboxed — it is a normal
PowerShell/bash script and can do what the user can do. Read it before running it; the
"Download script" button is still there for exactly that.

## Requirements on the host

| Hypervisor | Windows | macOS | Linux |
| --- | --- | --- | --- |
| QEMU | QEMU for Windows (WHPX) | `brew install qemu` | `qemu-system-x86` / `qemu-kvm` |
| Hyper-V | Windows Pro/Enterprise, admin prompt | — | — |
| VirtualBox | VirtualBox 7 | VirtualBox 7 | VirtualBox 7 |
| virt-install | — | — | `virt-install` and `libvirtd` (sudo) |

The script runs in the download folder, so the ISO path in it is just the file name.
