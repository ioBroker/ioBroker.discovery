'use strict';

/**
 * Tests for the OPNsense detection.
 *
 * OPNsense announces nothing over mDNS or SSDP, so the module asks for the login page of the web
 * GUI (https on 443, self-signed certificate). `opnsense-login.html` is that page as OPNsense
 * 26.7.10 serves it without a session (CSRF token replaced); `proxmox-login.html` is the login
 * page of Proxmox VE 9 (host name replaced), another self-signed https GUI often found on the
 * same network; `pfsense-login.html` is the login page of pfSense CE 2.8.1 (CSRF token replaced).
 *
 * The test servers listen on a free port and use detectOnPort(), so the tests also run where
 * port 443 cannot be opened (CI without root).
 */

const assert = require('node:assert');
const { X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');

const opnsense = require(path.join('..', '..', 'build', 'lib', 'adapters', 'opnsense.js'));
const selfsigned = require('../selfsigned.fixture');

const fixture = name => fs.readFileSync(path.join(__dirname, '..', 'fixtures', name), 'utf8');
const OPNSENSE_LOGIN = fixture('opnsense-login.html');
const PROXMOX_LOGIN = fixture('proxmox-login.html');

// pfSense, which OPNsense was forked from, uses the same login form field names
const PFSENSE_LOGIN = fixture('pfsense-login.html');

function freshOptions(existingInstances = []) {
    return {
        newInstances: [],
        existingInstances,
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

/** An https server with a self-signed certificate on a free port, answering `body` on `/` */
function serve(body) {
    return new Promise((resolve, reject) => {
        const server = https.createServer({ key: selfsigned.key, cert: selfsigned.cert }, (req, res) => {
            if (req.url !== '/') {
                res.writeHead(404);
                return res.end('no');
            }
            res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
            res.end(body);
        });
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

const close = server => new Promise(resolve => server.close(resolve));

// the test certificate as the adapter stores it, e.g. "AB:CD:..."
const FINGERPRINT = new X509Certificate(selfsigned.cert).fingerprint256;

/** Runs detectOnPort() (or detect() without a port) and counts the callbacks */
function detect(options, ip = '127.0.0.1', port) {
    return new Promise(resolve => {
        let calls = 0;
        const cb = (err, found, addr) => {
            calls++;
            // give a second (forbidden) callback the chance to show up
            setImmediate(() => resolve({ err, found, addr, calls }));
        };
        if (port === undefined) {
            opnsense.detect(ip, {}, options, cb);
        } else {
            opnsense.detectOnPort(ip, port, options, cb);
        }
    });
}

describe('opnsense login page recognition', () => {
    it('recognises the OPNsense login page', () => {
        assert.strictEqual(opnsense.isOpnsenseLogin(OPNSENSE_LOGIN), true);
    });

    it('still recognises it with another theme', () => {
        const otherTheme = OPNSENSE_LOGIN.replace(/\/ui\/themes\/opnsense\//g, '/ui/themes/rebellion/');
        assert.strictEqual(opnsense.isOpnsenseLogin(otherTheme), true);
    });

    it('does not take pfSense for OPNsense, although the login form is the same', () => {
        assert.strictEqual(opnsense.isOpnsenseLogin(PFSENSE_LOGIN), false);
    });

    it('does not take Proxmox or other pages for OPNsense', () => {
        assert.strictEqual(opnsense.isOpnsenseLogin(PROXMOX_LOGIN), false);
        // a page that only mentions OPNsense somewhere is not enough
        assert.strictEqual(
            opnsense.isOpnsenseLogin('<html><title>My router</title><body>OPNsense /ui/themes/</body></html>'),
            false,
        );
        assert.strictEqual(opnsense.isOpnsenseLogin('<html><title>OPNsense forum</title></html>'), false);
        assert.strictEqual(opnsense.isOpnsenseLogin(''), false);
        assert.strictEqual(opnsense.isOpnsenseLogin(null), false);
    });
});

describe('opnsense detection', () => {
    it('gives the watchdog more room than the probe needs', () => {
        assert.ok(opnsense.timeout > 1400, `timeout ${opnsense.timeout}`);
        assert.deepStrictEqual(opnsense.type, ['ip']);
    });

    it('proposes a switched-off instance for a firewall behind a self-signed certificate', async function () {
        this.timeout(5000);
        const server = await serve(OPNSENSE_LOGIN);
        const options = freshOptions();

        try {
            const port = server.address().port;
            const { err, found, addr, calls } = await detect(options, '127.0.0.1', port);

            assert.strictEqual(err, null);
            assert.strictEqual(found, true);
            assert.strictEqual(addr, '127.0.0.1');
            assert.strictEqual(calls, 1);
            assert.strictEqual(options.newInstances.length, 1);
            const inst = options.newInstances[0];
            assert.strictEqual(inst._id, 'system.adapter.opnsense.0');
            assert.strictEqual(inst.common.enabled, false);
            assert.deepStrictEqual(inst.native, { host: '127.0.0.1', port, protocol: 'https' });
            assert.deepStrictEqual(inst.comment.add, ['OPNsense', '127.0.0.1']);
            // only a line of text: no input may write API credentials into the instance unencrypted
            assert.ok(inst.comment.inputs.every(i => i.type === 'comment' && !i.name));
            assert.ok(inst.comment.inputs[0].def.includes('API key'));
        } finally {
            await close(server);
        }
    });

    it('shows the setup hint in the language of the installation', async function () {
        this.timeout(5000);
        const server = await serve(OPNSENSE_LOGIN);
        const options = { ...freshOptions(), language: 'de' };

        try {
            await detect(options, '127.0.0.1', server.address().port);

            assert.ok(options.newInstances[0].comment.inputs[0].def.includes('API-Schlüssel'));
        } finally {
            await close(server);
        }
    });

    it('does not propose anything for another self-signed GUI', async function () {
        this.timeout(5000);
        const server = await serve(PROXMOX_LOGIN);
        const options = freshOptions();

        try {
            const { found, calls } = await detect(options, '127.0.0.1', server.address().port);

            assert.strictEqual(found, false);
            assert.strictEqual(calls, 1);
            assert.strictEqual(options.newInstances.length, 0);
        } finally {
            await close(server);
        }
    });

    it('leaves a firewall alone that already has an instance, without probing it', async () => {
        const options = freshOptions([
            { _id: 'system.adapter.opnsense.0', common: { name: 'opnsense' }, native: { host: '10.0.0.1' } },
        ]);
        const started = Date.now();
        const { found, calls } = await detect(options, '10.0.0.1');

        assert.strictEqual(found, false);
        assert.strictEqual(calls, 1);
        assert.strictEqual(options.newInstances.length, 0);
        assert.ok(Date.now() - started < 200, 'must answer without a network request');
    });

    it('does not propose a firewall again that has an instance under another address (CARP VIP)', async function () {
        this.timeout(5000);
        const server = await serve(OPNSENSE_LOGIN);
        // the adapter accepts the fingerprint in any spelling
        const stored = FINGERPRINT.replace(/:/g, '').toLowerCase();
        const options = freshOptions([
            {
                _id: 'system.adapter.opnsense.0',
                common: { name: 'opnsense' },
                native: { host: '192.0.2.1', certFingerprint: stored },
            },
        ]);

        try {
            const { found, calls } = await detect(options, '127.0.0.1', server.address().port);

            assert.strictEqual(found, false);
            assert.strictEqual(calls, 1);
            assert.strictEqual(options.newInstances.length, 0);
        } finally {
            await close(server);
        }
    });

    it('still proposes a firewall whose certificate differs from that of an existing instance', async function () {
        this.timeout(5000);
        const server = await serve(OPNSENSE_LOGIN);
        const options = freshOptions([
            {
                _id: 'system.adapter.opnsense.0',
                common: { name: 'opnsense' },
                native: { host: '192.0.2.1', certFingerprint: FINGERPRINT.replace(/^../, '00') },
            },
        ]);

        try {
            const { found } = await detect(options, '127.0.0.1', server.address().port);

            assert.strictEqual(found, true);
            assert.strictEqual(options.newInstances[0]._id, 'system.adapter.opnsense.1');
        } finally {
            await close(server);
        }
    });

    it('proposes a firewall seen under two addresses in one scan once', async function () {
        this.timeout(5000);
        const server = await serve(OPNSENSE_LOGIN);
        const options = freshOptions();

        try {
            const port = server.address().port;
            await detect(options, '127.0.0.1', port);
            // as if the first answer had come from the firewall's other address
            options.newInstances[0].native.host = '192.0.2.1';
            const { found, calls } = await detect(options, '127.0.0.1', port);

            assert.strictEqual(found, false);
            assert.strictEqual(calls, 1);
            assert.strictEqual(options.newInstances.length, 1);
            // nothing beyond the address goes into the stored proposal
            assert.deepStrictEqual(Object.keys(options.newInstances[0].native), ['host', 'port', 'protocol']);
        } finally {
            await close(server);
        }
    });

    it('reports "not found" once when nothing answers', async function () {
        // the probe gives up after 1.4 s, before the watchdog fires
        this.timeout(10000);
        // TEST-NET-1, never routed
        const { err, found, calls } = await detect(freshOptions(), '192.0.2.1');

        assert.strictEqual(err, null);
        assert.strictEqual(found, false);
        assert.strictEqual(calls, 1);
    });
});
