/* ==========================================================================
   Toolbox (tools.html): ISO verifier, unattended Windows install generator,
   post-install command builder, JSON API reference.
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
    let knownByName = null; // file name → description
    async function knownChecksums() {
        if (known) return known;
        known = new Map();
        knownByName = new Map();
        const iso = await load('data/iso.json');
        for (const product of iso?.products ?? []) {
            for (const version of product.versions) {
                for (const file of version.files ?? []) {
                    const entry = { product, version, file, page: `iso.html?id=${encodeURIComponent(product.id)}&v=${encodeURIComponent(version.id)}` };
                    if (file.sha256) known.set(file.sha256, entry);
                    if (file.name) knownByName.set(file.name, entry);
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
                const today = new Date().toISOString().slice(0, 10);
                if (match.version.eol && match.version.eol < today) {
                    const newest = match.product.versions?.[0];
                    lines.push(`<p class="bad-line">! ${esc(tr('This release reached end of life on'))} ${esc(match.version.eol)}. ${newest && newest.id !== match.version.id ? `${esc(tr('The current release is'))} <a href="${esc(pageOf(match.product))}">${esc(newest.label)}</a>.` : ''}</p>`);
                } else if (match.version.eol) {
                    lines.push(`<p class="dim">${esc(tr('Support ends'))} ${esc(match.version.eol)}.</p>`);
                }
            } else if (!want) {
                const same = lastFile && knownByName?.get(lastFile.name);
                if (same) {
                    lines.push(`<p class="bad-line">✗ ${esc(tr('The official file with this name has a different checksum.'))}</p>`);
                    lines.push(`<p class="dim">${esc(tr('Expected'))} <span class="mono">${esc(same.file.sha256 ?? '')}</span> — <a href="${esc(same.page)}">${esc(same.product.name)} ${esc(same.version.label)}</a>. ${esc(tr('Re-download it, or try another mirror on the product page.'))}</p>`);
                } else {
                    lines.push(`<p class="dim">${esc(tr('Not one of the images in this index. Paste the vendor’s checksum above to compare.'))}</p>`);
                }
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

    /* ---------------------------------------- unattended Windows install */

    const LOCALES = [
        ['en-US', 'English (United States)', 'Pacific Standard Time'],
        ['en-GB', 'English (United Kingdom)', 'GMT Standard Time'],
        ['zh-CN', 'Chinese (Simplified)', 'China Standard Time'],
        ['zh-TW', 'Chinese (Traditional)', 'Taipei Standard Time'],
        ['ja-JP', 'Japanese', 'Tokyo Standard Time'],
        ['ko-KR', 'Korean', 'Korea Standard Time'],
        ['de-DE', 'German', 'W. Europe Standard Time'],
        ['fr-FR', 'French', 'Romance Standard Time'],
        ['es-ES', 'Spanish', 'Romance Standard Time'],
        ['ru-RU', 'Russian', 'Russian Standard Time'],
        ['pt-BR', 'Portuguese (Brazil)', 'E. South America Standard Time'],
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
            <header class="tool-head"><h2 id="unattend-title">${esc(tr('Unattended Windows install'))}</h2></header>
            <p class="tool-lede">${esc(tr('Builds an autounattend.xml: copy it to the root of your Windows USB stick and setup answers its own questions. Generated in your browser; the password stays on this page.'))}</p>
            <form class="tool-form" id="ua-form">
                <div class="tool-grid">
                    <label><span>${esc(tr('Edition'))}</span><select name="edition">${EDITIONS.map((edition) => `<option value="${esc(edition)}">${esc(tr(edition))}</option>`).join('')}</select></label>
                    <label><span>${esc(tr('Architecture'))}</span><select name="arch"><option value="amd64">x64</option><option value="arm64">Arm64</option></select></label>
                    <label><span>${esc(tr('Language and region'))}</span><select name="locale">${LOCALES.map(([code, label]) => `<option value="${code}">${esc(tr(label))} (${code})</option>`).join('')}</select></label>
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
        ['Browsers', [['Google.Chrome', 'Chrome'], ['Mozilla.Firefox', 'Firefox'], ['Brave.Brave', 'Brave'], ['Microsoft.Edge', 'Edge']]],
        ['Essentials', [['7zip.7zip', '7-Zip'], ['RARLab.WinRAR', 'WinRAR'], ['M2Team.NanaZip', 'NanaZip'], ['voidtools.Everything', 'Everything'], ['Microsoft.PowerToys', 'PowerToys'], ['FilesCommunity.Files', 'Files app'], ['QL-Win.QuickLook', 'QuickLook'], ['Notepad++.Notepad++', 'Notepad++'], ['ShareX.ShareX', 'ShareX'], ['Adobe.Acrobat.Reader.64-bit', 'Acrobat Reader']]],
        ['Development', [['Microsoft.VisualStudioCode', 'VS Code'], ['Git.Git', 'Git'], ['Microsoft.WindowsTerminal', 'Windows Terminal'], ['Microsoft.PowerShell', 'PowerShell 7'], ['Python.Python.3.12', 'Python 3.12'], ['OpenJS.NodeJS.LTS', 'Node.js LTS'], ['GoLang.Go', 'Go'], ['Rustlang.Rustup', 'Rust'], ['Docker.DockerDesktop', 'Docker Desktop'], ['JetBrains.Toolbox', 'JetBrains Toolbox'], ['WiresharkFoundation.Wireshark', 'Wireshark'], ['Postman.Postman', 'Postman'], ['dbeaver.dbeaver', 'DBeaver'], ['PuTTY.PuTTY', 'PuTTY'], ['WinSCP.WinSCP', 'WinSCP']]],
        ['Communication', [['Discord.Discord', 'Discord'], ['Telegram.TelegramDesktop', 'Telegram'], ['OpenWhisperSystems.Signal', 'Signal'], ['Microsoft.Teams', 'Teams'], ['Tencent.WeChat', 'WeChat'], ['Zoom.Zoom', 'Zoom'], ['SlackTechnologies.Slack', 'Slack']]],
        ['Media', [['VideoLAN.VLC', 'VLC'], ['OBSProject.OBSStudio', 'OBS Studio'], ['Spotify.Spotify', 'Spotify'], ['GIMP.GIMP', 'GIMP'], ['KDE.Krita', 'Krita'], ['BlenderFoundation.Blender', 'Blender'], ['HandBrake.HandBrake', 'HandBrake'], ['Audacity.Audacity', 'Audacity']]],
        ['Download managers', [['SoftDeluxe.FreeDownloadManager', 'Free Download Manager'], ['agalwood.Motrix', 'Motrix'], ['GopeedLab.Gopeed', 'Gopeed'], ['aria2.aria2', 'aria2'], ['yt-dlp.yt-dlp', 'yt-dlp']]],
        ['System', [['CPUID.CPU-Z', 'CPU-Z'], ['REALiX.HWiNFO', 'HWiNFO'], ['CrystalDewWorld.CrystalDiskInfo', 'CrystalDiskInfo'], ['Microsoft.Sysinternals.ProcessExplorer', 'Process Explorer'], ['WinMerge.WinMerge', 'WinMerge'], ['Rufus.Rufus', 'Rufus'], ['Ventoy.Ventoy', 'Ventoy'], ['KeePassXC.KeePassXC', 'KeePassXC'], ['Bitwarden.Bitwarden', 'Bitwarden'], ['Valve.Steam', 'Steam']]],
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
        ['aria2 (CLI)', 'aria2', 'aria2', 'aria2', 'aria2'],
        ['yt-dlp', 'yt-dlp', 'yt-dlp', 'yt-dlp', 'yt-dlp'],
        ['Network tools', 'net-tools dnsutils', 'net-tools bind-utils', 'net-tools bind', 'net-tools-deprecated bind-utils'],
        ['neovim', 'neovim', 'neovim', 'neovim', 'neovim'],
        ['ripgrep', 'ripgrep', 'ripgrep', 'ripgrep', 'ripgrep'],
        ['fzf', 'fzf', 'fzf', 'fzf', 'fzf'],
        ['Go', 'golang', 'golang', 'go', 'go'],
        ['Rust', 'rustc cargo', 'rust cargo', 'rust', 'rust cargo'],
        ['Node.js', 'nodejs npm', 'nodejs npm', 'nodejs npm', 'nodejs npm'],
        ['7-Zip', 'p7zip-full', 'p7zip', 'p7zip', 'p7zip'],
        ['VLC', 'vlc', 'vlc', 'vlc', 'vlc'],
        ['GIMP', 'gimp', 'gimp', 'gimp', 'gimp'],
        ['LibreOffice', 'libreoffice', 'libreoffice', 'libreoffice-fresh', 'libreoffice'],
        ['Thunderbird', 'thunderbird', 'thunderbird', 'thunderbird', 'MozillaThunderbird'],
        ['Wireshark', 'wireshark', 'wireshark', 'wireshark-qt', 'wireshark'],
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
            <header class="tool-head"><h2 id="post-title">${esc(tr('Post-install commands'))}</h2></header>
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
            <header class="tool-head"><h2 id="api-title">${esc(tr('JSON API'))}</h2></header>
            <p class="tool-lede">${esc(tr('The whole catalogue as static JSON, refreshed daily, open to any origin: releases, files, SHA-256, official URLs, mirrors and support dates.'))}</p>
            <table class="tool-table"><tbody>
                <tr><td><code>/api/v1/index.json</code></td><td>${esc(tr('Every product with its latest release'))}</td></tr>
                <tr><td><code>/api/v1/products/&lt;id&gt;.json</code></td><td>${esc(tr('One product: releases, files, checksums, mirrors'))}</td></tr>
                <tr><td><code>/feed.xml</code></td><td>${esc(tr('Atom feed of new releases'))}</td></tr>
                <tr><td><code>/mcp</code></td><td>${esc(tr('MCP server for AI assistants: search, resolve a download, look up a checksum, list EOL releases'))}</td></tr>
                <tr><td><code>/llms.txt</code></td><td>${esc(tr('Map of the site for assistants, with the rules for citing it'))}</td></tr>
            </tbody></table>
            <pre class="tool-output">${esc(example)}</pre>`;
    }

    /* ------------------------------------------------- shared catalogue */

    let catalogueCache = null;
    const catalogue = () => (catalogueCache ??= load('data/iso.json'));
    const platformLabel = { linux: 'Linux', windows: 'Microsoft', database: 'Database', virt: 'Virtualisation', router: 'Router', tools: 'Tools' };
    const pageOf = (product) => `iso.html?id=${encodeURIComponent(product.id)}`;
    const officialUrl = (product, file) => {
        const base = product.sources?.official?.[file.tree];
        return base ? base + file.path : null;
    };
    const firstFile = (release) => (release?.files ?? [])[0] ?? null;

    /* --------------------------------------------------------- picker */

    const PICKER = {
        desktop: [
            ['linuxmint', 'The easiest switch from Windows; works out of the box'],
            ['ubuntu', 'Most software and guides; five years of support on LTS'],
            ['fedora', 'Newest kernel and desktop; for people who upgrade often'],
            ['windows-11', 'When you need Windows software or games'],
        ],
        server: [
            ['debian', 'Stable, no vendor tie-in; built for long-running services'],
            ['ubuntu', 'The widest LTS and cloud-image ecosystem'],
            ['rocky', 'When you need RHEL compatibility and long support'],
            ['almalinux', 'Community RHEL-compatible alternative'],
        ],
        nas: [
            ['truenas', 'ZFS, snapshots and a web UI out of the box'],
            ['debian', 'Roll your own Samba and Docker; full control'],
            ['ubuntu', 'Plenty of guides; good while learning'],
        ],
        router: [
            ['openwrt-x86', 'Turn an idle x86 mini PC into a router'],
            ['nanopi-r2s', 'Two quiet, fanless ports for a small router'],
            ['raspberry-pi-4b', 'Use a Pi you already have, plus a USB NIC'],
            ['asus-rt-be88u', 'A finished Wi-Fi 7 router'],
        ],
        dev: [
            ['debian', 'Containers, builds and a long-lived dev environment'],
            ['ubuntu', 'The fullest toolchain and documentation'],
            ['alpine', 'Tiny footprint for containers and old hardware'],
        ],
    };

    const archMatches = (product, arch) => {
        if (arch === 'any') return true;
        const files = (product.versions ?? []).flatMap((version) => version.files ?? []);
        if (!files.length) return true;
        return files.some((file) => {
            const value = String(file.arch ?? '').toLowerCase();
            return arch === 'x64' ? ['x64', 'x86_64', 'amd64'].includes(value) : ['arm64', 'aarch64'].includes(value);
        });
    };

    function picker() {
        const root = $('#picker');
        if (!root) return;
        root.innerHTML = `
            <header class="tool-head"><h2 id="picker-title">${esc(tr('Find the right image'))}</h2></header>
            <p class="tool-lede">${esc(tr('Three questions, then a short list from the catalogue. Each answer names the product, the release and the reason.'))}</p>
            <div class="wizard">
                <label class="iso-field"><span>${esc(tr('What is it for?'))}</span>
                    <select class="tool-input" id="pick-use">
                        <option value="desktop">${esc(tr('Desktop, everyday use'))}</option>
                        <option value="server">${esc(tr('Server or homelab'))}</option>
                        <option value="nas">${esc(tr('NAS and storage'))}</option>
                        <option value="router">${esc(tr('Router and firewall'))}</option>
                        <option value="dev">${esc(tr('Development and containers'))}</option>
                    </select></label>
                <label class="iso-field"><span>${esc(tr('Which machine?'))}</span>
                    <select class="tool-input" id="pick-arch">
                        <option value="x64">${esc(tr('x86-64 PC or laptop'))}</option>
                        <option value="arm64">${esc(tr('ARM board or Apple silicon'))}</option>
                        <option value="any">${esc(tr('Not sure'))}</option>
                    </select></label>
                <label class="iso-field"><span>${esc(tr('What matters most?'))}</span>
                    <select class="tool-input" id="pick-priority">
                        <option value="ease">${esc(tr('Works out of the box'))}</option>
                        <option value="stable">${esc(tr('Long-term support'))}</option>
                        <option value="latest">${esc(tr('Newest software'))}</option>
                    </select></label>
            </div>
            <div class="tool-actions"><button class="button" type="button" id="pick-go">${esc(tr('Recommend'))}</button></div>
            <div class="pick-results" id="pick-result" aria-live="polite"></div>`;

        $('#pick-go').addEventListener('click', async () => {
            const iso = await catalogue();
            const out = $('#pick-result');
            if (!iso) { out.innerHTML = `<p class="bad-line">${esc(tr('The catalogue could not be loaded.'))}</p>`; return; }
            const use = $('#pick-use').value;
            const arch = $('#pick-arch').value;
            const priority = $('#pick-priority').value;
            const rows = (PICKER[use] ?? [])
                .map(([id, reason]) => ({ product: iso.products.find((entry) => entry.id === id), reason }))
                .filter((row) => row.product && archMatches(row.product, arch));
            const ranked = [...rows].sort((a, b) => {
                if (priority === 'stable') return Number(Boolean(b.product.versions?.[0]?.lts)) - Number(Boolean(a.product.versions?.[0]?.lts));
                if (priority === 'latest') return (b.product.versions?.[0]?.released ?? '').localeCompare(a.product.versions?.[0]?.released ?? '');
                return 0;
            }).slice(0, 3);
            out.innerHTML = ranked.length
                ? ranked.map(({ product, reason }) => {
                    const latest = product.versions?.[0];
                    return `<a class="pick-card" href="iso.html?id=${encodeURIComponent(product.id)}">
                        <span class="pick-name">${window.isoLogoFor?.(product.id, 'mega-logo') ?? ''}${esc(tr(product.name))}</span>
                        <span class="pick-meta">${esc(latest?.label ?? '')} · ${esc(tr(platformLabel[product.platform]))}</span>
                        <span class="pick-why">${esc(tr(reason))}</span>
                    </a>`;
                }).join('')
                : `<p class="dim">${esc(tr('Nothing in the catalogue matches that combination yet.'))}</p>`;
        });
    }

    /* --------------------------------------------------------- recipe */

    function recipe() {
        const root = $('#recipe');
        if (!root) return;
        root.innerHTML = `
            <header class="tool-head"><h2 id="recipe-title">${esc(tr('Install recipe'))}</h2></header>
            <p class="tool-lede">${esc(tr('Pick an image and the machine you will write it from; get a checklist with the download, the checksum, the write command and the post-install step.'))}</p>
            <div class="wizard">
                <label class="iso-field"><span>${esc(tr('Image'))}</span>
                    <select class="tool-input" id="recipe-product"></select></label>
                <label class="iso-field"><span>${esc(tr('Writing from'))}</span>
                    <select class="tool-input" id="recipe-host">
                        <option value="windows">Windows</option>
                        <option value="macos">macOS</option>
                        <option value="linux">Linux</option>
                    </select></label>
            </div>
            <div class="tool-actions">
                <button class="button" type="button" id="recipe-go">${esc(tr('Build the checklist'))}</button>
                <button class="link-button" type="button" id="recipe-copy" data-copy="">${esc(tr('Copy'))}</button>
            </div>
            <pre class="tool-output" id="recipe-out">${esc(tr('The checklist appears here.'))}</pre>`;

        const select = $('#recipe-product');
        catalogue().then((iso) => {
            if (!iso) return;
            const groups = {};
            for (const product of iso.products) {
                if (!(product.versions ?? []).some((version) => (version.files ?? []).length || (version.links ?? []).length)) continue;
                (groups[product.platform] ??= []).push(product);
            }
            select.innerHTML = Object.entries(groups).map(([platform, items]) => `<optgroup label="${esc(tr(platformLabel[platform]))}">${items.map((product) => `<option value="${esc(product.id)}">${esc(tr(product.name))}</option>`).join('')}</optgroup>`).join('');
        });

        const build = async () => {
            const iso = await catalogue();
            const product = iso?.products.find((entry) => entry.id === select.value);
            const release = product?.versions?.[0];
            if (!product || !release) return;
            const file = firstFile(release);
            const url = file ? officialUrl(product, file) : release.links?.[0]?.url;
            const name = file?.name ?? release.links?.[0]?.label ?? product.name;
            const host = $('#recipe-host').value;
            const checksum = file?.sha256
                ? host === 'windows'
                    ? `Get-FileHash -Algorithm SHA256 .\\${name}   # must equal ${file.sha256}`
                    : `sha256sum ${name}   # must equal ${file.sha256}`
                : null;
            const write = host === 'windows'
                ? `Write the stick with Rufus (rufus.ie) or Ventoy (ventoy.net): choose ${name}, confirm the USB device, start.`
                : host === 'macos'
                    ? `diskutil list\n# note the disk number, e.g. /dev/disk4\ndiskutil unmountDisk /dev/disk4\nsudo dd if=${name} of=/dev/rdisk4 bs=4m status=progress`
                    : `lsblk   # find the USB device, e.g. /dev/sdX\nsudo dd if=${name} of=/dev/sdX bs=4M status=progress oflag=sync`;
            const lines = [
                `# ${product.name} ${release.label} — install recipe`,
                '',
                `1. Download ${name}${file?.size ? ` (${formatSize(file.size)})` : ''}`,
                `   ${url ?? '(see the product page)'}`,
                file?.sha256 ? `   sha256: ${file.sha256}` : '',
                '',
                `2. Verify the download`,
                checksum ? `   ${checksum}` : '   This product is distributed from the vendor page; check the hash there.',
                '',
                `3. Write the USB stick (from ${host})`,
                write.split('\n').map((line) => `   ${line}`).join('\n'),
                '',
                '4. Boot the target machine from the stick and install.',
                product.kind === 'installer'
                    ? '   This is an installer; follow the vendor wizard.'
                    : '   The installer starts directly from the image.',
                '',
                '5. After the install',
                `   Post-install commands: https://os.404x.io/tools.html#postinstall`,
                `   Windows unattended install: https://os.404x.io/tools.html#unattend`,
                `   Product page: https://os.404x.io/${pageOf(product)}`,
            ];
            const text = lines.join('\n');
            $('#recipe-out').textContent = text;
            $('#recipe-copy').dataset.copy = text;
        };
        $('#recipe-go').addEventListener('click', build);
    }

    /* ------------------------------------------------------ router match */

    function routerMatch() {
        const root = $('#router-match');
        if (!root) return;
        root.innerHTML = `
            <header class="tool-head"><h2 id="router-title">${esc(tr('Router firmware matcher'))}</h2></header>
            <p class="tool-lede">${esc(tr('Pick the exact model. Firmware for another model can brick the router — the list only contains builds published for this device.'))}</p>
            <label class="iso-field"><span>${esc(tr('Device'))}</span><select class="tool-input" id="router-device"></select></label>
            <div id="router-result"></div>`;
        const select = $('#router-device');
        catalogue().then((iso) => {
            if (!iso) return;
            const devices = iso.products.filter((product) => product.platform === 'router');
            select.innerHTML = devices.map((product) => `<option value="${esc(product.id)}">${esc(product.name)}</option>`).join('');
            const render = () => {
                const product = devices.find((entry) => entry.id === select.value);
                const rows = (product?.versions ?? []).map((version) => {
                    const risk = /beta|alpha/i.test(`${version.label} ${version.id}`) ? 'beta' : /gpl/i.test(version.label) ? 'source' : 'stable';
                    const links = (version.links ?? []).map((link) => `<a class="link-button" href="${esc(link.url)}" target="_blank" rel="noreferrer noopener">${esc(tr(link.label))}</a>`).join(' ');
                    return `<div class="router-row"><strong>${esc(version.label)}</strong><span class="tag tag-${risk === 'beta' ? 'gated' : 'cn'}">${esc(tr(risk === 'beta' ? 'Beta' : risk === 'source' ? 'Source only' : 'Stable'))}</span><span class="router-links">${links}</span></div>`;
                }).join('');
                $('#router-result').innerHTML = rows + `
                    <div class="tool-note">
                        <p><strong>${esc(tr('Before flashing'))}</strong></p>
                        <ol>
                            <li>${esc(tr('Confirm the model number on the label, not just the marketing name.'))}</li>
                            <li>${esc(tr('Back up the current configuration and note how to reach the recovery mode (TFTP or vendor tool).'))}</li>
                            <li>${esc(tr('Use a wired connection and do not cut power during the write.'))}</li>
                            <li>${esc(tr('Keep a copy of the stock firmware for the way back.'))}</li>
                        </ol>
                    </div>`;
            };
            select.addEventListener('change', render);
            render();
        });
    }

    /* ------------------------------------------------------ watchlist */

    function watchlist() {
        const root = $('#watchlist');
        if (!root) return;
        root.innerHTML = `
            <header class="tool-head"><h2 id="watch-title">${esc(tr('Watchlist'))}</h2></header>
            <p class="tool-lede">${esc(tr('Tick the products you run. The digest shows releases and end-of-life dates that are new since your last visit. The list stays in this browser.'))}</p>
            <div class="watch-grid" id="watch-grid"></div>
            <div class="tool-actions">
                <button class="button" type="button" id="watch-save">${esc(tr('Save watchlist'))}</button>
                <button class="link-button" type="button" id="watch-digest">${esc(tr('Build digest'))}</button>
                <button class="link-button" type="button" id="watch-read">${esc(tr('Mark as read'))}</button>
            </div>
            <div id="watch-result"></div>`;

        const KEY = 'iso-watchlist';
        const SEEN = 'iso-watchlist-seen';
        const readList = () => {
            try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; }
        };
        const writeList = (ids) => localStorage.setItem(KEY, JSON.stringify(ids));
        const chosen = new Set(readList());

        catalogue().then((iso) => {
            if (!iso) return;
            const byPlatform = {};
            for (const product of iso.products) (byPlatform[product.platform] ??= []).push(product);
            $('#watch-grid').innerHTML = Object.entries(byPlatform).map(([platform, items]) => `
                <fieldset class="watch-group"><legend>${esc(tr(platformLabel[platform]))}</legend>
                    ${items.map((product) => `<label class="tool-check"><input type="checkbox" value="${esc(product.id)}"${chosen.has(product.id) ? ' checked' : ''}> ${esc(tr(product.name))}</label>`).join('')}
                </fieldset>`).join('');
            $('#watch-grid').addEventListener('change', (event) => {
                const input = event.target.closest('input[type=checkbox]');
                if (!input) return;
                if (input.checked) chosen.add(input.value); else chosen.delete(input.value);
            });
        });

        $('#watch-save').addEventListener('click', () => {
            writeList([...chosen]);
            $('#watch-result').innerHTML = `<p class="ok-line">${esc(tr('Saved'))} · ${chosen.size} ${esc(tr('products'))}</p>`;
        });

        $('#watch-read').addEventListener('click', () => {
            localStorage.setItem(SEEN, new Date().toISOString());
            $('#watch-result').innerHTML = `<p class="dim">${esc(tr('Marked as read.'))}</p>`;
        });

        $('#watch-digest').addEventListener('click', async () => {
            const iso = await catalogue();
            const log = await load('data/releases.json');
            if (!iso) return;
            const ids = new Set(readList().length ? readList() : [...chosen]);
            const seen = localStorage.getItem(SEEN) ?? '';
            const fresh = (log?.entries ?? [])
                .filter((entry) => ids.has(entry.product) && (!seen || entry.seen > seen))
                .sort((a, b) => String(b.released).localeCompare(String(a.released)))
                .slice(0, 20);
            const today = new Date().toISOString().slice(0, 10);
            const cutoff = new Date(Date.now() + 180 * 86400_000).toISOString().slice(0, 10);
            const eol = [];
            for (const product of iso.products) {
                if (!ids.has(product.id)) continue;
                for (const version of product.versions ?? []) {
                    if (version.eol && version.eol <= cutoff) eol.push({ product, version, ended: version.eol < today });
                }
            }
            $('#watch-result').innerHTML = `
                ${seen ? `<p class="dim">${esc(tr('Last read'))}: ${esc(seen.slice(0, 16).replace('T', ' '))} UTC</p>` : ''}
                <h3 class="iso-label">${esc(tr('New releases'))}</h3>
                ${fresh.length ? `<ul class="watch-list">${fresh.map((entry) => `<li><a href="${esc(entry.url)}">${esc(entry.name)} ${esc(entry.version)}</a> <span class="dim">${esc(entry.released ?? '')}</span></li>`).join('')}</ul>` : `<p class="dim">${esc(tr('Nothing new since your last visit.'))}</p>`}
                <h3 class="iso-label">${esc(tr('End of life within 180 days'))}</h3>
                ${eol.length ? `<ul class="watch-list">${eol.map(({ product, version, ended }) => `<li><a href="${esc(pageOf(product))}">${esc(product.name)} ${esc(version.label)}</a> <span class="${ended ? 'bad-line' : 'dim'}">${esc(version.eol)}${ended ? ` · ${esc(tr('ended'))}` : ''}</span></li>`).join('')}</ul>` : `<p class="dim">${esc(tr('None of the watched products is near end of life.'))}</p>`}`;
        });
    }

    /* ------------------------------------------------- download managers */

    const DOWNLOAD_MANAGERS = [
        ['Mister Download Manager', 'IDM-style multi-connection downloads, torrents and video in one list.', 'GPL-3.0', 'Windows · macOS · Linux', 'https://misterdownloadmanager.com', 'https://github.com/anefzaoui/misterdownloadmanager'],
        ['Free Download Manager', 'Browser integration, resume and a scheduler; a long-standing free option.', 'Freeware', 'Windows · macOS · Linux', 'https://www.freedownloadmanager.org', null],
        ['Motrix', 'Clean cross-platform client for HTTP, BitTorrent, magnet and video links.', 'MIT', 'Windows · macOS · Linux', 'https://motrix.app', 'https://github.com/agalwood/Motrix'],
        ['Gopeed', 'Fast multi-protocol downloader with a light desktop UI and an extension API.', 'GPL-3.0', 'Windows · macOS · Linux · Android', 'https://gopeed.com', 'https://github.com/GopeedLab/gopeed'],
        ['aria2', 'The command-line engine behind many GUIs: one file, many connections.', 'GPL-2.0', 'All platforms', 'https://aria2.github.io', 'https://github.com/aria2/aria2'],
        ['yt-dlp', 'Video and audio from a URL, with format selection and resume.', 'Unlicense', 'All platforms', 'https://github.com/yt-dlp/yt-dlp', 'https://github.com/yt-dlp/yt-dlp'],
        ['Persepolis', 'A Linux desktop GUI for aria2 with scheduling and browser capture.', 'GPL-3.0', 'Linux', 'https://persepolisdm.github.io', 'https://github.com/persepolisdm/persepolis'],
        ['Xtreme Download Manager', 'Browser-aware downloader with a video grabber; Windows, Linux and macOS.', 'GPL-2.0', 'Windows · Linux · macOS', 'https://subhra74.github.io/xdm/', 'https://github.com/subhra74/xdm'],
    ];

    function downloadManagers() {
        const root = $('#download-managers');
        if (!root) return;
        root.innerHTML = `
            <header class="tool-head"><h2 id="download-managers-title">${esc(tr('Download managers'))}</h2></header>
            <p class="tool-lede">${esc(tr('Free tools for files a browser tab gives up on: resume, queues and several connections per file. The first five also have a winget id in the picker above.'))}</p>
            <div class="dm-grid">
                ${DOWNLOAD_MANAGERS.map(([name, note, license, platforms, site, repo]) => `
                    <article class="dm-card">
                        <h3>${esc(name)}</h3>
                        <p>${esc(tr(note))}</p>
                        <p class="dm-meta"><span>${esc(license)}</span><span>${esc(platforms)}</span></p>
                        <p class="dm-links"><a class="link-button" href="${esc(site)}" target="_blank" rel="noreferrer noopener">${esc(tr('Site'))}</a>${repo ? `<a class="link-button" href="${esc(repo)}" target="_blank" rel="noreferrer noopener">GitHub</a>` : ''}</p>
                    </article>`).join('')}
            </div>`;
    }

    /* ------------------------------------------------------- VM builder */

    const HYPERVISORS = {
        qemu: { label: 'QEMU', hosts: ['windows', 'macos', 'linux'] },
        hyperv: { label: 'Hyper-V', hosts: ['windows'] },
        vbox: { label: 'VirtualBox', hosts: ['windows', 'macos', 'linux'] },
        virt: { label: 'virt-install (KVM)', hosts: ['linux'] },
    };

    const hostName = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };

    function vmScript({ product, file, host, hyper, name, cpu, ram, disk }) {
        const iso = file.name;
        const qemuArch = /arm64|aarch64/.test(file.arch) ? 'aarch64' : 'x86_64';
        const safe = name.replace(/[^A-Za-z0-9_-]/g, '') || 'vm';
        if (hyper === 'qemu') {
            const accel = host === 'windows' ? 'whpx' : host === 'macos' ? 'hvf' : 'kvm';
            const head = host === 'windows'
                ? `qemu-img create -f qcow2 "${safe}.qcow2" ${disk}G\nqemu-system-${qemuArch} -accel ${accel} -m ${ram * 1024} -smp ${cpu} -drive file="${safe}.qcow2",if=virtio -cdrom "${iso}" -boot d -nic user,model=virtio-net-pci -display default`
                : `qemu-img create -f qcow2 '${safe}.qcow2' ${disk}G\nqemu-system-${qemuArch} -accel ${accel} -m ${ram * 1024} -smp ${cpu} \\\n  -drive file='${safe}.qcow2',if=virtio -cdrom '${iso}' -boot d \\\n  -nic user,model=virtio-net-pci -display default`;
            return `# QEMU on ${hostName[host]} — run in the folder with ${iso}\n${head}`;
        }
        if (hyper === 'hyperv') {
            return `# Hyper-V on Windows — run as Administrator in the folder with ${iso}\n$vm = "${safe}"\nNew-VM -Name $vm -Generation 2 -MemoryStartupBytes ${ram}GB -NewVHDPath "$PWD\\${safe}.vhdx" -NewVHDSizeBytes ${disk}GB\nSet-VMProcessor $vm -Count ${cpu}\nSet-VMMemory $vm -StartupBytes ${ram}GB -DynamicMemoryEnabled $true\nAdd-VMDvdDrive -VMName $vm -Path "$PWD\\${iso}"\nSet-VMFirmware $vm -FirstBootDevice (Get-VMDvdDrive -VMName $vm) -SecureBootTemplate MicrosoftUEFICertificateAuthority\nStart-VM $vm`;
        }
        if (hyper === 'vbox') {
            const ostype = product.platform === 'windows' || /windows/i.test(iso) ? 'Windows11_64' : 'Linux_64';
            return `# VirtualBox on ${hostName[host]} — run in the folder with ${iso}\nVBoxManage createvm --name "${safe}" --ostype ${ostype} --register\nVBoxManage modifyvm "${safe}" --memory ${ram * 1024} --cpus ${cpu} --firmware efi --nic1 nat\nVBoxManage createmedium disk --filename "${safe}.vdi" --size ${disk * 1024}\nVBoxManage storagectl "${safe}" --name SATA --add sata --controller IntelAhci\nVBoxManage storageattach "${safe}" --storagectl SATA --port 0 --type hdd --medium "${safe}.vdi"\nVBoxManage storageattach "${safe}" --storagectl SATA --port 1 --type dvddrive --medium "${iso}"\nVBoxManage startvm "${safe}"`;
        }
        return `# virt-install on Linux — run in the folder with ${iso}\nsudo virt-install --name "${safe}" --memory ${ram * 1024} --vcpus ${cpu} \\\n  --disk size=${disk},format=qcow2 --cdrom "$PWD/${iso}" \\\n  --os-variant detect=on,require=off --graphics spice --boot uefi`;
    }

    function vmBuilder() {
        const root = $('#vm-builder');
        if (!root) return;
        root.innerHTML = `
            <header class="tool-head"><h2 id="vm-builder-title">${esc(tr('Virtual machine builder'))}</h2></header>
            <p class="tool-lede">${esc(tr('Pick an image, a hypervisor and the resources; get a script that creates the VM and boots the installer. Run it in the folder that holds the ISO.'))}</p>
            <div class="wizard">
                <label class="iso-field"><span>${esc(tr('Image'))}</span><select class="tool-input" id="vm-product"></select></label>
                <label class="iso-field"><span>${esc(tr('Host'))}</span>
                    <select class="tool-input" id="vm-host">
                        <option value="windows">Windows</option>
                        <option value="macos">macOS</option>
                        <option value="linux">Linux</option>
                    </select></label>
                <label class="iso-field"><span>${esc(tr('Hypervisor'))}</span><select class="tool-input" id="vm-hyper"></select></label>
                <label class="iso-field"><span>${esc(tr('Name'))}</span><input class="tool-input" id="vm-name" value="lab" spellcheck="false"></label>
                <label class="iso-field"><span>${esc(tr('vCPUs'))}</span><input class="tool-input" id="vm-cpu" type="number" min="1" max="64" value="4"></label>
                <label class="iso-field"><span>${esc(tr('RAM (GB)'))}</span><input class="tool-input" id="vm-ram" type="number" min="1" max="512" value="4"></label>
                <label class="iso-field"><span>${esc(tr('Disk (GB)'))}</span><input class="tool-input" id="vm-disk" type="number" min="8" max="4096" value="40"></label>
            </div>
            <div class="tool-actions">
                <button class="button" type="button" id="vm-create" hidden>${esc(tr('Create VM now'))}</button>
                <button class="button" type="button" id="vm-download">${esc(tr('Download script'))}</button>
                <button class="link-button" type="button" id="vm-copy">${esc(tr('Copy'))}</button>
                <span class="dim" id="vm-hint"></span>
            </div>
            <p class="vm-desktop-note" id="vm-desktop-note">${esc(tr('One click? The desktop helper downloads the ISO, verifies it and opens the script in a terminal.'))} <a href="https://github.com/Jas0n0ss/os-index/actions/workflows/desktop.yml" target="_blank" rel="noreferrer noopener">${esc(tr('Get the helper'))}</a></p>
            <div class="vm-progress" id="vm-progress" role="status" aria-live="polite" hidden></div>
            <pre class="tool-output" id="vm-output" aria-live="polite">${esc(tr('The script appears here.'))}</pre>`;

        const productSelect = $('#vm-product');
        const hostSelect = $('#vm-host');
        const hyperSelect = $('#vm-hyper');
        const output = $('#vm-output');
        const desktop = window.osDesktop;
        const createButton = $('#vm-create');
        const progressEl = $('#vm-progress');
        const desktopNote = $('#vm-desktop-note');
        let iso = null;
        let current = null;

        if (desktop) {
            desktopNote.hidden = true;
            progressEl.hidden = false;
            progressEl.textContent = tr('Ready.');
            desktop.onProgress((event) => {
                if (event.phase === 'download') {
                    progressEl.textContent = `${tr('Downloading the ISO')} · ${event.percent ?? 0}%`;
                } else if (event.phase === 'create') {
                    progressEl.textContent = tr('Opening the terminal…');
                } else if (event.phase === 'error') {
                    progressEl.textContent = `${tr('Failed')}: ${event.text}`;
                }
            });
            createButton.addEventListener('click', async () => {
                if (!current?.iso?.url) {
                    progressEl.textContent = tr('This image has no direct URL to download.');
                    return;
                }
                createButton.disabled = true;
                createButton.textContent = tr('Working…');
                progressEl.textContent = tr('Starting…');
                const result = await desktop.createVM(current);
                createButton.disabled = false;
                createButton.textContent = tr('Create VM now');
                progressEl.textContent = result.ok
                    ? `${tr('Done')}: ${result.iso}`
                    : `${tr('Failed')}: ${result.error}`;
            });
        }

        const products = (data) => data.products.filter((product) => (product.versions ?? []).some((version) => (version.files ?? []).length));

        catalogue().then((data) => {
            if (!data) return;
            iso = data;
            const groups = {};
            for (const product of products(data)) (groups[product.platform] ??= []).push(product);
            productSelect.innerHTML = Object.entries(groups).map(([platform, items]) => `<optgroup label="${esc(tr(platformLabel[platform]))}">${items.map((product) => `<option value="${esc(product.id)}">${esc(tr(product.name))}</option>`).join('')}</optgroup>`).join('');
            syncHypervisors();
            render();
        });

        const syncHypervisors = () => {
            const host = hostSelect.value;
            const available = Object.entries(HYPERVISORS).filter(([, entry]) => entry.hosts.includes(host));
            hyperSelect.innerHTML = available.map(([id, entry]) => `<option value="${id}">${esc(entry.label)}</option>`).join('');
        };

        const render = () => {
            const product = iso?.products.find((entry) => entry.id === productSelect.value);
            const release = product?.versions?.[0];
            const file = release?.files?.[0];
            if (!product || !file) return;
            const script = vmScript({
                product,
                file,
                host: hostSelect.value,
                hyper: hyperSelect.value,
                name: $('#vm-name').value,
                cpu: Math.max(1, Math.min(64, Number($('#vm-cpu').value) || 4)),
                ram: Math.max(1, Math.min(512, Number($('#vm-ram').value) || 4)),
                disk: Math.max(8, Math.min(4096, Number($('#vm-disk').value) || 40)),
            });
            output.textContent = script;
            const filename = `${($('#vm-name').value || 'vm').replace(/[^A-Za-z0-9_-]/g, '') || 'vm'}-${hyperSelect.value}.${hostSelect.value === 'windows' ? 'ps1' : 'sh'}`;
            $('#vm-download').dataset.filename = filename;
            $('#vm-copy').dataset.copy = script;
            $('#vm-hint').textContent = `${product.name} ${release.label} · ${file.name}`;
            current = {
                script,
                filename,
                host: hostSelect.value,
                hyper: hyperSelect.value,
                iso: { url: officialUrl(product, file), name: file.name, sha256: file.sha256 ?? null },
            };
            createButton.hidden = !(desktop && current.iso.url);
        };

        hostSelect.addEventListener('change', () => { syncHypervisors(); render(); });
        for (const id of ['#vm-hyper', '#vm-product', '#vm-name', '#vm-cpu', '#vm-ram', '#vm-disk']) {
            $(id).addEventListener('input', render);
            $(id).addEventListener('change', render);
        }

        $('#vm-copy').addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(output.textContent);
                $('#vm-copy').textContent = tr('Copied');
                setTimeout(() => { $('#vm-copy').textContent = tr('Copy'); }, 1600);
            } catch { /* the download button still works */ }
        });

        $('#vm-download').addEventListener('click', () => {
            const filename = $('#vm-download').dataset.filename ?? 'vm.sh';
            const blob = new Blob([output.textContent], { type: 'text/plain;charset=utf-8' });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(link.href), 4000);
        });
    }

    sections.push(picker, recipe, routerMatch, watchlist, downloadManagers, vmBuilder, unattend, postinstall, api);


    function boot() {
        verifier();
        sections.forEach((init) => init());
    }

    window.isoTools = { sections, esc, tr, load, $ };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
})();
