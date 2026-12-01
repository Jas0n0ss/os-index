/* Product logos, taken from each vendor's own website (see img/logos/README.md
   for the source of every file). Trademarks belong to their owners and are used
   only to identify each product. */
window.isoLogos = {
    ubuntu: 'ubuntu.png',
    'centos-stream': 'centos.svg',
    rocky: 'rocky.svg',
    rhel: 'rhel.svg',
    deepin: 'deepin.png',
    uos: 'uos.png',
    openeuler: 'openeuler.svg',
    kali: 'kali.png',
    windows: 'windows.svg',
    atlas: 'atlas.svg',
    'sql-server': 'sql-server-logo.svg',
    mysql: 'mysql.svg',
    mariadb: 'mariadb.png',
    postgresql: 'postgresql.svg',
    openjdk: 'openjdk.svg',
    opencloudos: 'opencloudos.png',
    anolis: 'anolis.png',
    'alibaba-cloud-linux': 'alibabacloud.svg',
    talos: 'talos.svg',
    esxi: 'esxi.png',
    vcenter: 'vcenter.png',
    'vmware-workstation-pro': 'vmware-workstation-pro.png',
    'vmware-fusion-pro': 'vmware-fusion-pro.png',
    vmrc: 'vmware.svg',
    'asus-rt-be88u': 'asus.svg',
    'xiaomi-cr660x': 'xiaomi.svg',
    'raspberry-pi-4b': 'raspberrypi.svg',
    'openwrt-x86': 'openwrt.svg',
    'oracle-database': 'oracle.png',
    'oracle-jdk': 'oracle.png',
    office: 'office.svg',
    chocolatey: 'chocolatey.svg',
    almalinux: 'almalinux.png',
    debian: 'debian.svg',
    fedora: 'fedora.png',
    opensuse: 'opensuse.png',
    arch: 'arch.png',
    proxmox: 'proxmox.svg',
    truenas: 'truenas.png',
    ventoy: 'ventoy.png',
    linuxmint: 'linuxmint.png',
    manjaro: 'manjaro.svg',
    alpine: 'alpine.svg',
    fnos: 'fnos.png',
    rufus: 'rufus.png',
    etcher: 'etcher.png',
    'rpi-imager': 'rpi-imager.png',
    iventoy: 'iventoy.png',
    netbootxyz: 'netbootxyz.svg',
    ipxe: 'ipxe.png',
    gparted: 'gparted.png',
    clonezilla: 'clonezilla.png',
    systemrescue: 'systemrescue.png',
    memtest86plus: 'memtest86plus.png',
};

/** Marks drawn in black that need inverting on the dark theme. */
window.isoLogosDarkInk = new Set(['kali', 'openjdk']);

/** Which mark each product, family or page uses. */
window.isoLogoFor = (() => {
    const alias = {
        'windows-11': 'windows',
        'windows-10': 'windows',
        'windows-server': 'windows',
        'windows-archive': 'windows',
        activation: 'windows',
    };
    /** An <img> for an id, or '' when there is no logo (the caller shows a monogram). */
    return (id, className = 'logo') => {
        const key = alias[id] ?? id;
        const file = window.isoLogos[key];
        if (!file) return '';
        const ink = window.isoLogosDarkInk.has(key) ? ' logo-dark-ink' : '';
        return `<img class="${className}${ink}" src="img/logos/${file}" alt="" width="24" height="24" decoding="async">`;
    };
})();
