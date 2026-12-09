'use strict';

const MAX_SCRIPT = 200_000;

/**
 * Everything the page can ask the helper to do goes through here.
 * The page is our own origin, but the payload is still checked: a bad
 * filename or a non-https ISO URL should fail before anything touches disk.
 */
function validateJob(job) {
    if (!job || typeof job !== 'object') throw new Error('No job was sent.');

    const script = String(job.script ?? '');
    if (!script.trim() || script.length > MAX_SCRIPT) throw new Error('The script is empty or too large.');

    const filename = String(job.filename ?? '');
    if (!/^[A-Za-z0-9._-]{1,80}\.(sh|ps1)$/.test(filename)) throw new Error('The script name is not allowed.');

    const host = ['windows', 'macos', 'linux'].includes(job.host) ? job.host : 'linux';
    const hyper = String(job.hyper ?? 'qemu').replace(/[^a-z0-9-]/gi, '');

    const iso = job.iso ?? {};
    let url;
    try {
        url = new URL(String(iso.url ?? ''));
    } catch {
        throw new Error('The ISO URL is not valid.');
    }
    if (url.protocol !== 'https:') throw new Error('The ISO URL must use https.');

    const name = String(iso.name ?? '');
    if (!/^[A-Za-z0-9._()+-]{1,160}$/.test(name)) throw new Error('The ISO file name is not allowed.');

    const sha256 = iso.sha256 ? String(iso.sha256).toLowerCase() : null;
    if (sha256 && !/^[0-9a-f]{64}$/.test(sha256)) throw new Error('The checksum is not a SHA-256 value.');

    return { script, filename, host, hyper, iso: { url: url.toString(), name, sha256 } };
}

module.exports = { validateJob };
