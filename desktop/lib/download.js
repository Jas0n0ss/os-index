'use strict';

const https = require('node:https');
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_REDIRECTS = 5;

function request(url, start, redirects = 0) {
    return new Promise((resolve, reject) => {
        const client = url.startsWith('https:') ? https : http;
        const request = client.get(url, {
            headers: start > 0 ? { range: `bytes=${start}-` } : {},
            timeout: 60_000,
        }, (response) => {
            const status = response.statusCode ?? 0;
            if ([301, 302, 303, 307, 308].includes(status) && response.headers.location && redirects < MAX_REDIRECTS) {
                response.resume();
                resolve(request(new URL(response.headers.location, url).toString(), start, redirects + 1));
                return;
            }
            if (status !== 200 && status !== 206) {
                response.resume();
                reject(new Error(`The server answered ${status}.`));
                return;
            }
            resolve(response);
        });
        request.on('timeout', () => request.destroy(new Error('The download timed out.')));
        request.on('error', reject);
    });
}

function sha256File(file) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(file);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('error', reject);
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

async function downloadIso({ url, destDir, name, sha256, onProgress = () => {} }) {
    await fsp.mkdir(destDir, { recursive: true });
    const final = path.join(destDir, name);
    const part = `${final}.part`;

    const exists = await fsp.stat(final).then(() => true).catch(() => false);
    if (exists) {
        if (!sha256 || (await sha256File(final)) === sha256) {
            onProgress({ percent: 100, received: 1, total: 1, text: 'cached' });
            return { path: final, cached: true };
        }
        await fsp.unlink(final);
    }

    let start = await fsp.stat(part).then((info) => info.size).catch(() => 0);
    const response = await request(url, start);
    if (response.statusCode === 200) start = 0;

    const total = Number(response.headers['content-length'] ?? 0) + start || 0;
    const out = fs.createWriteStream(part, { flags: start > 0 ? 'a' : 'w' });
    let received = start;
    let last = 0;

    await new Promise((resolve, reject) => {
        response.on('data', (chunk) => {
            received += chunk.length;
            const now = Date.now();
            if (now - last > 400) {
                last = now;
                onProgress({
                    percent: total ? Math.min(100, Math.round((received / total) * 100)) : 0,
                    received,
                    total,
                });
            }
        });
        response.on('error', reject);
        out.on('error', reject);
        out.on('finish', resolve);
        response.pipe(out);
    });

    onProgress({ percent: 100, received, total, text: 'verifying' });
    if (sha256) {
        const got = await sha256File(part);
        if (got !== sha256) {
            await fsp.unlink(part).catch(() => {});
            throw new Error(`Checksum mismatch: expected ${sha256}, got ${got}. The partial file was deleted.`);
        }
    }
    await fsp.rename(part, final);
    return { path: final, cached: false };
}

module.exports = { downloadIso, sha256File, request };
