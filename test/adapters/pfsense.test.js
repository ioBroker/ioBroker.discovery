'use strict';

/**
 * Tests for the pfSense detection.
 *
 * pfSense announces nothing over mDNS or SSDP, so the module asks for the login page of the web
 * GUI (https on 443, self-signed certificate). `pfsense-login.html` is that page as pfSense CE
 * 2.8.1 serves it without a session (CSRF token replaced); `opnsense-login.html` is the login
 * page of OPNsense 26.7.10, a pfSense fork with the same login form fields; `proxmox-login.html`
 * is the login page of Proxmox VE 9 (host name replaced), another self-signed https GUI often
 * found on the same network.
 *
 * The test servers listen on a free port and use detectOnPort(), so the tests also run where
 * port 443 cannot be opened (CI without root).
 */

const assert = require('node:assert');
const { X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');

const pfsense = require(path.join('..', '..', 'build', 'lib', 'adapters', 'pfsense.js'));
const selfsigned = require('../selfsigned.fixture');

const fixture = name => fs.readFileSync(path.join(__dirname, '..', 'fixtures', name), 'utf8');
const PFSENSE_LOGIN = fixture('pfsense-login.html');
const OPNSENSE_LOGIN = fixture('opnsense-login.html');
const PROXMOX_LOGIN = fixture('proxmox-login.html');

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
            pfsense.detect(ip, {}, options, cb);
        } else {
            pfsense.detectOnPort(ip, port, options, cb);
        }
    });
}

describe('pfsense login page recognition', () => {
    it('recognises the pfSense login page', () => {
        assert.strictEqual(pfsense.isPfsenseLogin(PFSENSE_LOGIN), true);
    });

    it('still recognises it when the title shows the host name or is translated', () => {
        const withHost = PFSENSE_LOGIN.replace('<title>pfSense - Login</title>', '<title>fw1 - Login</title>');
        const german = PFSENSE_LOGIN.replace('<title>pfSense - Login</title>', '<title>pfSense - Anmeldung</title>');
        assert.notStrictEqual(withHost, PFSENSE_LOGIN);
        assert.strictEqual(pfsense.isPfsenseLogin(withHost), true);
        assert.strictEqual(pfsense.isPfsenseLogin(german), true);
    });

    it('does not take OPNsense for pfSense, although the login form is the same', () => {
        assert.strictEqual(pfsense.isPfsenseLogin(OPNSENSE_LOGIN), false);
    });

    it('does not take Proxmox or other pages for pfSense', () => {
        assert.strictEqual(pfsense.isPfsenseLogin(PROXMOX_LOGIN), false);
        // the script alone, without the login form, is not enough
        assert.strictEqual(
            pfsense.isPfsenseLogin('<html><title>pfSense - Login</title><script src="/js/pfSense.js"></script></html>'),
            false,
        );
        assert.strictEqual(pfsense.isPfsenseLogin('<html><title>pfSense forum</title></html>'), false);
        assert.strictEqual(pfsense.isPfsenseLogin(''), false);
        assert.strictEqual(pfsense.isPfsenseLogin(null), false);
    });
});

describe('pfsense detection', () => {
    it('gives the watchdog more room than the probe needs', () => {
        assert.ok(pfsense.timeout > 1400, `timeout ${pfsense.timeout}`);
        assert.deepStrictEqual(pfsense.type, ['ip']);
    });

    it('proposes a switched-off instance for a firewall behind a self-signed certificate', async function () {
        this.timeout(5000);
        const server = await serve(PFSENSE_LOGIN);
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
            assert.strictEqual(inst._id, 'system.adapter.pfsense.0');
            assert.strictEqual(inst.common.enabled, false);
            assert.deepStrictEqual(inst.native, { host: '127.0.0.1', port, protocol: 'https' });
            assert.deepStrictEqual(inst.comment.add, ['pfSense', '127.0.0.1']);
            // only a line of text: no input may write the API key into the instance unencrypted
            assert.ok(inst.comment.inputs.every(i => i.type === 'comment' && !i.name));
            assert.ok(inst.comment.inputs[0].def.includes('REST API'));
        } finally {
            await close(server);
        }
    });

    it('shows the setup hint in the language of the installation', async function () {
        this.timeout(5000);
        const server = await serve(PFSENSE_LOGIN);
        const options = { ...freshOptions(), language: 'de' };

        try {
            await detect(options, '127.0.0.1', server.address().port);

            assert.ok(options.newInstances[0].comment.inputs[0].def.includes('API-Schlüssel'));
        } finally {
            await close(server);
        }
    });

    it('does not propose anything for OPNsense or another self-signed GUI', async function () {
        this.timeout(5000);
        for (const page of [OPNSENSE_LOGIN, PROXMOX_LOGIN]) {
            const server = await serve(page);
            const options = freshOptions();

            try {
                const { found, calls } = await detect(options, '127.0.0.1', server.address().port);

                assert.strictEqual(found, false);
                assert.strictEqual(calls, 1);
                assert.strictEqual(options.newInstances.length, 0);
            } finally {
                await close(server);
            }
        }
    });

    it('leaves a firewall alone that already has an instance, without probing it', async () => {
        const options = freshOptions([
            { _id: 'system.adapter.pfsense.0', common: { name: 'pfsense' }, native: { host: '10.0.0.1' } },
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
        const server = await serve(PFSENSE_LOGIN);
        // the adapter accepts the fingerprint in any spelling
        const stored = FINGERPRINT.replace(/:/g, '').toLowerCase();
        const options = freshOptions([
            {
                _id: 'system.adapter.pfsense.0',
                common: { name: 'pfsense' },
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
        const server = await serve(PFSENSE_LOGIN);
        const options = freshOptions([
            {
                _id: 'system.adapter.pfsense.0',
                common: { name: 'pfsense' },
                native: { host: '192.0.2.1', certFingerprint: FINGERPRINT.replace(/^../, '00') },
            },
        ]);

        try {
            const { found } = await detect(options, '127.0.0.1', server.address().port);

            assert.strictEqual(found, true);
            assert.strictEqual(options.newInstances[0]._id, 'system.adapter.pfsense.1');
        } finally {
            await close(server);
        }
    });

    it('proposes a firewall seen under two addresses in one scan once', async function () {
        this.timeout(5000);
        const server = await serve(PFSENSE_LOGIN);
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
