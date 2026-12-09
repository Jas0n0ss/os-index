'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { enabled, signFile } = require('./sslcom');

/**
 * Runs after electron-builder has assembled win-unpacked and before the NSIS
 * installer is created, so the executable that goes inside the installer is
 * already signed.
 */
module.exports = async (context) => {
    if (!enabled() || context.electronPlatformName !== 'win32') return;
    const dir = context.appOutDir;
    for (const name of fs.readdirSync(dir)) {
        if (/\.exe$/i.test(name)) signFile(path.join(dir, name));
    }
};
