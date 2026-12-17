'use strict';

/**
 * Tests for the web GUI probe the opnsense and pfsense modules share: one request per address
 * and scan, whichever module asks first.
 */

const assert = require('node:assert');
const { X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');

const build = path.join(__dirname, '..', 'build', 'lib');
const firewallGui = require(path.join(build, 'firewall-gui.js'));
const opnsense = require(path.join(build, 'adapters', 'opnsense.js'));
const pfsense = require(path.join(build, 'adapters', 'pfsense.js'));
const selfsigned = require('./selfsigned.fixture');

const OPNSENSE_LOGIN = fs.readFileSync(path.join(__dirname, 'fixtures', 'opnsense-login.html'), 'utf8');

function freshOptions() {
    return {
        newInstances: [],
        existingInstances: [],
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

/** An https server answering `body` on `/`, counting the requests */
function serve(body) {
    return new Promise((resolve, reject) => {
        const server = https.createServer({ key: selfsigned.key, cert: selfsigned.cert }, (req, res) => {
            server.requests++;
            res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
            res.end(body);
        });
        server.requests = 0;
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

const close = server => new Promise(resolve => server.close(resolve));

const detect = (module, options, port) =>
    new Promise(resolve => module.detectOnPort('127.0.0.1', port, options, (err, found) => resolve(found)));

describe('firewall web GUI probe', () => {
    it('writes a fingerprint in any spelling the way the adapters store it', () => {
        assert.strictEqual(firewallGui.normalizeFingerprint('ab:cd:0f'), 'AB:CD:0F');
        assert.strictEqual(firewallGui.normalizeFingerprint('abcd0f'), 'AB:CD:0F');
        assert.strictEqual(firewallGui.normalizeFingerprint(''), '');
        assert.strictEqual(firewallGui.normalizeFingerprint(undefined), '');
    });

    it('answers the page and the certificate fingerprint', async function () {
        this.timeout(5000);
        const server = await serve(OPNSENSE_LOGIN);
        try {
            const answer = await new Promise(resolve =>
                firewallGui.guiPage('127.0.0.1', server.address().port, freshOptions(), resolve),
            );
            assert.strictEqual(answer.page, OPNSENSE_LOGIN);
            assert.strictEqual(answer.fingerprint, new X509Certificate(selfsigned.cert).fingerprint256);
        } finally {
            await close(server);
        }
    });

    it('fetches the page once when both modules check the same address in one scan', async function () {
        this.timeout(5000);
        const server = await serve(OPNSENSE_LOGIN);
        const options = freshOptions();
        try {
            const port = server.address().port;
            assert.strictEqual(await detect(opnsense, options, port), true);
            assert.strictEqual(await detect(pfsense, options, port), false);

            assert.strictEqual(server.requests, 1);
            assert.deepStrictEqual(
                options.newInstances.map(i => i._id),
                ['system.adapter.opnsense.0'],
            );
        } finally {
            await close(server);
        }
    });

    it('also fetches it once when the second module asks while the request is on its way', async function () {
        this.timeout(5000);
        const server = await serve(OPNSENSE_LOGIN);
        const options = freshOptions();
        try {
            const port = server.address().port;
            const found = await Promise.all([detect(pfsense, options, port), detect(opnsense, options, port)]);

            assert.deepStrictEqual(found, [false, true]);
            assert.strictEqual(server.requests, 1);
        } finally {
            await close(server);
        }
    });

    it('asks again in the next scan', async function () {
        this.timeout(5000);
        const server = await serve(OPNSENSE_LOGIN);
        try {
            const port = server.address().port;
            await detect(opnsense, freshOptions(), port);
            await detect(opnsense, freshOptions(), port);

            assert.strictEqual(server.requests, 2);
        } finally {
            await close(server);
        }
    });
});
