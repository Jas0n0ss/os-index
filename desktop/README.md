# Virtual Machine Deploy Selector (desktop helper)

A small Electron window around the VM builder on <https://os.404x.io/vm-builder.html>.
The page still does the choosing; the helper does what a browser cannot:

1. downloads the ISO to `~/Downloads/virtual-machine-deploy-selector/` (resumable, with a progress bar in the page),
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
on Windows, and an AppImage/`.deb` on Linux, all named
`virtual-machine-deploy-selector-<version>-…`. The GitHub workflow
`.github/workflows/desktop.yml` builds all three on a tag `desktop-v*` (or by hand), uploads
them as artifacts and creates a release; signing is optional and explained below.

## Signing and notarization

Both ecosystems are optional. When the secrets are missing the build is unsigned and still
succeeds — that is the development path described at the end of this section.

### Windows — SignPath.io (free for open source)

SignPath signs in their cloud and returns the signed files; nothing secret lands on the runner.
The free [SignPath Foundation](https://signpath.org/) programme covers open-source projects
(public repository, OSI licence, GitHub-hosted runners). Paid plans exist for private repos.

1. Install the [SignPath GitHub App](https://github.com/apps/signpath) and link the repository.
2. Create an organization and a project; note the project slug and create a signing policy
   (for example `release-signing`).
3. Add an artifact configuration with slug `windows-exe` and the body from
   `signpath/windows-exe.xml`.
4. Create an API token with submitter permission for that project.
5. Add the secrets:

| Secret | Value |
| --- | --- |
| `SIGNPATH_API_TOKEN` | API token |
| `SIGNPATH_ORGANIZATION_ID` | organization id |
| `SIGNPATH_PROJECT_SLUG` | project slug |
| `SIGNPATH_POLICY_SLUG` | signing policy slug |
| `SIGNPATH_CONFIG_SLUG` | artifact configuration slug (`windows-exe`) |

When the token is present the Windows job builds the app once, signs the executable, rebuilds
the NSIS installer from the signed `win-unpacked` (`--prepackaged`), then signs the installer —
so both the installed app and the download are signed. SignPath takes precedence over Azure and
SSL.com.

### Windows — SSL.com eSigner

SSL.com issues a code-signing certificate whose private key stays in their cloud HSM, so the
runner never holds a `.pfx` and no USB token is involved. After buying the certificate and
enabling eSigner:

1. In the SSL.com portal open **eSigner → Code Signing**, and note the **credential ID** of the
   certificate and the **TOTP secret** (the base32 seed used for 2FA automation).
2. Add these repository secrets:

| Secret | Value |
| --- | --- |
| `SSLCOM_USERNAME` | SSL.com account e-mail |
| `SSLCOM_PASSWORD` | account password |
| `SSLCOM_CREDENTIAL_ID` | eSigner credential id |
| `SSLCOM_TOTP_SECRET` | eSigner TOTP secret (base32) |
| `SSLCOM_ENVIRONMENT` | `PROD`, or `TEST` for the demo account |

The workflow downloads CodeSignTool 1.3.0 on the Windows runner and sets `SSLCOM_JAR`. Two
hooks in `build/` sign with `java -jar code_sign_tool-1.3.0.jar sign …`:

- `after-pack.js` signs the app executable **before** NSIS embeds it, so the installed app is
  signed too;
- `after-all-artifacts.js` signs the setup `.exe` that the user downloads.

If `AZURE_SIGNING_ENDPOINT` is also set, Azure wins over SSL.com; SignPath wins over both when its token is present.

### Windows — Azure Trusted Signing

Trusted Signing is a Microsoft service: no USB token, works on hosted runners, about
$9.99/month after a free trial, and the certificate is issued after an identity validation.

1. In the Azure portal create a **Trusted Signing** account (e.g. region East US) and complete
   **Identity validation** (individual or organization; business documents, a few days).
2. Create a **Certificate profile** of type *Public Trust*. Note its **publisher name** and the
   account endpoint, `https://<region>.codesigning.azure.net/`.
3. Create an Entra ID **app registration**, add a client secret, then assign the service
   principal the role **Trusted Signing Certificate Profile Signer** on the Trusted Signing
   account (Access control → Add role assignment).
4. Add these repository secrets:

| Secret | Value |
| --- | --- |
| `AZURE_TENANT_ID` | Entra tenant id |
| `AZURE_CLIENT_ID` | app registration client id |
| `AZURE_CLIENT_SECRET` | client secret value |
| `AZURE_SIGNING_ENDPOINT` | `https://<region>.codesigning.azure.net/` |
| `AZURE_SIGNING_ACCOUNT` | Trusted Signing account name |
| `AZURE_SIGNING_PROFILE` | certificate profile name |
| `AZURE_SIGNING_PUBLISHER` | publisher name from the certificate profile |

`electron-builder.config.cjs` only adds `win.azureSignOptions` when `AZURE_SIGNING_ENDPOINT` is
set; electron-builder then installs the `TrustedSigning` PowerShell module on the runner and
signs both the app executable and the installer. The old `.pfx` route (`WIN_CSC_LINK`,
`WIN_CSC_KEY_PASSWORD`) still works but is only practical with a cloud-HSM certificate.

### macOS — Developer ID

Needs the paid Apple Developer Program ($99/year): a **Developer ID Application** certificate
exported as `.p12`, the Team ID, and an app-specific password. Add `MAC_CSC_LINK`,
`MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.

`build/notarize.js` runs as electron-builder's `afterSign` hook and notarizes only when the three
`APPLE_*` variables exist; otherwise it logs one line and continues. `hardenedRuntime` and the
entitlements in `build/entitlements.mac.plist` are applied to signed builds.

```bash
base64 -i DeveloperID.p12 | pbcopy   # paste into MAC_CSC_LINK
```

### Developing without an Apple account

You do not need the $99 program while testing. The macOS build is unsigned (and not notarized),
so Gatekeeper blocks a plain double-click on another Mac. Either:

```bash
xattr -dr com.apple.quarantine "/Applications/Virtual Machine Deploy Selector.app"
open "/Applications/Virtual Machine Deploy Selector.app"
```

or right-click the app → **Open** → **Open** once. Running from source (`npm start`) never goes
through Gatekeeper at all, because Electron itself is signed by the Electron project.

A self-signed certificate or `codesign -s -` does **not** remove the warning on other machines;
only a Developer ID + notarization does. The workflow is already wired for that, so buying the
program later needs no code change.

## Releases

Pushing a tag `desktop-v<version>` builds all three platforms and then creates a GitHub release
with every installer attached (`softprops/action-gh-release`, notes generated from the commits).
Run the workflow by hand to get the artifacts without a release.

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

| Platform | Windows | macOS | Linux |
| --- | --- | --- | --- |
| ESXi | `govc` | `govc` | `govc` |
| VMware Workstation | `vmrun` + `vmware-vdiskmanager` | Fusion 13 `vmrun` + `vmware-vdiskmanager` | Workstation 17 `vmrun` + `vmware-vdiskmanager` |
| Proxmox VE | script only | script only | script only |
| VirtualBox | VirtualBox 7 | VirtualBox 7 | VirtualBox 7 |

ESXi and Proxmox VE are remote targets: the helper downloads the script but does not offer
"Create VM now". Run the downloaded script where `govc` or the PVE `qm` tool can reach the target.

The script runs in the download folder, so the ISO path in it is just the file name.
