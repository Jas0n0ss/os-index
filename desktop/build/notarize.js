'use strict';

const path = require('node:path');

/**
 * electron-builder's afterSign hook. Notarization needs an Apple Developer ID
 * certificate and an app-specific password; when the three APPLE_* variables
 * are missing (a fork, a local build, CI without secrets) it is skipped and
 * the app is still produced, unsigned.
 */
exports.default = async function notarize(context) {
    const { electronPlatformName, appOutDir, packager } = context;
    if (electronPlatformName !== 'darwin') return;

    const { APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID } = process.env;
    if (!APPLE_ID || !APPLE_APP_SPECIFIC_PASSWORD || !APPLE_TEAM_ID) {
        console.log('[notarize] APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID are not set; skipping.');
        return;
    }

    const { notarize } = require('@electron/notarize');
    const appPath = path.join(appOutDir, `${packager.appInfo.productFilename}.app`);
    console.log('[notarize]', appPath);
    await notarize({
        appPath,
        appleId: APPLE_ID,
        appleIdPassword: APPLE_APP_SPECIFIC_PASSWORD,
        teamId: APPLE_TEAM_ID,
    });
};
