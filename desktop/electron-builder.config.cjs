'use strict';

/**
 * electron-builder configuration, built from package.json plus Azure Trusted
 * Signing when the CI has the AZURE_SIGNING_* variables. Without them the
 * Windows build stays unsigned and nothing changes.
 */
const pkg = require('./package.json');

const endpoint = process.env.AZURE_SIGNING_ENDPOINT;
const win = { ...pkg.build.win };

if (endpoint && !process.env.SIGNPATH_API_TOKEN) {
    const required = {
        AZURE_SIGNING_ACCOUNT: process.env.AZURE_SIGNING_ACCOUNT,
        AZURE_SIGNING_PROFILE: process.env.AZURE_SIGNING_PROFILE,
        AZURE_SIGNING_PUBLISHER: process.env.AZURE_SIGNING_PUBLISHER,
        AZURE_TENANT_ID: process.env.AZURE_TENANT_ID,
        AZURE_CLIENT_ID: process.env.AZURE_CLIENT_ID,
        AZURE_CLIENT_SECRET: process.env.AZURE_CLIENT_SECRET,
    };
    const missing = Object.entries(required).filter(([, value]) => !value).map(([name]) => name);
    if (missing.length > 0) throw new Error(`Azure signing is configured but missing: ${missing.join(', ')}`);

    win.azureSignOptions = {
        endpoint,
        codeSigningAccountName: required.AZURE_SIGNING_ACCOUNT,
        certificateProfileName: required.AZURE_SIGNING_PROFILE,
        // Must match the publisher shown by the certificate profile.
        publisherName: required.AZURE_SIGNING_PUBLISHER,
        fileDigest: 'SHA256',
    };
}

module.exports = {
    ...pkg.build,
    win,
    afterPack: 'build/after-pack.js',
    afterAllArtifactBuild: 'build/after-all-artifacts.js',
};
