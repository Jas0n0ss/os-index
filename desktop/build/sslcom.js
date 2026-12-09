'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/** True when the CI has an SSL.com eSigner account and the CodeSignTool jar. */
function enabled() {
    return Boolean(
        process.env.SSLCOM_USERNAME
        && process.env.SSLCOM_PASSWORD
        && process.env.SSLCOM_CREDENTIAL_ID
        && process.env.SSLCOM_TOTP_SECRET
        && process.env.SSLCOM_JAR
        // Azure Trusted Signing takes precedence when it is configured.
        && !process.env.AZURE_SIGNING_ENDPOINT
        && !process.env.SIGNPATH_API_TOKEN,
    );
}

/** Sign one file in place with CodeSignTool (cloud HSM, no pfx on the runner). */
function signFile(file) {
    const jar = process.env.SSLCOM_JAR;
    if (!fs.existsSync(jar)) throw new Error(`SSLCOM_JAR does not exist: ${jar}`);

    const args = [
        '-jar', jar, 'sign',
        '-username', process.env.SSLCOM_USERNAME,
        '-password', process.env.SSLCOM_PASSWORD,
        '-credential_id', process.env.SSLCOM_CREDENTIAL_ID,
        '-totp_secret', process.env.SSLCOM_TOTP_SECRET,
        '-input_file_path', file,
        '-override', 'true',
        '-malware_block', 'false',
        '-environment_name', process.env.SSLCOM_ENVIRONMENT || 'PROD',
    ];

    console.log(`[sslcom] signing ${path.basename(file)}`);
    const result = spawnSync('java', args, { stdio: 'inherit' });
    if (result.status !== 0) throw new Error(`SSL.com CodeSignTool failed for ${file}`);
}

module.exports = { enabled, signFile };
