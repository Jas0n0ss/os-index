/* ==========================================================================
   Toolbox (tools.html): ISO verifier, unattended Windows install generator,
   KMS client keys, post-install command builder, JSON API reference.
   Everything runs in the browser; nothing the visitor enters leaves the page.
   ========================================================================== */
(() => {
    'use strict';

    const $ = (selector, root = document) => root.querySelector(selector);
    const tr = (text) => window.msdlI18n?.translate(text) ?? text;
    const esc = (value) =>
        String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const load = (url) => fetch(url, { cache: 'no-cache' }).then((response) => (response.ok ? response.json() : null)).catch(() => null);
    const formatSize = (bytes) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`);

    async function copy(button) {
        const label = button.dataset.label ?? button.textContent;
        button.dataset.label = label;
        try {
            await navigator.clipboard.writeText(button.dataset.copy);
            button.textContent = tr('Copied');
        } catch {
            button.textContent = tr('Copy failed');
        }
        setTimeout(() => { button.textContent = label; }, 1600);
    }
    document.addEventListener('click', (event) => {
        const button = event.target.closest('main [data-copy]');
        if (button) copy(button);
    });

    /* ------------------------------------------------------- ISO verifier */

    let known = null; // sha256 → description, from data/iso.json
    async function knownChecksums() {
        if (known) return known;
        known = new Map();
        const iso = await load('data/iso.json');
        for (const product of iso?.products ?? []) {
            for (const version of product.versions) {
                for (const file of version.files ?? []) {
                    known.set(file.sha256, { product, version, file, page: `iso.html?id=${encodeURIComponent(product.id)}&v=${encodeURIComponent(version.id)}` });
                }
            }
        }
        return known;
    }

    function verifier() {
        const drop = $('#drop');
        const input = $('#verify-file');
        const expected = $('#verify-expected');
        const result = $('#verify-result');
        if (!drop) return;
        let worker = null;
        let lastHash = null;
        let lastFile = null;

        const verdict = async () => {
            if (!lastHash) return;
            const want = expected.value.trim().toLowerCase().replace(/^sha256[:\s]*/, '');
            const match = (await knownChecksums()).get(lastHash);
            const lines = [`<p class="mono hash-line"><span class="dim">SHA-256</span> ${esc(lastHash)}</p>`];
            if (want) {
                lines.push(want === lastHash
                    ? `<p class="ok-line">✓ ${esc(tr('Matches the checksum you pasted.'))}</p>`
                    : `<p class="bad-line">✗ ${esc(tr('Does NOT match the checksum you pasted. Delete the file and download it again.'))}</p>`);
            }
            if (match) {
                lines.push(`<p class="ok-line">✓ ${esc(tr('Identical to the official'))} <a href="${esc(match.page)}">${esc(match.product.name)} ${esc(match.version.label)} — ${esc(match.file.name)}</a></p>`);
                if (lastFile && match.file.name !== lastFile.name) lines.push(`<p class="dim">${esc(tr('The file name differs, but the contents are the same.'))}</p>`);
            } else if (!want) {
                lines.push(`<p class="dim">${esc(tr('Not one of the images in this index. Paste the vendor’s checksum above to compare.'))}</p>`);
            }
            result.innerHTML = lines.join('');
        };

        const start = (file) => {
            if (!file) return;
            worker?.terminate();
            lastHash = null;
            lastFile = file;
            const started = performance.now();
            result.innerHTML = `<p><b>${esc(file.name)}</b> <span class="dim">${esc(formatSize(file.size))}</span></p>
                <div class="progress"><span id="verify-bar"></span></div><p class="dim" id="verify-status">${esc(tr('Hashing…'))}</p>`;
            worker = new Worker('js/sha256-worker.js');
            worker.onmessage = (event) => {
                const { progress, sha256, error } = event.data;
                if (error) {
                    result.innerHTML = `<p class="bad-line">${esc(error)}</p>`;
                    return;
                }
                const bar = $('#verify-bar');
                if (bar && progress !== undefined) bar.style.transform = `scaleX(${progress})`;
                const status = $('#verify-status');
                if (status && !sha256) {
                    const seconds = (performance.now() - started) / 1000;
                    const rate = (file.size * progress) / 1024 ** 2 / Math.max(seconds, 0.1);
                    status.textContent = `${Math.round(progress * 100)}% · ${rate.toFixed(0)} MB/s`;
                }
                if (sha256) {
                    lastHash = sha256;
                    worker.terminate();
                    verdict();
                }
            };
            worker.postMessage({ file, id: Date.now() });
        };

        input.addEventListener('change', () => start(input.files[0]));
        expected.addEventListener('input', verdict);
        ['dragenter', 'dragover'].forEach((type) => drop.addEventListener(type, (event) => {
            event.preventDefault();
            drop.classList.add('is-over');
        }));
        ['dragleave', 'drop'].forEach((type) => drop.addEventListener(type, () => drop.classList.remove('is-over')));
        drop.addEventListener('drop', (event) => {
            event.preventDefault();
            start(event.dataTransfer.files[0]);
        });
    }

    const sections = [];

    /* ------------------------------------------------------ KMS client keys */

    async function kms() {
        const root = $('#kms');
        if (!root) return;
        const data = await load('data/kms.json');
        const groups = data?.groups ?? [];
        root.innerHTML = `
            <header class="tool-head"><span class="tool-id">[03]</span><h2 id="kms-title">${esc(tr('KMS client keys'))}</h2></header>
            <p class="tool-lede">${esc(tr('The Generic Volume License Keys Microsoft publishes for KMS clients. They do not activate anything on their own: they switch a volume-licensed copy to look for a KMS host on your network.'))}
                <a href="${esc(data?.sources?.[0] ?? '#')}" target="_blank" rel="noreferrer noopener">Microsoft Learn ↗</a></p>
            <label class="iso-field tool-field"><span>${esc(tr('Filter'))}</span>
                <input class="tool-input" id="kms-filter" type="search" placeholder="${esc(tr('e.g. Windows 11 Pro, Server 2025, LTSC 2024'))}" autocomplete="off"></label>
            <div id="kms-tables"></div>
            <h3 class="iso-label" style="margin-top:22px">${esc(tr('Commands (elevated prompt)'))}</h3>
            <pre class="tool-output" id="kms-commands"></pre>`;

        const commands = (row, family) => family === 'office'
            ? `cd "%ProgramFiles%\\Microsoft Office\\Office16"\ncscript ospp.vbs /inpkey:${row?.key ?? 'XXXXX-XXXXX-XXXXX-XXXXX-XXXXX'}\ncscript ospp.vbs /sethst:kms.example.lan   :: your KMS host\ncscript ospp.vbs /act\ncscript ospp.vbs /dstatus`
            : `slmgr /ipk ${row?.key ?? 'XXXXX-XXXXX-XXXXX-XXXXX-XXXXX'}\nslmgr /skms kms.example.lan:1688   :: your KMS host\nslmgr /ato\nslmgr /dlv`;

        const render = (query) => {
            const words = query.toLowerCase().split(/\s+/).filter(Boolean);
            const match = (row, group) => words.every((word) => `${row.edition} ${group.title}`.toLowerCase().includes(word));
            $('#kms-tables').innerHTML = groups
                .map((group) => {
                    const rows = group.rows.filter((row) => match(row, group));
                    if (!rows.length) return '';
                    return `<h3 class="iso-label" style="margin-top:18px">${esc(group.title)}</h3>
                        <table class="tool-table"><thead><tr><th>${esc(tr('Edition'))}</th><th>${esc(tr('Key'))}</th><th></th></tr></thead><tbody>${rows
                            .map((row) => `<tr><td>${esc(row.edition)}</td><td><code>${esc(row.key)}</code></td>
                                <td><button class="link-button" type="button" data-copy="${esc(row.key)}">${esc(tr('Copy'))}</button>
                                <button class="link-button" type="button" data-kms="${esc(row.key)}" data-family="${esc(group.family)}">${esc(tr('Commands'))}</button></td></tr>`)
                            .join('')}</tbody></table>`;
                })
                .join('') || `<p class="dim">${esc(tr('Nothing matches'))}</p>`;
        };
        render('');
        $('#kms-commands').textContent = commands(null, 'windows');
        $('#kms-filter').addEventListener('input', (event) => render(event.target.value));
        root.addEventListener('click', (event) => {
            const button = event.target.closest('[data-kms]');
            if (!button) return;
            $('#kms-commands').textContent = commands({ key: button.dataset.kms }, button.dataset.family);
            $('#kms-commands').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        });
    }

    /* ---------------------------------------- unattended Windows install */

    const LOCALES = [
        ['en-US', 'English (United States)', 'Pacific Standard Time'],
        ['en-GB', 'English (United Kingdom)', 'GMT Standard Time'],
        ['zh-CN', '中文（简体）', 'China Standard Time'],
        ['zh-TW', '中文（繁體）', 'Taipei Standard Time'],
        ['ja-JP', '日本語', 'Tokyo Standard Time'],
        ['ko-KR', '한국어', 'Korea Standard Time'],
        ['de-DE', 'Deutsch', 'W. Europe Standard Time'],
        ['fr-FR', 'Français', 'Romance Standard Time'],
        ['es-ES', 'Español', 'Romance Standard Time'],
        ['ru-RU', 'Русский', 'Russian Standard Time'],
        ['pt-BR', 'Português (Brasil)', 'E. South America Standard Time'],
    ];
    const EDITIONS = ['Windows 11 Pro', 'Windows 11 Home', 'Windows 11 Education', 'Windows 11 Enterprise', 'Windows 11 Pro for Workstations', 'Windows 10 Pro', 'Windows 10 Home'];
    const xmlEsc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    function buildUnattend(o) {
        const arch = o.arch;
        const component = (name, body) => `      <component name="${name}" processorArchitecture="${arch}" publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS" xmlns:wcm="http://schemas.microsoft.com/WMIConfig/2002/State">\n${body}\n      </component>`;
        const locale = (indent) => [`${indent}<InputLocale>${o.locale}</InputLocale>`, `${indent}<SystemLocale>${o.locale}</SystemLocale>`, `${indent}<UILanguage>${o.locale}</UILanguage>`, `${indent}<UserLocale>${o.locale}</UserLocale>`].join('\n');
        let order = 0;
        const run = (command, description) => {
            order += 1;
            return `          <RunSynchronousCommand wcm:action="add"><Order>${order}</Order><Path>${xmlEsc(command)}</Path><Description>${xmlEsc(description)}</Description></RunSynchronousCommand>`;
        };

        const peCommands = o.bypass
            ? ['BypassTPMCheck', 'BypassSecureBootCheck', 'BypassRAMCheck', 'BypassStorageCheck', 'BypassCPUCheck']
                .map((value) => run(`reg add HKLM\\SYSTEM\\Setup\\LabConfig /v ${value} /t REG_DWORD /d 1 /f`, `Skip the ${value.replace(/^Bypass|Check$/g, '')} requirement`))
                .join('\n')
            : '';
        const disk = o.wipe
            ? `        <DiskConfiguration>
          <Disk wcm:action="add">
            <DiskID>0</DiskID>
            <WillWipeDisk>true</WillWipeDisk>
            <CreatePartitions>
              <CreatePartition wcm:action="add"><Order>1</Order><Type>EFI</Type><Size>300</Size></CreatePartition>
              <CreatePartition wcm:action="add"><Order>2</Order><Type>MSR</Type><Size>16</Size></CreatePartition>
              <CreatePartition wcm:action="add"><Order>3</Order><Type>Primary</Type><Extend>true</Extend></CreatePartition>
            </CreatePartitions>
            <ModifyPartitions>
              <ModifyPartition wcm:action="add"><Order>1</Order><PartitionID>1</PartitionID><Format>FAT32</Format><Label>System</Label></ModifyPartition>
              <ModifyPartition wcm:action="add"><Order>2</Order><PartitionID>2</PartitionID></ModifyPartition>
              <ModifyPartition wcm:action="add"><Order>3</Order><PartitionID>3</PartitionID><Format>NTFS</Format><Label>Windows</Label><Letter>C</Letter></ModifyPartition>
            </ModifyPartitions>
          </Disk>
        </DiskConfiguration>\n`
            : '';
        const installTo = o.wipe ? '            <InstallTo><DiskID>0</DiskID><PartitionID>3</PartitionID></InstallTo>\n' : '';
        order = 0;
        const peRun = peCommands ? `        <RunSynchronous>\n${peCommands}\n        </RunSynchronous>\n` : '';
        order = 0;
        const specializeRun = o.offline ? run('reg add HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\OOBE /v BypassNRO /t REG_DWORD /d 1 /f', 'Allow setup without a network or Microsoft account') : '';
        const password = o.password
            ? `<Password><Value>${xmlEsc(o.password)}</Value><PlainText>true</PlainText></Password>`
            : '<Password><Value></Value><PlainText>true</PlainText></Password>';
        const account = o.user
            ? `        <UserAccounts>
          <LocalAccounts>
            <LocalAccount wcm:action="add"><Name>${xmlEsc(o.user)}</Name><DisplayName>${xmlEsc(o.user)}</DisplayName><Group>Administrators</Group>${password}</LocalAccount>
          </LocalAccounts>
        </UserAccounts>
${o.autologon ? `        <AutoLogon><Enabled>true</Enabled><LogonCount>1</LogonCount><Username>${xmlEsc(o.user)}</Username>${password}</AutoLogon>\n` : ''}`
            : '';

        return `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by ${xmlEsc(window.isoSite?.name ?? location.host)} — ${xmlEsc(o.edition)}, ${arch}. Put it in the root of the USB stick as autounattend.xml. -->
<unattend xmlns="urn:schemas-microsoft-com:unattend">
  <settings pass="windowsPE">
${component('Microsoft-Windows-International-Core-WinPE', `        <SetupUILanguage><UILanguage>${o.locale}</UILanguage></SetupUILanguage>\n${locale('        ')}`)}
${component('Microsoft-Windows-Setup', `${disk}${peRun}        <ImageInstall>
          <OSImage>
${installTo}            <InstallFrom><MetaData wcm:action="add"><Key>/IMAGE/NAME</Key><Value>${xmlEsc(o.edition)}</Value></MetaData></InstallFrom>
          </OSImage>
        </ImageInstall>
        <UserData>
          <ProductKey><Key></Key><WillShowUI>OnError</WillShowUI></ProductKey>
          <AcceptEula>true</AcceptEula>
        </UserData>`)}
  </settings>
  <settings pass="specialize">
${component('Microsoft-Windows-Shell-Setup', `${o.computer ? `        <ComputerName>${xmlEsc(o.computer)}</ComputerName>\n` : ''}        <TimeZone>${xmlEsc(o.timezone)}</TimeZone>`)}${specializeRun ? `\n${component('Microsoft-Windows-Deployment', `        <RunSynchronous>\n${specializeRun}\n        </RunSynchronous>`)}` : ''}
  </settings>
  <settings pass="oobeSystem">
${component('Microsoft-Windows-International-Core', locale('        '))}
${component('Microsoft-Windows-Shell-Setup', `${account}        <OOBE>
          <HideEULAPage>true</HideEULAPage>
          <HideOEMRegistrationScreen>true</HideOEMRegistrationScreen>
          <HideOnlineAccountScreens>${o.offline ? 'true' : 'false'}</HideOnlineAccountScreens>
          <HideWirelessSetupInOOBE>${o.offline ? 'true' : 'false'}</HideWirelessSetupInOOBE>
          <ProtectYourPC>${o.privacy ? '3' : '1'}</ProtectYourPC>
        </OOBE>`)}
  </settings>
</unattend>
`;
    }

    function unattend() {
        const root = $('#unattend');
        if (!root) return;
        root.innerHTML = `
            <header class="tool-head"><span class="tool-id">[02]</span><h2 id="unattend-title">${esc(tr('Unattended Windows install'))}</h2></header>
            <p class="tool-lede">${esc(tr('Builds an autounattend.xml: copy it to the root of your Windows USB stick and setup answers its own questions. Generated in your browser; the password stays on this page.'))}</p>
            <form class="tool-form" id="ua-form">
                <div class="tool-grid">
                    <label><span>${esc(tr('Edition'))}</span><select name="edition">${EDITIONS.map((edition) => `<option>${esc(edition)}</option>`).join('')}</select></label>
                    <label><span>${esc(tr('Architecture'))}</span><select name="arch"><option value="amd64">x64</option><option value="arm64">Arm64</option></select></label>
                    <label><span>${esc(tr('Language and region'))}</span><select name="locale">${LOCALES.map(([code, label]) => `<option value="${code}">${esc(label)} — ${code}</option>`).join('')}</select></label>
                    <label><span>${esc(tr('Computer name (optional)'))}</span><input class="tool-input" name="computer" maxlength="15" pattern="[A-Za-z0-9-]{1,15}" placeholder="DESKTOP-01"></label>
                    <label><span>${esc(tr('Local user (optional)'))}</span><input class="tool-input" name="user" maxlength="20" placeholder="admin"></label>
                    <label><span>${esc(tr('Password (optional)'))}</span><input class="tool-input" name="password" type="password" autocomplete="new-password"></label>
                </div>
                <div class="tool-check-group" style="margin-top:14px">
                    <label class="tool-check"><input type="checkbox" name="bypass" checked> ${esc(tr('Skip the Windows 11 TPM, Secure Boot, CPU and RAM checks'))}</label>
                    <label class="tool-check"><input type="checkbox" name="offline" checked> ${esc(tr('Local account, no network or Microsoft account required'))}</label>
                    <label class="tool-check"><input type="checkbox" name="privacy" checked> ${esc(tr('Minimal diagnostic data (privacy settings off)'))}</label>
                    <label class="tool-check"><input type="checkbox" name="autologon"> ${esc(tr('Sign in automatically once after setup'))}</label>
                    <label class="tool-check"><input type="checkbox" name="wipe"> <b class="bad-line">${esc(tr('Wipe disk 0 and partition it automatically (erases everything on it)'))}</b></label>
                </div>
            </form>
            <div class="tool-actions">
                <button class="button" type="button" id="ua-download">${esc(tr('Download autounattend.xml'))}</button>
                <button class="button button-secondary" type="button" id="ua-copy" data-copy="">${esc(tr('Copy XML'))}</button>
            </div>
            <pre class="tool-output" id="ua-output"></pre>`;

        const form = $('#ua-form');
        const update = () => {
            const data = new FormData(form);
            const locale = data.get('locale');
            const options = {
                edition: data.get('edition'),
                arch: data.get('arch'),
                locale,
                timezone: LOCALES.find(([code]) => code === locale)?.[2] ?? 'UTC',
                computer: (data.get('computer') || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 15),
                user: (data.get('user') || '').trim(),
                password: data.get('password') || '',
                bypass: data.has('bypass'),
                offline: data.has('offline'),
                privacy: data.has('privacy'),
                autologon: data.has('autologon'),
                wipe: data.has('wipe'),
            };
            const xml = buildUnattend(options);
            $('#ua-output').textContent = xml;
            $('#ua-copy').dataset.copy = xml;
            return xml;
        };
        form.addEventListener('input', update);
        form.addEventListener('change', update);
        update();
        $('#ua-download').addEventListener('click', () => {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(new Blob([update()], { type: 'application/xml' }));
            link.download = 'autounattend.xml';
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        });
    }

    /* ------------------------------------------- post-install command builder */

    const WINGET = [
        ['Browsers', [['Google.Chrome', 'Chrome'], ['Mozilla.Firefox', 'Firefox'], ['Brave.Brave', 'Brave']]],
        ['Essentials', [['7zip.7zip', '7-Zip'], ['voidtools.Everything', 'Everything'], ['Microsoft.PowerToys', 'PowerToys'], ['Notepad++.Notepad++', 'Notepad++'], ['ShareX.ShareX', 'ShareX'], ['Adobe.Acrobat.Reader.64-bit', 'Acrobat Reader']]],
        ['Development', [['Microsoft.VisualStudioCode', 'VS Code'], ['Git.Git', 'Git'], ['Microsoft.WindowsTerminal', 'Windows Terminal'], ['Python.Python.3.12', 'Python 3.12'], ['OpenJS.NodeJS.LTS', 'Node.js LTS'], ['Docker.DockerDesktop', 'Docker Desktop'], ['PuTTY.PuTTY', 'PuTTY'], ['WinSCP.WinSCP', 'WinSCP']]],
        ['Communication', [['Discord.Discord', 'Discord'], ['Telegram.TelegramDesktop', 'Telegram'], ['Tencent.WeChat', 'WeChat'], ['Zoom.Zoom', 'Zoom'], ['SlackTechnologies.Slack', 'Slack']]],
        ['Media', [['VideoLAN.VLC', 'VLC'], ['OBSProject.OBSStudio', 'OBS Studio'], ['Spotify.Spotify', 'Spotify'], ['GIMP.GIMP', 'GIMP'], ['HandBrake.HandBrake', 'HandBrake'], ['Audacity.Audacity', 'Audacity']]],
        ['System', [['CPUID.CPU-Z', 'CPU-Z'], ['CrystalDewWorld.CrystalDiskInfo', 'CrystalDiskInfo'], ['Rufus.Rufus', 'Rufus'], ['Ventoy.Ventoy', 'Ventoy'], ['KeePassXC.KeePassXC', 'KeePassXC'], ['Bitwarden.Bitwarden', 'Bitwarden'], ['Valve.Steam', 'Steam']]],
    ];

    // name, apt (Debian/Ubuntu/Kali/deepin), dnf (Fedora/RHEL/Rocky/CentOS/openEuler), pacman (Arch), zypper (openSUSE)
    const LINUX = [
        ['git', 'git', 'git', 'git', 'git'],
        ['curl & wget', 'curl wget', 'curl wget', 'curl wget', 'curl wget'],
        ['vim', 'vim', 'vim-enhanced', 'vim', 'vim'],
        ['htop', 'htop', 'htop', 'htop', 'htop'],
        ['tmux', 'tmux', 'tmux', 'tmux', 'tmux'],
        ['zsh', 'zsh', 'zsh', 'zsh', 'zsh'],
        ['Build tools', 'build-essential', '@development-tools', 'base-devel', '-t pattern devel_basis'],
        ['Python + pip', 'python3 python3-pip', 'python3 python3-pip', 'python python-pip', 'python3 python3-pip'],
        ['OpenSSH server', 'openssh-server', 'openssh-server', 'openssh', 'openssh'],
        ['Containers', 'podman', 'podman', 'podman', 'podman'],
        ['Flatpak', 'flatpak', 'flatpak', 'flatpak', 'flatpak'],
        ['ffmpeg', 'ffmpeg', 'ffmpeg-free', 'ffmpeg', 'ffmpeg-7'],
        ['Firefox', 'firefox-esr', 'firefox', 'firefox', 'MozillaFirefox'],
        ['Network tools', 'net-tools dnsutils', 'net-tools bind-utils', 'net-tools bind', 'net-tools-deprecated bind-utils'],
    ];
    const MANAGERS = {
        apt: { label: 'Debian / Ubuntu / Kali / deepin', update: 'sudo apt update && sudo apt full-upgrade -y', install: 'sudo apt install -y', column: 1 },
        dnf: { label: 'Fedora / RHEL / Rocky / CentOS / openEuler', update: 'sudo dnf upgrade -y', install: 'sudo dnf install -y', column: 2 },
        pacman: { label: 'Arch', update: 'sudo pacman -Syu --noconfirm', install: 'sudo pacman -S --needed --noconfirm', column: 3 },
        zypper: { label: 'openSUSE', update: 'sudo zypper refresh && sudo zypper dup -y', install: 'sudo zypper install -y', column: 4 },
    };

    function postinstall() {
        const root = $('#postinstall');
        if (!root) return;
        root.innerHTML = `
            <header class="tool-head"><span class="tool-id">[04]</span><h2 id="post-title">${esc(tr('Post-install commands'))}</h2></header>
            <p class="tool-lede">${esc(tr('Pick your software, copy one command. Windows uses winget (built into Windows 10 and 11); Linux uses the distribution’s own package manager.'))}
                <a href="chocolatey.html">${esc(tr('Prefer Chocolatey?'))}</a></p>
            <div class="seg" role="group" aria-label="${esc(tr('System'))}" id="post-os">
                <button type="button" data-post="winget" aria-pressed="true">Windows (winget)</button>
                ${Object.entries(MANAGERS).map(([id, manager]) => `<button type="button" data-post="${id}" aria-pressed="false" title="${esc(manager.label)}">${id}</button>`).join('')}
            </div>
            <div id="post-picks"></div>
            <div class="tool-actions"><button class="button" type="button" id="post-copy" data-copy="">${esc(tr('Copy command'))}</button></div>
            <pre class="tool-output" id="post-output"></pre>`;

        let system = 'winget';
        const picks = $('#post-picks');
        const output = () => {
            const chosen = [...picks.querySelectorAll('input:checked')].map((input) => input.value);
            let command;
            if (system === 'winget') {
                command = chosen.length
                    ? chosen.map((id) => `winget install --exact --silent --accept-package-agreements --accept-source-agreements --id ${id}`).join('\n')
                    : '# pick some software above';
            } else {
                const manager = MANAGERS[system];
                const packages = chosen.join(' ');
                command = `${manager.update}\n${packages ? `${manager.install} ${packages}` : '# pick some software above'}`;
            }
            $('#post-output').textContent = command;
            $('#post-copy').dataset.copy = command;
        };
        const renderPicks = () => {
            if (system === 'winget') {
                picks.innerHTML = WINGET.map(([group, apps]) => `<h3 class="iso-label" style="margin-top:16px">${esc(tr(group))}</h3>
                    <div class="pkg-pick">${apps.map(([id, name]) => `<label class="tool-check"><input type="checkbox" value="${esc(id)}"> ${esc(name)}</label>`).join('')}</div>`).join('');
            } else {
                const column = MANAGERS[system].column;
                picks.innerHTML = `<p class="dim" style="margin-top:12px">${esc(MANAGERS[system].label)}</p><div class="pkg-pick">${LINUX
                    .map((row) => `<label class="tool-check"><input type="checkbox" value="${esc(row[column])}"${['git', 'curl & wget', 'vim', 'htop'].includes(row[0]) ? ' checked' : ''}> ${esc(row[0])}</label>`)
                    .join('')}</div>`;
            }
            output();
        };
        $('#post-os').addEventListener('click', (event) => {
            const button = event.target.closest('[data-post]');
            if (!button) return;
            system = button.dataset.post;
            $('#post-os').querySelectorAll('[data-post]').forEach((entry) => entry.setAttribute('aria-pressed', String(entry === button)));
            renderPicks();
        });
        picks.addEventListener('change', output);
        renderPicks();
    }

    /* ------------------------------------------------------------ API */

    function api() {
        const root = $('#api');
        if (!root) return;
        const origin = window.isoSite?.origin ?? location.origin;
        const example = `curl -s ${origin}/api/v1/index.json | jq -r '.products[] | "\\(.id)\\t\\(.latest)"'\ncurl -s ${origin}/api/v1/products/ubuntu.json | jq -r '.releases[0].files[] | "\\(.name)  \\(.sha256)  \\(.url)"'`;
        root.innerHTML = `
            <header class="tool-head"><span class="tool-id">[05]</span><h2 id="api-title">${esc(tr('JSON API'))}</h2></header>
            <p class="tool-lede">${esc(tr('The whole catalogue as static JSON, refreshed daily, open to any origin: releases, files, SHA-256, official URLs, mirrors and support dates.'))}</p>
            <table class="tool-table"><tbody>
                <tr><td><code>/api/v1/index.json</code></td><td>${esc(tr('Every product with its latest release'))}</td></tr>
                <tr><td><code>/api/v1/products/&lt;id&gt;.json</code></td><td>${esc(tr('One product: releases, files, checksums, mirrors'))}</td></tr>
                <tr><td><code>/feed.xml</code></td><td>${esc(tr('Atom feed of new releases'))}</td></tr>
            </tbody></table>
            <pre class="tool-output">${esc(example)}</pre>`;
    }

    sections.push(unattend, kms, postinstall, api);


    function boot() {
        verifier();
        sections.forEach((init) => init());
    }

    window.isoTools = { sections, esc, tr, load, $ };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
})();
