'use strict';

const path = require('node:path');
const { enabled, signFile } = require('./sslcom');

/**
 * Signs the installers themselves (the NSIS setup and any standalone exe).
 * The app executable was already signed in after-pack.
 */
module.exports = async (buildResult) => {
    if (!enabled()) return;
    for (const file of buildResult.artifactPaths ?? []) {
        if (!/\.exe$/i.test(file)) continue;
        if (/uninstall/i.test(path.basename(file))) continue;
        signFile(file);
    }
};
