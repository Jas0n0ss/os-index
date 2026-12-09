/* VM Deploy wizard — the browser only draws the wizard and asks the local
   bridge to validate/run a plan. The scripts remain the source of truth. */

(() => {
    'use strict';

    const TOKEN = document.querySelector('meta[name="vmd-token"]')?.content || '';
    const STORAGE_KEY = 'vmd-wizard-v1';
    const THEME_KEY = 'vmd-theme';

    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

    const state = {
        step: 1,
        maxStep: 1,
        platform: 'esxi',
        template: 'windows-11',
        name: 'win11-lab',
        hardware: { cpu: 4, ramGb: 8, diskGb: 64, firmware: 'efi', secureBoot: true, vtpm: true },
        byPlatform: {},
        validation: null,
        runId: null,
        pollTimer: null,
        pollFailures: 0,
    };

    let catalog = null;
    let validating = false;
    let deploying = false;
    let toastTimer = null;
    let validateTimer = null;

    const PLATFORM_ICONS = {
        esxi: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="6"/><rect x="3" y="14" width="18" height="6"/><path d="M7 7h.01M7 17h.01M12 7h5M12 17h5"/></svg>',
        pve: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/></svg>',
        workstation: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12"/><path d="M8 20h8M12 16v4"/><path d="M7 8h4M7 11h7"/></svg>',
    };

    const TEMPLATE_ICONS = {
        'windows-11': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/></svg>',
        'windows-10': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v14H4z"/><path d="M4 9h16M9 9v10"/></svg>',
        'windows-server-2022': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="7"/><rect x="3" y="14" width="18" height="7"/><path d="M7 6.5h.01M7 17.5h.01M12 6.5h5M12 17.5h5"/></svg>',
    };

    /* ------------------------------------------------------------- helpers */

    const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[character]));

    const attr = escapeHtml;

    function platformMeta(id = state.platform) {
        return catalog.platforms.find((entry) => entry.id === id);
    }

    function templateMeta(id = state.template) {
        return catalog.templates.find((entry) => entry.id === id);
    }

    function currentPlatform() {
        return state.byPlatform[state.platform];
    }

    function guestOs() {
        return templateMeta().guestOs[state.platform];
    }

    function platformDefaults(id) {
        const meta = platformMeta(id);
        const defaults = meta.defaults || {};
        return {
            host: defaults.host || '',
            user: defaults.user || (id === 'workstation' ? '' : 'root'),
            port: defaults.port || 22,
            passwordEnv: defaults.passwordEnv || (id === 'esxi' ? 'ESXI_PASSWORD' : ''),
            insecure: defaults.insecure !== false,
            password: '',
            datastore: defaults.datastore || '',
            diskFormat: defaults.diskFormat || 'thin',
            directory: defaults.directory || '',
            networkName: defaults.networkName || '',
            adapter: defaults.networkAdapter || 'e1000e',
            iso: '',
            virtioIso: '',
            mac: '',
            vmid: defaults.vmid || 200,
            hardwareVersion: defaults.hardwareVersion || 20,
            start: id !== 'esxi',
        };
    }

    function ensurePlatformState() {
        for (const entry of catalog.platforms) {
            const defaults = platformDefaults(entry.id);
            state.byPlatform[entry.id] = Object.assign(defaults, state.byPlatform[entry.id] || {});
            state.byPlatform[entry.id].password = '';
        }
    }

    function adapterValues(platformId) {
        return platformId === 'esxi'
            ? ['e1000e', 'e1000', 'vmxnet3']
            : ['e1000e', 'e1000', 'vmxnet3', 'virtio'];
    }

    function absoluteLocal(value) {
        const path = String(value || '').trim();
        if (!path) return path;
        if (path.startsWith('~') || path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')) {
            return path;
        }
        const root = catalog?.host?.root;
        if (!root) return path;
        return catalog.host.os === 'Windows'
            ? `${root}\\${path.replace(/\//g, '\\')}`
            : `${root}/${path.replace(/\\/g, '/')}`;
    }

    function slug(value) {
        return String(value || 'vm').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 48) || 'vm';
    }

    function formatGb(mb) {
        return `${Math.round((mb / 1024) * 10) / 10} GB`;
    }

    function formatMac(mac) {
        return mac ? mac : 'generated';
    }

    function toast(message, bad = false) {
        const element = $('#toast');
        if (!element) return;
        element.textContent = message;
        element.classList.toggle('bad', bad);
        element.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { element.hidden = true; }, 4200);
    }

    function setBusy(button, busy, label) {
        if (!button) return;
        button.classList.toggle('is-busy', busy);
        button.disabled = busy;
        const target = button.querySelector('.button-label');
        if (target && label) target.textContent = label;
    }

    /* ------------------------------------------------------------ rendering */

    function renderPlatformCards() {
        const tools = catalog.tools;
        const requirements = {
            esxi: [['govc', tools.govc]],
            pve: [['ssh', tools.ssh]],
            workstation: [['vmrun', tools.vmrun], ['vdisk', tools['vmware-vdiskmanager']]],
        };

        $('#platform-grid').innerHTML = catalog.platforms.map((entry, index) => {
            const active = entry.id === state.platform;
            const chips = requirements[entry.id].map(([name, path]) => (
                `<span class="tool-chip ${path ? 'is-ok' : 'is-bad'}">${escapeHtml(name)} ${path ? 'ready' : 'missing'}</span>`
            )).join('');
            return `
                <button type="button" class="platform-card ${active ? 'is-active' : ''}"
                    data-platform="${entry.id}" role="radio" aria-checked="${active}">
                    <span class="p-top">
                        <span class="p-index">0${index + 1}</span>
                        <span class="p-icon">${PLATFORM_ICONS[entry.id]}</span>
                    </span>
                    <span class="p-name">${escapeHtml(entry.label)}</span>
                    <span class="p-driver">${escapeHtml(entry.driver)} · ${escapeHtml(entry.transport)}</span>
                    <span class="tool-row">${chips}</span>
                    <span class="p-req">${escapeHtml(entry.requirements[0])}</span>
                </button>`;
        }).join('');
    }

    function renderConnection() {
        const meta = platformMeta();
        const current = currentPlatform();
        const container = $('#connection-fields');

        if (meta.id === 'workstation') {
            const found = catalog.tools.vmrun && catalog.tools['vmware-vdiskmanager'];
            container.innerHTML = `
                <div class="field span-2">
                    <div class="callout ${found ? '' : 'warn'}">
                        <strong>Local hypervisor.</strong> Workstation has no remote connection. The script writes the
                        <code>.vmx</code> and <code>.vmdk</code> on this machine and starts them with
                        <code>vmrun</code>.
                        <br><br>
                        vmrun: <code>${escapeHtml(catalog.tools.vmrun || 'not found on PATH')}</code><br>
                        vmware-vdiskmanager: <code>${escapeHtml(catalog.tools['vmware-vdiskmanager'] || 'not found on PATH')}</code>
                    </div>
                </div>`;
            return;
        }

        if (meta.id === 'esxi') {
            container.innerHTML = `
                <div class="field">
                    <label for="conn-host">Host</label>
                    <input class="input" id="conn-host" data-scope="platform" data-bind="host"
                        data-type="string" value="${attr(current.host)}" placeholder="esxi.lab.local" spellcheck="false">
                    <p class="hint">ESXi host or vCenter FQDN/IP. The script connects over HTTPS.</p>
                    <p class="field-error" data-error-for="host"></p>
                </div>
                <div class="field">
                    <label for="conn-user">User</label>
                    <input class="input" id="conn-user" data-scope="platform" data-bind="user"
                        data-type="string" value="${attr(current.user)}" placeholder="root" spellcheck="false">
                    <p class="hint">An account that may create and power on VMs.</p>
                    <p class="field-error" data-error-for="user"></p>
                </div>
                <div class="field">
                    <label for="conn-password">Password <span class="opt">(optional)</span></label>
                    <input class="input" id="conn-password" type="password" autocomplete="new-password"
                        data-scope="platform" data-bind="password" data-type="string" placeholder="prefer the environment variable">
                    <p class="hint">Kept in memory for this run; never written to the plan.</p>
                </div>
                <div class="field">
                    <label for="conn-password-env">Password environment variable</label>
                    <input class="input" id="conn-password-env" data-scope="platform" data-bind="passwordEnv"
                        data-type="string" value="${attr(current.passwordEnv)}" placeholder="ESXI_PASSWORD" spellcheck="false">
                    <p class="hint">The scripts read this variable. The optional field above overrides it for one run.</p>
                    <p class="field-error" data-error-for="passwordEnv"></p>
                </div>
                <div class="field span-2">
                    <label class="check">
                        <input type="checkbox" data-scope="platform" data-bind="insecure" data-type="bool"
                            ${current.insecure ? 'checked' : ''}>
                        <span>
                            <strong>Accept the self-signed certificate</strong>
                            <small>Lab ESXi hosts usually use the default certificate. Turn this off if the host has a
                                trusted certificate.</small>
                        </span>
                    </label>
                </div>`;
            return;
        }

        container.innerHTML = `
            <div class="field">
                <label for="conn-host">Host</label>
                <input class="input" id="conn-host" data-scope="platform" data-bind="host"
                    data-type="string" value="${attr(current.host)}" placeholder="pve.lab.local" spellcheck="false">
                <p class="hint">The Proxmox VE node. The qm script is sent over SSH.</p>
                <p class="field-error" data-error-for="host"></p>
            </div>
            <div class="field">
                <label for="conn-user">SSH user</label>
                <input class="input" id="conn-user" data-scope="platform" data-bind="user"
                    data-type="string" value="${attr(current.user)}" placeholder="root" spellcheck="false">
                <p class="hint">Must be able to run qm (root).</p>
                <p class="field-error" data-error-for="user"></p>
            </div>
            <div class="field">
                <label for="conn-port">SSH port</label>
                <input class="input" id="conn-port" type="number" min="1" max="65535" step="1"
                    data-scope="platform" data-bind="port" data-type="int" value="${current.port}">
                <p class="hint">Usually 22.</p>
                <p class="field-error" data-error-for="port"></p>
            </div>
            <div class="field">
                <span class="field-label">Authentication</span>
                <div class="callout flush">
                    SSH key authentication. The scripts use <code>BatchMode=yes</code>, so
                    <code>ssh-copy-id</code> once before the first deploy.
                </div>
            </div>`;
    }

    function renderTemplateCards() {
        $('#template-grid').innerHTML = catalog.templates.map((entry, index) => {
            const active = entry.id === state.template;
            const badges = [
                entry.firmware === 'efi' ? 'UEFI' : 'BIOS',
                entry.secureBoot ? 'Secure Boot' : null,
                entry.vtpm ? 'vTPM' : null,
            ].filter(Boolean).map((badge) => `<span class="badge on">${escapeHtml(badge)}</span>`).join('');
            return `
                <button type="button" class="template-card ${active ? 'is-active' : ''}"
                    data-template="${entry.id}" role="radio" aria-checked="${active}">
                    <span class="t-top">
                        <span class="t-index">0${index + 1}</span>
                        <span class="t-icon">${TEMPLATE_ICONS[entry.id] || ''}</span>
                    </span>
                    <span class="t-name">${escapeHtml(entry.label)}</span>
                    <span class="t-release">${escapeHtml(entry.release)}</span>
                    <span class="badge-row">${badges}</span>
                    <span class="t-guest">${escapeHtml(state.platform)}: ${escapeHtml(entry.guestOs[state.platform])}</span>
                </button>`;
        }).join('');
    }

    function renderTemplateDetail() {
        const entry = templateMeta();
        const note = entry.notes[state.platform] || '';
        $('#template-detail').innerHTML = `
            <p><strong>${escapeHtml(entry.label)} ${escapeHtml(entry.release)}</strong> — ${escapeHtml(note)}</p>
            <div class="detail-grid">
                <div><span>Guest OS id</span><span>${escapeHtml(entry.guestOs[state.platform])}</span></div>
                <div><span>Firmware</span><span>${entry.firmware === 'efi' ? 'UEFI' : 'BIOS'}</span></div>
                <div><span>Secure Boot</span><span>${entry.secureBoot ? 'on' : 'off'}</span></div>
                <div><span>vTPM</span><span>${entry.vtpm ? 'required' : 'not required'}</span></div>
                <div><span>Default CPU</span><span>${entry.defaults.cpu} vCPU</span></div>
                <div><span>Default memory</span><span>${formatGb(entry.defaults.memoryMb)}</span></div>
            </div>`;
    }

    function securityNote() {
        const hardware = state.hardware;
        if (hardware.firmware !== 'efi') {
            return '<strong>BIOS firmware.</strong> Secure Boot and a vTPM need UEFI; both are turned off.';
        }
        if (state.platform === 'esxi' && hardware.vtpm) {
            return '<strong>ESXi + vTPM.</strong> govc can enable Secure Boot but cannot add a vTPM. Add one in the vSphere Client before the first boot, or keep start off.';
        }
        if (state.platform === 'workstation' && hardware.vtpm) {
            return '<strong>Workstation vTPM.</strong> The script sets <code>managedVM.autoAddVTPM</code>; Workstation calls this a software convenience, not a hardware TPM.';
        }
        if (hardware.vtpm) {
            return '<strong>vTPM 2.0.</strong> The target creates a TPM state device; Windows 11 Setup needs it.';
        }
        return '<strong>No vTPM.</strong> Fine for Windows 10 and Server 2022; Windows 11 Setup normally requires one.';
    }

    function renderHardware() {
        const hardware = state.hardware;
        const efi = hardware.firmware === 'efi';
        $('#hardware-fields').innerHTML = `
            <div class="field span-2">
                <label for="vm-name">VM name</label>
                <input class="input" id="vm-name" data-scope="root" data-bind="name" data-type="string"
                    value="${attr(state.name)}" maxlength="63" spellcheck="false">
                <p class="hint">Inventory name, disk file and .vmx stem. A-Z, a-z, 0-9, dot, dash, underscore.</p>
                <p class="field-error" data-error-for="name"></p>
            </div>
            <div class="field">
                <label for="vm-cpu">vCPUs</label>
                <div class="stepper">
                    <button class="stepper-button" type="button" data-step-up="cpu" data-delta="-1" aria-label="One fewer vCPU">−</button>
                    <input class="input" id="vm-cpu" type="number" min="1" max="64" step="1"
                        data-scope="hardware" data-bind="cpu" data-type="int" value="${hardware.cpu}">
                    <button class="stepper-button" type="button" data-step-up="cpu" data-delta="1" aria-label="One more vCPU">+</button>
                </div>
                <div class="preset-row">
                    ${[2, 4, 8, 16].map((value) => `<button class="chip" type="button" data-preset="cpu" data-value="${value}">${value}</button>`).join('')}
                </div>
                <p class="field-error" data-error-for="cpu"></p>
            </div>
            <div class="field">
                <label for="vm-ram">Memory (GB)</label>
                <div class="stepper">
                    <button class="stepper-button" type="button" data-step-up="ramGb" data-delta="-1" aria-label="One GB less memory">−</button>
                    <input class="input" id="vm-ram" type="number" min="1" max="1024" step="1"
                        data-scope="hardware" data-bind="ramGb" data-type="int" value="${hardware.ramGb}">
                    <button class="stepper-button" type="button" data-step-up="ramGb" data-delta="1" aria-label="One GB more memory">+</button>
                </div>
                <div class="preset-row">
                    ${[2, 4, 8, 16, 32].map((value) => `<button class="chip" type="button" data-preset="ramGb" data-value="${value}">${value}</button>`).join('')}
                </div>
                <p class="field-error" data-error-for="ramGb"></p>
            </div>
            <div class="field">
                <label for="vm-disk">Disk (GB)</label>
                <div class="stepper">
                    <button class="stepper-button" type="button" data-step-up="diskGb" data-delta="-8" aria-label="Eight GB less disk">−</button>
                    <input class="input" id="vm-disk" type="number" min="8" max="16384" step="8"
                        data-scope="hardware" data-bind="diskGb" data-type="int" value="${hardware.diskGb}">
                    <button class="stepper-button" type="button" data-step-up="diskGb" data-delta="8" aria-label="Eight GB more disk">+</button>
                </div>
                <div class="preset-row">
                    ${[64, 128, 256, 512].map((value) => `<button class="chip" type="button" data-preset="diskGb" data-value="${value}">${value}</button>`).join('')}
                </div>
                <p class="field-error" data-error-for="diskGb"></p>
            </div>
            <div class="field">
                <label for="vm-firmware">Firmware</label>
                <select class="select" id="vm-firmware" data-scope="hardware" data-bind="firmware" data-type="string">
                    <option value="efi" ${hardware.firmware === 'efi' ? 'selected' : ''}>UEFI</option>
                    <option value="bios" ${hardware.firmware === 'bios' ? 'selected' : ''}>BIOS</option>
                </select>
                <p class="hint">Windows 11 needs UEFI; Windows 10 and Server 2022 work with either.</p>
                <p class="field-error" data-error-for="firmware"></p>
            </div>
            <div class="field span-2">
                <span class="field-label">Security</span>
                <div class="check-row">
                    <label class="check">
                        <input type="checkbox" id="vm-secure" data-scope="hardware" data-bind="secureBoot"
                            data-type="bool" ${hardware.secureBoot ? 'checked' : ''} ${efi ? '' : 'disabled'}>
                        <span><strong>Secure Boot</strong><small>Requires UEFI.</small></span>
                    </label>
                    <label class="check">
                        <input type="checkbox" id="vm-vtpm" data-scope="hardware" data-bind="vtpm"
                            data-type="bool" ${hardware.vtpm ? 'checked' : ''} ${efi ? '' : 'disabled'}>
                        <span><strong>vTPM 2.0</strong><small>Windows 11 requires it.</small></span>
                    </label>
                </div>
                <p class="callout" id="security-note">${securityNote()}</p>
            </div>
            <div class="field span-2">
                <p class="platform-note">Guest OS id for ${escapeHtml(platformMeta().label)}:
                    <code>${escapeHtml(guestOs())}</code></p>
            </div>`;
    }

    function renderPlacement() {
        const meta = platformMeta();
        const current = currentPlatform();
        const adapters = adapterValues(meta.id);
        if (!adapters.includes(current.adapter)) current.adapter = adapters[0];
        let storageFields = '';
        let mediaFields = '';
        let networkFields = '';

        if (meta.id === 'esxi') {
            storageFields = `
                <div class="field">
                    <label for="store-datastore">Datastore</label>
                    <input class="input" id="store-datastore" data-scope="platform" data-bind="datastore"
                        data-type="string" value="${attr(current.datastore)}" placeholder="datastore1" spellcheck="false">
                    <p class="hint">The VM folder and the system disk are created here.</p>
                    <p class="field-error" data-error-for="datastore"></p>
                </div>
                <div class="field">
                    <label for="store-format">Disk format</label>
                    <select class="select" id="store-format" data-scope="platform" data-bind="diskFormat" data-type="string">
                        <option value="thin" ${current.diskFormat === 'thin' ? 'selected' : ''}>Thin</option>
                        <option value="thick" ${current.diskFormat === 'thick' ? 'selected' : ''}>Thick, lazy zeroed</option>
                        <option value="eagerZeroedThick" ${current.diskFormat === 'eagerZeroedThick' ? 'selected' : ''}>Thick, eager zeroed</option>
                    </select>
                    <p class="hint">Thin is the govc default and the cheapest for a lab.</p>
                </div>`;
            mediaFields = `
                <div class="field span-2">
                    <label for="media-iso">Installer ISO</label>
                    <input class="input" id="media-iso" data-scope="platform" data-bind="iso"
                        data-type="string" value="${attr(current.iso)}" placeholder="${attr(meta.defaults.isoHint)}" spellcheck="false">
                    <p class="hint">A datastore path: <code>[datastore1] ISO/Win11.iso</code>. The ISO must already be on the datastore.</p>
                    <p class="field-error" data-error-for="iso"></p>
                </div>`;
        } else if (meta.id === 'pve') {
            storageFields = `
                <div class="field">
                    <label for="store-datastore">Disk storage</label>
                    <input class="input" id="store-datastore" data-scope="platform" data-bind="datastore"
                        data-type="string" value="${attr(current.datastore)}" placeholder="local-lvm" spellcheck="false">
                    <p class="hint">The storage id for the system disk, EFI disk and TPM state.</p>
                    <p class="field-error" data-error-for="datastore"></p>
                </div>
                <div class="field">
                    <label for="vm-vmid">VMID</label>
                    <input class="input" id="vm-vmid" type="number" min="100" max="999999999" step="1"
                        data-scope="platform" data-bind="vmid" data-type="int" value="${current.vmid}">
                    <p class="hint">Must be free on the node; the preflight checks it.</p>
                    <p class="field-error" data-error-for="vmid"></p>
                </div>`;
            mediaFields = `
                <div class="field">
                    <label for="media-iso">Installer ISO volume</label>
                    <input class="input" id="media-iso" data-scope="platform" data-bind="iso"
                        data-type="string" value="${attr(current.iso)}" placeholder="${attr(meta.defaults.isoHint)}" spellcheck="false">
                    <p class="hint">Volume id: <code>local:iso/Win11.iso</code>. It must exist on a PVE storage.</p>
                    <p class="field-error" data-error-for="iso"></p>
                </div>
                <div class="field">
                    <label for="media-virtio">VirtIO driver ISO volume</label>
                    <input class="input" id="media-virtio" data-scope="platform" data-bind="virtioIso"
                        data-type="string" value="${attr(current.virtioIso)}" placeholder="${attr(meta.defaults.virtioIsoHint)}" spellcheck="false">
                    <p class="hint">Attached as the second CD-ROM. Windows Setup needs the SCSI driver from it.</p>
                    <p class="field-error" data-error-for="virtioIso"></p>
                </div>`;
        } else {
            storageFields = `
                <div class="field">
                    <label for="store-directory">VM folder</label>
                    <input class="input" id="store-directory" data-scope="platform" data-bind="directory"
                        data-type="string" value="${attr(current.directory)}" placeholder="VMs" spellcheck="false">
                    <p class="hint">Relative paths resolve against <code>vm-deploy/</code>. The folder is created if needed.</p>
                    <p class="field-error" data-error-for="directory"></p>
                </div>
                <div class="field">
                    <label for="vm-hwversion">Virtual hardware version</label>
                    <input class="input" id="vm-hwversion" type="number" min="9" max="22" step="1"
                        data-scope="platform" data-bind="hardwareVersion" data-type="int" value="${current.hardwareVersion}">
                    <p class="hint">Workstation 17 is 20; lower it only for an older Workstation.</p>
                </div>`;
            mediaFields = `
                <div class="field span-2">
                    <label for="media-iso">Installer ISO</label>
                    <div class="field-note-row">
                        <input class="input" id="media-iso" data-scope="platform" data-bind="iso"
                            data-type="string" value="${attr(current.iso)}" placeholder="${attr(meta.defaults.isoHint)}" spellcheck="false">
                        <button class="button button-quiet" type="button" data-check-path="media-iso">Check</button>
                    </div>
                    <p class="hint">A local ISO path. Relative paths resolve against <code>vm-deploy/</code>.
                        <span class="inline-status" id="check-status-media-iso"></span></p>
                    <p class="field-error" data-error-for="iso"></p>
                </div>`;
        }

        if (meta.id === 'workstation') {
            networkFields = `
                <div class="field">
                    <label for="net-name">Network type</label>
                    <select class="select" id="net-name" data-scope="platform" data-bind="networkName" data-type="string">
                        <option value="nat" ${current.networkName === 'nat' ? 'selected' : ''}>NAT</option>
                        <option value="bridged" ${current.networkName === 'bridged' ? 'selected' : ''}>Bridged</option>
                        <option value="hostonly" ${current.networkName === 'hostonly' ? 'selected' : ''}>Host-only</option>
                    </select>
                    <p class="hint">NAT is the safe lab default; bridged puts the VM on your LAN.</p>
                    <p class="field-error" data-error-for="networkName"></p>
                </div>`;
        } else {
            const label = meta.id === 'esxi' ? 'Port group' : 'Bridge';
            const hint = meta.id === 'esxi'
                ? 'The vSwitch port group, for example VM Network.'
                : 'The Linux bridge, for example vmbr0.';
            networkFields = `
                <div class="field">
                    <label for="net-name">${label}</label>
                    <input class="input" id="net-name" data-scope="platform" data-bind="networkName"
                        data-type="string" value="${attr(current.networkName)}" placeholder="${meta.id === 'esxi' ? 'VM Network' : 'vmbr0'}" spellcheck="false">
                    <p class="hint">${hint}</p>
                    <p class="field-error" data-error-for="networkName"></p>
                </div>`;
        }

        $('#placement-fields').innerHTML = `
            <div class="placement-section">
                <h2 class="section-title">Storage</h2>
                <div class="fields">${storageFields}</div>
            </div>
            <div class="placement-section">
                <h2 class="section-title">Network</h2>
                <div class="fields">
                    ${networkFields}
                    <div class="field">
                        <label for="net-adapter">Adapter</label>
                        <select class="select" id="net-adapter" data-scope="platform" data-bind="adapter" data-type="string">
                            ${adapters.map((value) => `
                                <option value="${value}" ${current.adapter === value ? 'selected' : ''}>${value}</option>`).join('')}
                        </select>
                        <p class="hint">e1000e is the safest for Windows Setup; switch to vmxnet3/virtio after VMware Tools or the VirtIO drivers.</p>
                        <p class="field-error" data-error-for="adapter"></p>
                    </div>
                    <div class="field">
                        <label for="net-mac">MAC address <span class="opt">(optional)</span></label>
                        <input class="input" id="net-mac" data-scope="platform" data-bind="mac"
                            data-type="string" value="${attr(current.mac)}" placeholder="00:50:56:ab:cd:ef" spellcheck="false">
                        <p class="hint">Leave empty to let the platform generate one.</p>
                        <p class="field-error" data-error-for="mac"></p>
                    </div>
                </div>
            </div>
            <div class="placement-section">
                <h2 class="section-title">Installer media</h2>
                <div class="fields">${mediaFields}</div>
            </div>
            <div class="placement-section">
                <h2 class="section-title">After creation</h2>
                <div class="fields">
                    <div class="field span-2">
                        <label class="check">
                            <input type="checkbox" data-scope="platform" data-bind="start" data-type="bool"
                                ${current.start ? 'checked' : ''}>
                            <span>
                                <strong>Start the VM and boot the installer</strong>
                                <small>${meta.id === 'esxi' && state.hardware.vtpm
                                    ? 'Off by default for ESXi + Windows 11: add the vTPM in the vSphere Client first.'
                                    : 'The script powers the VM on after the disk, network and ISO are ready.'}</small>
                            </span>
                        </label>
                        <p class="callout" id="placement-note">${meta.notes.map((note) => escapeHtml(note)).join(' ')}</p>
                    </div>
                </div>
            </div>`;
    }

    function renderReview() {
        const meta = platformMeta();
        const entry = templateMeta();
        const current = currentPlatform();
        const hardware = state.hardware;

        const card = (title, rows) => `
            <div class="review-card">
                <h2>${escapeHtml(title)}</h2>
                ${rows.map(([label, value]) => `
                    <div class="review-row"><span>${escapeHtml(label)}</span><span>${escapeHtml(value)}</span></div>`).join('')}
            </div>`;

        const target = meta.id === 'workstation'
            ? 'this machine'
            : `${current.user}@${current.host}`;

        $('#review-grid').innerHTML = [
            card('Platform', [
                ['Hypervisor', meta.label],
                ['Driver', meta.driver],
                ['Target', target],
            ]),
            card('Windows', [
                ['Template', `${entry.label} ${entry.release}`],
                ['Guest OS id', guestOs()],
                ['Firmware', hardware.firmware === 'efi' ? 'UEFI' : 'BIOS'],
                ['Secure Boot', hardware.secureBoot ? 'on' : 'off'],
                ['vTPM', hardware.vtpm ? 'on' : 'off'],
            ]),
            card('Resources', [
                ['vCPUs', String(hardware.cpu)],
                ['Memory', `${hardware.ramGb} GB`],
                ['Disk', `${hardware.diskGb} GB`],
                ['Name', state.name],
            ]),
            card(meta.id === 'workstation' ? 'Storage and network' : 'Storage', [
                [meta.id === 'workstation' ? 'Folder' : 'Datastore', meta.id === 'workstation' ? current.directory : current.datastore],
                ...(meta.id === 'esxi' ? [['Disk format', current.diskFormat]] : []),
                ...(meta.id === 'pve' ? [['VMID', String(current.vmid)]] : []),
                ['Network', current.networkName],
                ['Adapter', current.adapter],
                ['MAC', formatMac(current.mac)],
            ]),
            card('Installer media', [
                ['ISO', current.iso],
                ...(meta.id === 'pve' ? [['VirtIO ISO', current.virtioIso]] : []),
                ['Start after create', current.start ? 'yes' : 'no'],
            ]),
            card('Execution', [
                ['Entry script', catalog.host.entry],
                ['Runtime', catalog.host.mode],
                ['Plan schema', `v${catalog.schemaVersion}`],
                ['Secrets', 'process environment only'],
            ]),
        ].join('');

        renderWarnings();
    }

    function collectWarnings() {
        const meta = platformMeta();
        const entry = templateMeta();
        const current = currentPlatform();
        const hardware = state.hardware;
        const items = [];

        if (meta.id === 'esxi' && !catalog.tools.govc) {
            items.push(['govc is not on PATH. Install it before deploying (the dry run only previews).', false]);
        }
        if (meta.id === 'pve' && !catalog.tools.ssh) {
            items.push(['ssh is not on PATH. Install the OpenSSH client before deploying.', false]);
        }
        if (meta.id === 'workstation' && (!catalog.tools.vmrun || !catalog.tools['vmware-vdiskmanager'])) {
            items.push(['vmrun or vmware-vdiskmanager was not detected. Workstation 17 Pro must be installed.', false]);
        }
        if (meta.id === 'esxi' && hardware.vtpm) {
            items.push(['ESXi cannot add a vTPM through govc. Add one in the vSphere Client before the first boot; start is off by default for this reason.', false]);
        }
        if (meta.id === 'workstation' && hardware.vtpm) {
            items.push(['Workstation creates the vTPM through managedVM.autoAddVTPM (software). Treat it as experimental.', false]);
        }
        if (meta.id === 'pve') {
            items.push(['When Setup asks where to install, load the VirtIO SCSI driver from the second CD-ROM.', true]);
        }
        if (entry.secureBoot && !hardware.secureBoot) {
            items.push(['This template normally enables Secure Boot; it is off in this plan.', true]);
        }
        if (entry.firmware === 'efi' && hardware.firmware === 'bios') {
            items.push(['This template normally uses UEFI; BIOS may fail Windows 11 Setup.', false]);
        }
        if (meta.id === 'workstation') {
            items.push(['The ISO path must be readable by this machine; the work is local, not on a remote host.', true]);
        }
        if (state.validation?.warnings) {
            const topics = new Set();
            for (const [text] of items) {
                const topic = warningTopic(text);
                if (topic) topics.add(topic);
            }
            for (const warning of state.validation.warnings) {
                const text = warning.replace(/^\[warn\]\s*/, '');
                const topic = warningTopic(text);
                if (topic && topics.has(topic)) continue;
                if (items.some(([existing]) => existing.toLowerCase() === text.toLowerCase())) continue;
                items.push([text, false]);
                if (topic) topics.add(topic);
            }
        }
        return items;
    }

    function warningTopic(text) {
        const value = String(text).toLowerCase();
        if (value.includes('vtpm') || value.includes('tpm')) return 'tpm';
        if (value.includes('govc')) return 'govc';
        if (value.includes('vmrun') || value.includes('vdisk')) return 'workstation-tools';
        return null;
    }

    function renderWarnings() {
        const items = collectWarnings();
        const list = $('#review-warnings');
        const count = $('#warning-count');
        if (count) count.textContent = String(items.length);
        if (!list) return;
        list.innerHTML = items.length
            ? items.map(([text, info]) => `<li class="${info ? 'is-info' : ''}">${escapeHtml(text)}</li>`).join('')
            : '<li class="is-empty">No warnings. The plan is ready to validate.</li>';
    }

    function renderLog(element, text) {
        if (!element) return;
        const lines = String(text || '').split(/\r?\n/);
        const atBottom = element.scrollTop + element.clientHeight >= element.scrollHeight - 48;
        element.innerHTML = lines.map((line) => {
            let cls = '';
            if (line.startsWith('[error]')) cls = 'log-error';
            else if (line.startsWith('[warn]')) cls = 'log-warn';
            else if (line.startsWith('[ok]')) cls = 'log-ok';
            else if (/^\[\d\/5\]/.test(line)) cls = 'log-step';
            else if (line.startsWith('+')) cls = 'log-cmd';
            return `<span class="log-line ${cls}">${escapeHtml(line) || ' '}</span>`;
        }).join('');
        if (atBottom) element.scrollTop = element.scrollHeight;
    }

    /* ------------------------------------------------------------ validation */

    function validateStep(step) {
        const meta = platformMeta();
        const current = currentPlatform();
        const hardware = state.hardware;
        const errors = {};

        if (step === 1) {
            if (meta.id !== 'workstation') {
                if (!String(current.host || '').trim()) errors.host = 'Host is required.';
                if (!String(current.user || '').trim()) errors.user = 'User is required.';
                if (meta.id === 'pve' && !(Number(current.port) >= 1 && Number(current.port) <= 65535)) {
                    errors.port = 'Port must be 1–65535.';
                }
                if (meta.id === 'esxi' && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(current.passwordEnv || '')) {
                    errors.passwordEnv = 'Use an environment variable name (A-Z, 0-9, underscore).';
                }
            }
        }

        if (step === 3) {
            if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(state.name)) {
                errors.name = 'Start with a letter or digit; use A-Z a-z 0-9 . _ - (max 63).';
            }
            if (!(hardware.cpu >= 1 && hardware.cpu <= 64)) errors.cpu = '1–64 vCPUs.';
            if (!(hardware.ramGb >= 1 && hardware.ramGb <= 1024)) errors.ramGb = '1–1024 GB.';
            if (!(hardware.diskGb >= 8 && hardware.diskGb <= 16384)) errors.diskGb = '8–16384 GB.';
            if (hardware.firmware !== 'efi' && (hardware.secureBoot || hardware.vtpm)) {
                errors.firmware = 'Secure Boot and vTPM require UEFI.';
            }
        }

        if (step === 4) {
            if (meta.id === 'esxi') {
                if (!String(current.datastore || '').trim()) errors.datastore = 'Datastore is required.';
                if (!/^\[[^\]]+\]\s+\S/.test(String(current.iso || '').trim())) {
                    errors.iso = 'Use a datastore path: [datastore1] ISO/Win11.iso.';
                }
            } else if (meta.id === 'pve') {
                if (!String(current.datastore || '').trim()) errors.datastore = 'Disk storage is required.';
                if (!(Number(current.vmid) >= 100 && Number(current.vmid) <= 999999999)) errors.vmid = '100–999999999.';
                if (!/^[A-Za-z0-9._-]+:iso\/\S+$/.test(String(current.iso || '').trim())) {
                    errors.iso = 'Use a volume id: local:iso/Win11.iso.';
                }
                if (!/^[A-Za-z0-9._-]+:iso\/\S+$/.test(String(current.virtioIso || '').trim())) {
                    errors.virtioIso = 'Required for Windows: local:iso/virtio-win.iso.';
                }
            } else {
                if (!String(current.directory || '').trim()) errors.directory = 'VM folder is required.';
                if (!String(current.iso || '').trim()) errors.iso = 'ISO path is required.';
            }

            if (meta.id === 'workstation') {
                if (!['nat', 'bridged', 'hostonly'].includes(current.networkName) && !/^custom:.+$/.test(current.networkName)) {
                    errors.networkName = 'Use nat, bridged, hostonly or custom:vmnetX.';
                }
            } else if (!String(current.networkName || '').trim()) {
                errors.networkName = meta.id === 'esxi' ? 'Port group is required.' : 'Bridge is required.';
            }

            if (!adapterValues(meta.id).includes(current.adapter)) {
                errors.adapter = `Use ${adapterValues(meta.id).join(', ')} on ${meta.label}.`;
            }

            if (current.mac && !/^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(current.mac)) {
                errors.mac = 'Use 00:50:56:ab:cd:ef or leave empty.';
            }
        }

        return errors;
    }

    function showErrors(errors) {
        $$('.field-error').forEach((element) => { element.textContent = ''; });
        $$('[data-bind]').forEach((element) => element.removeAttribute('aria-invalid'));
        for (const [key, message] of Object.entries(errors)) {
            const target = $(`[data-error-for="${key}"]`);
            if (target) target.textContent = message;
            const input = $(`[data-bind="${key}"]`);
            if (input) input.setAttribute('aria-invalid', 'true');
        }
        const first = Object.keys(errors)[0];
        const input = first ? $(`[data-bind="${first}"]`) : null;
        if (input) input.focus();
    }

    function clearErrors() {
        showErrors({});
    }

    function invalidateValidation() {
        if (!state.validation) return;
        state.validation = null;
        const button = $('#deploy-button');
        if (button) {
            button.disabled = true;
            button.classList.remove('is-busy');
            const label = button.querySelector('.button-label');
            if (label) label.textContent = 'Deploy now';
        }
        const status = $('#validate-status');
        if (status) {
            status.className = 'status-pill';
            status.textContent = 'Plan changed — validate again';
        }
        const hint = $('#deploy-hint');
        if (hint) hint.textContent = 'The plan changed. Validate again before deploying.';
    }

    /* ---------------------------------------------------------------- plan */

    function buildPlan() {
        const meta = platformMeta();
        const entry = templateMeta();
        const current = currentPlatform();
        const hardware = state.hardware;

        const plan = {
            schemaVersion: 1,
            platform: meta.id,
            vm: {
                name: state.name.trim(),
                template: entry.id,
                guestOs: entry.guestOs[meta.id],
                cpu: Number(hardware.cpu),
                memoryMb: Number(hardware.ramGb) * 1024,
                diskGb: Number(hardware.diskGb),
                firmware: hardware.firmware,
                secureBoot: Boolean(hardware.secureBoot),
                vtpm: Boolean(hardware.vtpm),
            },
            storage: {},
            network: {
                name: current.networkName.trim(),
                adapter: current.adapter,
                mac: current.mac.trim() || null,
            },
            media: {
                iso: meta.id === 'workstation' ? absoluteLocal(current.iso) : current.iso.trim(),
            },
            options: {
                start: Boolean(current.start),
            },
        };

        if (meta.id === 'esxi') {
            plan.connection = {
                host: current.host.trim(),
                user: current.user.trim(),
                passwordEnv: current.passwordEnv.trim() || 'ESXI_PASSWORD',
                insecure: Boolean(current.insecure),
            };
            plan.storage = { datastore: current.datastore.trim(), diskFormat: current.diskFormat };
        } else if (meta.id === 'pve') {
            plan.connection = {
                host: current.host.trim(),
                user: current.user.trim(),
                port: Number(current.port),
            };
            plan.vm.vmid = Number(current.vmid);
            plan.storage = { datastore: current.datastore.trim() };
            plan.media.virtioIso = current.virtioIso.trim();
        } else {
            plan.storage = { directory: absoluteLocal(current.directory) };
            plan.vm.hardwareVersion = Number(current.hardwareVersion);
        }

        return plan;
    }

    function planSecrets() {
        const current = currentPlatform();
        if (state.platform !== 'esxi' || !current.password) return {};
        return { [current.passwordEnv || 'ESXI_PASSWORD']: current.password };
    }

    function planFingerprint() {
        return JSON.stringify(buildPlan());
    }

    /* ----------------------------------------------------------------- api */

    async function api(path, body) {
        const response = await fetch(path, {
            method: body === undefined ? 'GET' : 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-VMD-Token': TOKEN,
            },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        let payload = {};
        try {
            payload = await response.json();
        } catch {
            payload = {};
        }
        if (!response.ok) {
            throw new Error(payload.error || `HTTP ${response.status}`);
        }
        return payload;
    }

    /* -------------------------------------------------------------- actions */

    function applyPlatform(id) {
        if (!platformMeta(id) || id === state.platform) return;
        currentPlatform().password = '';
        state.platform = id;
        ensurePlatformState();
        invalidateValidation();
        renderPlatformCards();
        renderConnection();
        renderTemplateCards();
        renderTemplateDetail();
        renderHardware();
        renderPlacement();
        updateLiveHints();
        saveDraft();
    }

    function applyTemplate(id) {
        const entry = templateMeta(id);
        if (!entry) return;
        state.template = id;
        state.hardware.cpu = entry.defaults.cpu;
        state.hardware.ramGb = Math.round(entry.defaults.memoryMb / 1024);
        state.hardware.diskGb = entry.defaults.diskGb;
        state.hardware.firmware = entry.firmware;
        state.hardware.secureBoot = entry.secureBoot;
        state.hardware.vtpm = entry.vtpm;
        if (state.platform === 'esxi' && entry.vtpm) currentPlatform().start = false;
        invalidateValidation();
        renderTemplateCards();
        renderTemplateDetail();
        renderHardware();
        renderPlacement();
        updateLiveHints();
        saveDraft();
    }

    function setHardwareValue(key, value, { rerender = false } = {}) {
        state.hardware[key] = value;
        const input = $(`[data-bind="${key}"]`);
        if (input && input.value !== String(value)) input.value = String(value);
        if (rerender) renderHardware();
        invalidateValidation();
        updateLiveHints();
        saveDraft();
    }

    function updateLiveHints() {
        const note = $('#security-note');
        if (note) note.innerHTML = securityNote();
        const guest = $('#guest-os-live');
        if (guest) guest.textContent = guestOs();
        const foot = $('#foot-step');
        if (foot) foot.textContent = `${String(state.step).padStart(2, '0')} — ${['Platform', 'Template', 'Hardware', 'Placement', 'Deploy'][state.step - 1]}`;
        if (state.step === 5) renderReview();
    }

    function showErrorsForStep(step) {
        const errors = validateStep(step);
        showErrors(errors);
        if (Object.keys(errors).length) {
            toast('Fix the highlighted fields first.', true);
            return false;
        }
        return true;
    }

    function go(step, { initial = false } = {}) {
        if (step < 1 || step > 5) return;
        if (step > state.step && !initial) {
            if (!showErrorsForStep(state.step)) return;
        }
        clearErrors();
        state.step = step;
        state.maxStep = Math.max(state.maxStep, step);
        layout();
        if (step === 5) {
            renderReview();
            validateOnServer({ auto: true });
        }
        saveDraft();
    }

    function layout() {
        $$('[data-panel]').forEach((panel) => {
            panel.hidden = Number(panel.dataset.panel) !== state.step;
        });

        $$('#step-list [data-step-item]').forEach((item) => {
            const number = Number(item.dataset.stepItem);
            const link = $('[data-step-go]', item);
            item.classList.toggle('is-current', number === state.step);
            item.classList.toggle('is-done', number < state.step);
            link.setAttribute('aria-current', number === state.step ? 'step' : 'false');
            link.disabled = number > state.maxStep;
        });

        const progress = $('#progress-bar');
        if (progress) progress.className = `progress-${state.step}`;
        const counter = $('#step-counter');
        if (counter) counter.textContent = `Step ${state.step} of 5`;
        const foot = $('#foot-step');
        if (foot) foot.textContent = `${String(state.step).padStart(2, '0')} — ${['Platform', 'Template', 'Hardware', 'Placement', 'Deploy'][state.step - 1]}`;

        const back = $('#back-button');
        if (back) back.hidden = state.step === 1;
        const next = $('#next-button');
        if (next) {
            next.hidden = state.step === 5;
            const label = next.querySelector('.button-label');
            if (label) label.textContent = state.step === 4 ? 'Review' : 'Continue';
        }

        const panel = $(`[data-panel="${state.step}"]`);
        const heading = panel ? $('h1', panel) : null;
        if (heading) {
            heading.setAttribute('tabindex', '-1');
            setTimeout(() => heading.focus({ preventScroll: true }), 30);
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    async function validateOnServer({ auto = false } = {}) {
        if (validating) return;
        if (auto && state.validation && state.validation.fingerprint === planFingerprint()) return;

        const plan = buildPlan();
        const fingerprint = JSON.stringify(plan);
        const status = $('#validate-status');
        const preview = $('#preview-log');
        const button = $('#validate-button');
        const deploy = $('#deploy-button');
        const hint = $('#deploy-hint');

        validating = true;
        setBusy(button, true, 'Validating…');
        if (status) {
            status.className = 'status-pill busy';
            status.textContent = 'Validating…';
        }
        if (deploy) deploy.disabled = true;

        try {
            const result = await api('/api/validate', { plan, secrets: planSecrets() });
            state.validation = {
                fingerprint,
                ok: Boolean(result.ok),
                warnings: result.warnings || [],
                log: result.log || '',
            };
            renderLog(preview, result.log || '[error] the validator returned no output');
            renderWarnings();
            if (status) {
                status.className = `status-pill ${result.ok ? 'ok' : 'bad'}`;
                status.textContent = result.ok ? 'Validated — ready to deploy' : `Validation failed (exit ${result.exitCode})`;
            }
            if (deploy) deploy.disabled = !result.ok;
            if (hint) {
                hint.textContent = result.ok
                    ? 'Validated by the entry script. Press Deploy to create the VM.'
                    : 'The entry script rejected this plan. Fix the log and validate again.';
            }
            if (!result.ok) toast('Validation failed — read the command log.', true);
        } catch (error) {
            state.validation = null;
            if (status) {
                status.className = 'status-pill bad';
                status.textContent = 'Validation failed';
            }
            if (preview) renderLog(preview, `[error] ${error.message}`);
            if (deploy) deploy.disabled = true;
            toast(error.message, true);
        } finally {
            validating = false;
            setBusy(button, false, 'Validate plan');
        }
    }

    async function deploy() {
        if (deploying) return;
        const fingerprint = planFingerprint();
        if (!state.validation || !state.validation.ok || state.validation.fingerprint !== fingerprint) {
            await validateOnServer();
            if (!state.validation || !state.validation.ok || state.validation.fingerprint !== fingerprint) return;
        }

        const button = $('#deploy-button');
        const hint = $('#deploy-hint');
        deploying = true;
        setBusy(button, true, 'Deploying…');
        if (hint) hint.textContent = 'Running the entry script. Keep this tab open to watch the log.';

        try {
            const result = await api('/api/deploy', { plan: buildPlan(), secrets: planSecrets() });
            state.runId = result.id;
            state.pollFailures = 0;
            const panel = $('#run-panel');
            if (panel) {
                panel.hidden = false;
                setTimeout(() => panel.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
            }
            const title = $('#run-title');
            if (title) title.textContent = `Deploying ${state.name}…`;
            const log = $('#run-log');
            if (log) renderLog(log, 'Starting the entry script…\n');
            const next = $('#run-next');
            if (next) {
                next.hidden = true;
                next.innerHTML = '';
            }
            setRunStatus('running');
            pollRun();
        } catch (error) {
            deploying = false;
            setBusy(button, false, 'Deploy now');
            if (hint) hint.textContent = error.message;
            toast(error.message, true);
        }
    }

    function setRunStatus(status, exitCode) {
        const pill = $('#run-status');
        if (!pill) return;
        pill.className = 'status-pill';
        if (status === 'running') {
            pill.classList.add('busy');
            pill.textContent = 'running';
        } else if (status === 'succeeded') {
            pill.classList.add('ok');
            pill.textContent = exitCode === 0 ? 'succeeded' : 'succeeded';
        } else {
            pill.classList.add('bad');
            pill.textContent = `failed${exitCode === undefined || exitCode === null ? '' : ` (${exitCode})`}`;
        }
    }

    async function pollRun() {
        if (!state.runId) return;
        try {
            const run = await api(`/api/runs/${state.runId}`);
            state.pollFailures = 0;
            const log = $('#run-log');
            if (log) renderLog(log, run.log || '');
            if (run.status === 'running') {
                setRunStatus('running');
                state.pollTimer = setTimeout(pollRun, 700);
                return;
            }
            deploying = false;
            setRunStatus(run.status, run.exitCode);
            finishRun(run);
        } catch (error) {
            state.pollFailures += 1;
            if (state.pollFailures >= 5) {
                deploying = false;
                const hint = $('#deploy-hint');
                if (hint) hint.textContent = `Lost contact with the local bridge: ${error.message}`;
                toast('Lost contact with the local bridge.', true);
                return;
            }
            state.pollTimer = setTimeout(pollRun, 1500);
        }
    }

    function finishRun(run) {
        const button = $('#deploy-button');
        const hint = $('#deploy-hint');
        const title = $('#run-title');
        const next = $('#run-next');
        const meta = platformMeta();
        const current = currentPlatform();

        if (run.status === 'succeeded') {
            if (title) title.textContent = `Done — ${state.name}`;
            if (hint) hint.textContent = 'The VM exists and the installer was started.';
            if (button) {
                button.disabled = true;
                const label = button.querySelector('.button-label');
                if (label) label.textContent = 'Deployed';
                button.classList.remove('is-busy');
            }
            const notes = {
                esxi: 'Open the vSphere Client console. If this is Windows 11 and the vTPM is missing, add it and power the VM on. After Setup, disconnect the installer ISO.',
                pve: `Open https://${current.host}:8006, select VM ${current.vmid} and open the console. Load the VirtIO SCSI driver from the second CD during Setup. After Setup, eject the installer ISO and boot from scsi0.`,
                workstation: 'The Workstation window should already be open. If not, run the vmrun command from the log. After Setup, disconnect the CD/DVD.',
            };
            if (next) {
                next.hidden = false;
                next.innerHTML = `<strong>Next step.</strong> ${escapeHtml(notes[meta.id])}`;
            }
            toast('Deployment finished.');
        } else {
            if (title) title.textContent = `Stopped — ${state.name}`;
            if (hint) hint.textContent = 'The entry script exited with an error. Read the log above.';
            if (button) {
                button.disabled = false;
                button.classList.remove('is-busy');
                const label = button.querySelector('.button-label');
                if (label) label.textContent = 'Retry deploy';
            }
            if (next) {
                next.hidden = false;
                next.innerHTML = `<strong>Nothing else was changed.</strong> Read the last <code>[error]</code> line, fix the plan or the host, then validate and retry.`;
            }
            toast(`Deployment failed (exit ${run.exitCode}).`, true);
        }
    }

    function downloadPlan() {
        const plan = buildPlan();
        const filename = `${slug(state.name)}-${state.platform}.json`;
        const blob = new Blob([`${JSON.stringify(plan, null, 2)}\n`], { type: 'application/json' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 4000);
        toast(`Plan downloaded as ${filename}`);
    }

    function cliCommand() {
        const filename = `${slug(state.name)}-${state.platform}.json`;
        if (catalog.host.mode === 'powershell') {
            return `powershell -ExecutionPolicy Bypass -File .\\scripts\\deploy.ps1 -Plan .\\plans\\${filename}`;
        }
        return `bash scripts/deploy.sh --plan plans/${filename}`;
    }

    async function copyCommand() {
        const text = cliCommand();
        let copied = false;
        try {
            await navigator.clipboard.writeText(text);
            copied = true;
        } catch {
            const area = document.createElement('textarea');
            area.value = text;
            area.setAttribute('readonly', '');
            area.className = 'sr-only';
            document.body.appendChild(area);
            area.select();
            copied = document.execCommand('copy');
            area.remove();
        }
        toast(copied ? 'CLI command copied.' : 'Could not copy; select the text manually.', !copied);
    }

    async function checkPath(inputId) {
        const input = document.getElementById(inputId);
        const status = document.getElementById(`check-status-${inputId}`);
        if (!input) return;
        if (!input.value.trim()) {
            if (status) {
                status.className = 'inline-status bad';
                status.textContent = 'enter a path first';
            }
            return;
        }
        if (status) {
            status.className = 'inline-status';
            status.textContent = 'checking…';
        }
        try {
            const result = await api('/api/check-path', { path: input.value.trim() });
            if (status) {
                if (!result.exists) {
                    status.className = 'inline-status bad';
                    status.textContent = 'not found on this machine';
                } else if (result.isFile) {
                    status.className = 'inline-status ok';
                    status.textContent = 'file found';
                } else if (result.isDir) {
                    status.className = 'inline-status ok';
                    status.textContent = 'folder found';
                } else {
                    status.className = 'inline-status';
                    status.textContent = 'exists';
                }
            }
        } catch (error) {
            if (status) {
                status.className = 'inline-status bad';
                status.textContent = error.message;
            }
        }
    }

    /* --------------------------------------------------------------- events */

    function onFieldChange(event) {
        const input = event.target.closest('[data-bind]');
        if (!input) return;
        const scope = input.dataset.scope;
        const key = input.dataset.bind;
        let value;
        if (input.type === 'checkbox') value = input.checked;
        else if (input.dataset.type === 'int') value = input.value === '' ? 0 : Number(input.value);
        else value = input.value;

        if (scope === 'root') state[key] = value;
        else if (scope === 'hardware') state.hardware[key] = value;
        else if (scope === 'platform') currentPlatform()[key] = value;

        if (scope === 'hardware' && key === 'firmware' && value !== 'efi') {
            state.hardware.secureBoot = false;
            state.hardware.vtpm = false;
            const secure = $('#vm-secure');
            const vtpm = $('#vm-vtpm');
            if (secure) {
                secure.checked = false;
                secure.disabled = true;
            }
            if (vtpm) {
                vtpm.checked = false;
                vtpm.disabled = true;
            }
        } else if (scope === 'hardware' && key === 'firmware' && value === 'efi') {
            const secure = $('#vm-secure');
            const vtpm = $('#vm-vtpm');
            if (secure) secure.disabled = false;
            if (vtpm) vtpm.disabled = false;
        }

        invalidateValidation();
        updateLiveHints();
        saveDraft();
        clearTimeout(validateTimer);
        if (state.step === 5) {
            validateTimer = setTimeout(() => validateOnServer({ auto: true }), 500);
        }
    }

    function onFormClick(event) {
        const platformButton = event.target.closest('[data-platform]');
        if (platformButton) {
            applyPlatform(platformButton.dataset.platform);
            return;
        }
        const templateButton = event.target.closest('[data-template]');
        if (templateButton) {
            applyTemplate(templateButton.dataset.template);
            return;
        }
        const preset = event.target.closest('[data-preset]');
        if (preset) {
            const key = preset.dataset.preset;
            setHardwareValue(key, Number(preset.dataset.value));
            $$(`[data-preset="${key}"]`).forEach((chip) => chip.classList.toggle('is-active', chip === preset));
            return;
        }
        const stepper = event.target.closest('[data-step-up]');
        if (stepper) {
            const key = stepper.dataset.stepUp;
            const delta = Number(stepper.dataset.delta);
            const ranges = { cpu: [1, 64], ramGb: [1, 1024], diskGb: [8, 16384] };
            const [min, max] = ranges[key] || [0, Number.MAX_SAFE_INTEGER];
            const next = Math.min(max, Math.max(min, Number(state.hardware[key]) + delta));
            setHardwareValue(key, next);
            return;
        }
        const check = event.target.closest('[data-check-path]');
        if (check) {
            checkPath(check.dataset.checkPath);
        }
    }

    function bindEvents() {
        const form = $('#wizard-form');
        form.addEventListener('input', onFieldChange);
        form.addEventListener('change', onFieldChange);
        form.addEventListener('click', onFormClick);
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            if (state.step < 5) go(state.step + 1);
        });

        $('#next-button').addEventListener('click', () => go(state.step + 1));
        $('#back-button').addEventListener('click', () => go(state.step - 1));
        $('#validate-button').addEventListener('click', () => validateOnServer());
        $('#deploy-button').addEventListener('click', deploy);
        $('#download-button').addEventListener('click', downloadPlan);
        $('#copy-button').addEventListener('click', copyCommand);
        $('#theme-toggle').addEventListener('click', toggleTheme);

        $('#step-list').addEventListener('click', (event) => {
            const link = event.target.closest('[data-step-go]');
            if (link && !link.disabled) go(Number(link.dataset.stepGo));
        });
    }

    /* ----------------------------------------------------------- persistence */

    function saveDraft() {
        try {
            const byPlatform = {};
            for (const [id, value] of Object.entries(state.byPlatform)) {
                byPlatform[id] = Object.assign({}, value, { password: '' });
            }
            const snapshot = {
                step: state.step,
                maxStep: state.maxStep,
                platform: state.platform,
                template: state.template,
                name: state.name,
                hardware: state.hardware,
                byPlatform,
            };
            localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
        } catch {
            /* localStorage may be disabled; the wizard still works */
        }
    }

    function restoreDraft() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            const saved = JSON.parse(raw);
            if (saved.platform && catalog.platforms.some((entry) => entry.id === saved.platform)) {
                state.platform = saved.platform;
            }
            if (saved.template && catalog.templates.some((entry) => entry.id === saved.template)) {
                state.template = saved.template;
            }
            if (typeof saved.name === 'string') state.name = saved.name;
            if (saved.hardware && typeof saved.hardware === 'object') {
                state.hardware = Object.assign(state.hardware, saved.hardware);
            }
            if (saved.byPlatform && typeof saved.byPlatform === 'object') {
                for (const [id, value] of Object.entries(saved.byPlatform)) {
                    if (state.byPlatform[id] && value && typeof value === 'object') {
                        Object.assign(state.byPlatform[id], value, { password: '' });
                    }
                }
            }
            if (Number.isInteger(saved.step) && saved.step >= 1 && saved.step <= 5) state.step = saved.step;
            if (Number.isInteger(saved.maxStep) && saved.maxStep >= 1 && saved.maxStep <= 5) {
                state.maxStep = Math.max(state.maxStep, saved.maxStep);
            }
            state.maxStep = Math.max(state.maxStep, state.step);
        } catch {
            /* a corrupt draft must not stop the wizard */
        }
    }

    /* ---------------------------------------------------------------- theme */

    function initTheme() {
        let saved = null;
        try { saved = localStorage.getItem(THEME_KEY); } catch { /* ignore */ }
        const prefersLight = window.matchMedia('(prefers-color-scheme: light)').matches;
        document.documentElement.dataset.theme = saved === 'light' || saved === 'dark' ? saved : (prefersLight ? 'light' : 'dark');
    }

    function toggleTheme() {
        const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem(THEME_KEY, next); } catch { /* ignore */ }
    }

    /* ------------------------------------------------------------------ boot */

    function showFatal(error) {
        const wizard = $('#wizard');
        if (!wizard) return;
        wizard.innerHTML = `
            <div class="panel">
                <p class="eyebrow">Wizard unavailable</p>
                <h1>The local bridge did not answer.</h1>
                <p class="lede">Start <code>gui/server.py</code> from the vm-deploy folder and reload this page.</p>
                <pre class="preview-log">${escapeHtml(error.message || String(error))}</pre>
            </div>`;
    }

    async function boot() {
        initTheme();
        bindEvents();
        try {
            catalog = await api('/api/catalog');
        } catch (error) {
            showFatal(error);
            return;
        }
        const railEntry = $('#rail-entry');
        if (railEntry) railEntry.textContent = catalog.host.entry;
        ensurePlatformState();
        restoreDraft();
        ensurePlatformState();

        renderPlatformCards();
        renderConnection();
        renderTemplateCards();
        renderTemplateDetail();
        renderHardware();
        renderPlacement();

        layout();
        if (state.step === 5) {
            renderReview();
            validateOnServer({ auto: true });
        }
    }

    boot();
})();
