'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { validateJob } = require('../lib/validate');

const base = {
    script: 'echo hello',
    filename: 'lab-hyperv.ps1',
    host: 'windows',
    hyper: 'hyperv',
    iso: { url: 'https://example.com/a.iso', name: 'a.iso', sha256: 'a'.repeat(64) },
};

test('accepts a well-formed job', () => {
    const job = validateJob(base);
    assert.equal(job.host, 'windows');
    assert.equal(job.iso.sha256, 'a'.repeat(64));
});

test('rejects a script name that is not sh or ps1', () => {
    assert.throws(() => validateJob({ ...base, filename: 'run.exe' }), /script name/i);
});

test('rejects a plain-http ISO URL', () => {
    assert.throws(() => validateJob({ ...base, iso: { ...base.iso, url: 'http://example.com/a.iso' } }), /https/i);
});

test('rejects a bad checksum', () => {
    assert.throws(() => validateJob({ ...base, iso: { ...base.iso, sha256: 'xyz' } }), /SHA-256/i);
});

test('rejects a path in the ISO name', () => {
    assert.throws(() => validateJob({ ...base, iso: { ...base.iso, name: '../a.iso' } }), /file name/i);
});
