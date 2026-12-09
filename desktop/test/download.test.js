'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { downloadIso } = require('../lib/download');

const payload = crypto.randomBytes(2 * 1024 * 1024);
const digest = crypto.createHash('sha256').update(payload).digest('hex');

function server() {
    return http.createServer((req, res) => {
        const range = /bytes=(\d+)-/.exec(req.headers.range ?? '');
        if (range) {
            const start = Number(range[1]);
            res.writeHead(206, { 'content-length': payload.length - start, 'content-range': `bytes ${start}-${payload.length - 1}/${payload.length}` });
            res.end(payload.subarray(start));
            return;
        }
        res.writeHead(200, { 'content-length': payload.length });
        res.end(payload);
    });
}

test('downloads, verifies and reuses a cached file', async () => {
    const srv = server();
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${srv.address().port}/a.iso`;
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'os404x-'));
    try {
        const first = await downloadIso({ url, destDir: dir, name: 'a.iso', sha256: digest });
        assert.equal(first.cached, false);
        assert.equal(await fsp.stat(first.path).then((s) => s.size), payload.length);
        const second = await downloadIso({ url, destDir: dir, name: 'a.iso', sha256: digest });
        assert.equal(second.cached, true);
    } finally {
        srv.close();
        await fsp.rm(dir, { recursive: true, force: true });
    }
});

test('resumes a partial file and rejects a wrong checksum', async () => {
    const srv = server();
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${srv.address().port}/a.iso`;
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'os404x-'));
    try {
        await fsp.writeFile(path.join(dir, 'a.iso.part'), payload.subarray(0, 1024 * 1024));
        const done = await downloadIso({ url, destDir: dir, name: 'a.iso', sha256: digest });
        assert.equal(await fsp.stat(done.path).then((s) => s.size), payload.length);
        await fsp.rm(done.path);
        await assert.rejects(() => downloadIso({ url, destDir: dir, name: 'a.iso', sha256: 'b'.repeat(64) }), /Checksum mismatch/);
    } finally {
        srv.close();
        await fsp.rm(dir, { recursive: true, force: true });
    }
});
