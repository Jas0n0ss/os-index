/* ==========================================================================
   Tool pages: virtual machine builder, unattended Windows install generator,
   post-install command builder and the JSON API reference.
   Each page includes only its own section; the shared script initialises the
   section whose root exists. Everything runs in the browser.
   ========================================================================== */
(() => {
    'use strict';

    const $ = (selector, root = document) => root.querySelector(selector);
    const tr = (text) => window.msdlI18n?.translate(text) ?? text;
    const esc = (value) =>
        String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const load = (url) => fetch(url, { cache: 'no-cache' }).then((response) => (response.ok ? response.json() : null)).catch(() => null);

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
    const officialUrl = (product, file) => {
        const base = product.sources?.official?.[file.tree];
        return base ? base + file.path : null;
    };

    /* ------------------------------------------------------- VM builder */

    const HYPERVISORS = {
        esxi: { label: 'VMware ESXi', hosts: ['windows', 'macos', 'linux'] },
        pve: { label: 'Proxmox VE', hosts: ['windows', 'macos', 'linux'] },
        workstation: { label: 'VMware Workstation', hosts: ['windows', 'macos', 'linux'] },
        vbox: { label: 'VirtualBox', hosts: ['windows', 'macos', 'linux'] },
    };

    const hostName = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };
    const safeName = (name) => name.replace(/[^A-Za-z0-9_-]/g, '') || 'vm';
    const windowsImage = (product, file) => product.platform === 'windows' || /windows/i.test(`${product.name} ${file.name}`);
    const windows11 = (product, file) => /windows\s*11/i.test(`${product.name} ${file.name}`);
    const serverImage = (product, file) => /server/i.test(`${product.name} ${file.name}`);
    const server2022 = (product, file) => /server\s*202[2-9]/i.test(`${product.name} ${file.name}`);

    // Platform-native guest OS ids. The builder has no edition picker, so the
    // product name is the best hint; the generated script says where to adjust it.
    const guestOsFor = (hyper, product, file) => {
        const win = windowsImage(product, file);
        if (!win) {
            if (hyper === 'esxi') return 'otherGuest64';
            if (hyper === 'pve') return 'l26';
            if (hyper === 'workstation') return 'other-64';
            return 'Linux_64';
        }
        if (hyper === 'esxi') {
            if (server2022(product, file)) return 'windows2022srvNext_64Guest';
            if (serverImage(product, file)) return 'windows2019srv_64Guest';
            return windows11(product, file) ? 'windows11_64Guest' : 'windows9_64Guest';
        }
        if (hyper === 'pve') {
            return windows11(product, file) || server2022(product, file) ? 'win11' : 'win10';
        }
        if (hyper === 'workstation') {
            if (server2022(product, file)) return 'windows2019srvnext-64';
            if (serverImage(product, file)) return 'windows2019srv-64';
            return windows11(product, file) ? 'windows11-64' : 'windows9-64';
        }
        return windows11(product, file) ? 'Windows11_64' : 'Windows10_64';
    };

    const scriptExtension = (hyper, host) => (hyper === 'pve' || host !== 'windows' ? 'sh' : 'ps1');
    const vmrunType = (host) => (host === 'macos' ? 'fusion' : 'ws');

    function esxiScript({ product, file, host, name, cpu, ram, disk }) {
        const safe = safeName(name);
        const guest = guestOsFor('esxi', product, file);
        const iso = file.name;
        const win11 = windows11(product, file);
        const vtpms = win11
            ? '\n# govc cannot add a vTPM; add one in the vSphere Client before powering on Windows 11.'
            : '';
        if (host === 'windows') {
            const secure = win11 ? '\ngovc device.boot -vm $VM -firmware efi -secure=true' : '';
            return `# VMware ESXi — run in PowerShell where govc is on PATH.
# The ISO must already be on the datastore; edit datastore1 and "VM Network" below.
$env:GOVC_URL = "https://esxi.example.com/sdk"
$env:GOVC_USERNAME = "root"
$env:GOVC_PASSWORD = "change-me"
$env:GOVC_INSECURE = "1"

$VM = "${safe}"
$ISO = "[datastore1] ISO/${iso}"
govc vm.create -on=false -g ${guest} -c ${cpu} -m ${ram * 1024} -disk ${disk}GB -disk-datastore datastore1 -net "VM Network" -net.adapter e1000e -firmware efi -iso $ISO $VM
govc device.boot -vm $VM -order "cdrom,disk"${secure}
govc vm.power -on $VM${vtpms}`;
        }
        const secure = win11 ? '\ngovc device.boot -vm "$VM" -firmware efi -secure=true' : '';
        return `# VMware ESXi — run where govc is installed.
# The ISO must already be on the datastore; edit datastore1 and "VM Network" below.
export GOVC_URL="https://esxi.example.com/sdk"
export GOVC_USERNAME="root"
export GOVC_PASSWORD="change-me"
export GOVC_INSECURE=1

VM="${safe}"
ISO="[datastore1] ISO/${iso}"
govc vm.create -on=false -g ${guest} -c ${cpu} -m ${ram * 1024} -disk ${disk}GB \\
  -disk-datastore datastore1 -net "VM Network" -net.adapter e1000e \\
  -firmware efi -iso "$ISO" "$VM"
govc device.boot -vm "$VM" -order "cdrom,disk"${secure}
govc vm.power -on "$VM"${vtpms}`;
    }

    function pveScript({ product, file, name, cpu, ram, disk }) {
        const safe = safeName(name);
        const guest = guestOsFor('pve', product, file);
        const win = windowsImage(product, file);
        const win11 = windows11(product, file) || server2022(product, file);
        const options = [
            `--name "${safe}"`,
            `--ostype ${guest}`,
            `--cores ${cpu}`,
            `--memory ${ram * 1024}`,
            '--scsihw virtio-scsi-single',
            `--scsi0 "local-lvm:${disk}"`,
            '--net0 "virtio,bridge=vmbr0"',
            '--agent enabled=1',
            '--ide2 "$ISO,media=cdrom"',
            '--boot order=ide2',
        ];
        if (win) {
            options.push('--ide0 "local:iso/virtio-win.iso,media=cdrom"');
            options.push('--machine q35 --bios ovmf --efidisk0 "local-lvm:1,efitype=4m,pre-enrolled-keys=1"');
            if (win11) options.push('--tpmstate0 "local-lvm:1,version=v2.0"');
        }
        return [
            '# Proxmox VE — run on the PVE node.',
            '# Or prefix each qm line with: ssh root@pve-node',
            '# Edit VMID, local-lvm and vmbr0 to match your node; the ISO must be in local:iso/.',
            'VMID=200',
            `ISO="local:iso/${file.name}"`,
            '# The second CD (ide0) is the VirtIO driver ISO for Windows.',
            `qm create "$VMID" ${options.join(' ')}`,
            'qm start "$VMID"',
        ].join('\n');
    }

    function workstationScript({ product, file, host, name, cpu, ram, disk }) {
        const safe = safeName(name);
        const guest = guestOsFor('workstation', product, file);
        const win11 = windows11(product, file);
        const vmx = [
            '.encoding = "UTF-8"',
            'config.version = "8"',
            'virtualHW.version = "20"',
            `displayName = "${safe}"`,
            `guestOS = "${guest}"`,
            `memsize = "${ram * 1024}"`,
            `numvcpus = "${cpu}"`,
            `cpuid.coresPerSocket = "${cpu}"`,
            'firmware = "efi"',
            ...(win11 ? ['uefi.secureBoot.enabled = "TRUE"', 'managedVM.autoAddVTPM = "software"'] : []),
            `nvram = "${safe}.nvram"`,
            'bios.bootDelay = "3000"',
            'bios.bootOrder = "cdrom,hdd"',
            'scsi0.present = "TRUE"',
            'scsi0.virtualDev = "lsisas1068"',
            'scsi0:0.present = "TRUE"',
            `scsi0:0.fileName = "${safe}.vmdk"`,
            'ide1:0.present = "TRUE"',
            'ide1:0.fileName = "$ISO"',
            'ide1:0.deviceType = "cdrom-image"',
            'ide1:0.startConnected = "TRUE"',
            'ethernet0.present = "TRUE"',
            'ethernet0.virtualDev = "e1000e"',
            'ethernet0.connectionType = "nat"',
            'ethernet0.addressType = "generated"',
            'ethernet0.startConnected = "TRUE"',
        ];
        const note = win11 ? '\n# Windows 11: Workstation auto-adds a software vTPM (managedVM.autoAddVTPM).' : '';
        if (host === 'windows') {
            return `# VMware Workstation — run in PowerShell in the folder with the ISO.
$Name = "${safe}"
$Iso = (Join-Path (Get-Location) "${file.name}")
vmware-vdiskmanager.exe -c -s ${disk}GB -a lsilogic -t 0 "$Name.vmdk"
$vmx = @"
${vmx.join('\n')}
"@
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path (Get-Location) "$Name.vmx"), $vmx, $utf8)
vmrun.exe -T ws start "$Name.vmx"${note}`;
        }
        return `# VMware Workstation/Fusion — run in the folder with the ISO.
NAME="${safe}"
ISO="$PWD/${file.name}"
vmware-vdiskmanager -c -s ${disk}GB -a lsilogic -t 0 "$NAME.vmdk"
cat > "$NAME.vmx" <<EOF
${vmx.join('\n')}
EOF
vmrun -T ${vmrunType(host)} start "$NAME.vmx"${note}`;
    }

    function virtualBoxScript({ product, file, host, name, cpu, ram, disk }) {
        const safe = safeName(name);
        const iso = file.name;
        const ostype = guestOsFor('vbox', product, file);
        return `# VirtualBox on ${hostName[host]} — run in the folder with ${iso}
VBoxManage createvm --name "${safe}" --ostype ${ostype} --register
VBoxManage modifyvm "${safe}" --memory ${ram * 1024} --cpus ${cpu} --firmware efi --nic1 nat
VBoxManage createmedium disk --filename "${safe}.vdi" --size ${disk * 1024}
VBoxManage storagectl "${safe}" --name SATA --add sata --controller IntelAhci
VBoxManage storageattach "${safe}" --storagectl SATA --port 0 --type hdd --medium "${safe}.vdi"
VBoxManage storageattach "${safe}" --storagectl SATA --port 1 --type dvddrive --medium "${iso}"
VBoxManage startvm "${safe}"`;
    }

    function vmScript(context) {
        if (context.hyper === 'esxi') return esxiScript(context);
        if (context.hyper === 'pve') return pveScript(context);
        if (context.hyper === 'workstation') return workstationScript(context);
        return virtualBoxScript(context);
    }

    function vmBuilder() {
        const root = $('#vm-builder');
        if (!root) return;
        root.innerHTML = `
            <header class="tool-head"><h2 id="vm-builder-title">${esc(tr('Virtual machine builder'))}</h2></header>
            <p class="tool-lede">${esc(tr('Pick an image, a hypervisor and the resources; get a create-and-boot script for that platform.'))}</p>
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
            <p class="vm-desktop-note" id="vm-desktop-note">${esc(tr('One click? The desktop helper downloads the ISO, verifies it and opens the script in a terminal.'))} <a href="https://github.com/Jas0n0ss/os-index/releases/latest" target="_blank" rel="noreferrer noopener">${esc(tr('Get the helper'))}</a></p>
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
                if (current?.hyper === 'esxi' || current?.hyper === 'pve') {
                    progressEl.textContent = tr('ESXi and Proxmox VE need the ISO on the target storage; use Download script.');
                    return;
                }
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
            const hyper = hyperSelect.value;
            const remote = hyper === 'esxi' || hyper === 'pve';
            const filename = `${($('#vm-name').value || 'vm').replace(/[^A-Za-z0-9_-]/g, '') || 'vm'}-${hyper}.${scriptExtension(hyper, hostSelect.value)}`;
            $('#vm-download').dataset.filename = filename;
            $('#vm-copy').dataset.copy = script;
            const targetHint = hyper === 'pve'
                ? ' · shell script for the PVE node; ISO must be in its ISO storage'
                : hyper === 'esxi'
                    ? ' · ISO must be on the datastore'
                    : '';
            $('#vm-hint').textContent = `${product.name} ${release.label} · ${file.name}${targetHint}`;
            if (!desktop) desktopNote.hidden = remote;
            current = {
                script,
                filename,
                host: hostSelect.value,
                hyper,
                iso: { url: officialUrl(product, file), name: file.name, sha256: file.sha256 ?? null },
            };
            createButton.hidden = !(desktop && current.iso.url && !remote);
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

    sections.push(vmBuilder, unattend, postinstall, api);


    function boot() {
        sections.forEach((init) => init());
    }

    window.isoTools = { sections, esc, tr, load, $ };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
})();
