'use strict';

/**
 * Tests for the OpenEPaperLink access point detection (GET /sysinfo on port 80).
 *
 * The answer below follows handleSysinfoRequest in ESP32_AP-Flasher/src/ota.cpp of the AP firmware 3.01, with
 * placeholder values. A local server stands in for the access point, so the tests never touch the network.
 */

const assert = require('node:assert');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const oepl = require(path.join('..', '..', 'build', 'lib', 'adapters', 'openepaperlink.js'));

const SYSINFO = {
    alias: 'Kitchen',
    env: 'ESP32_S3_16_8_YELLOW_AP',
    buildtime: '1764151998',
    buildversion: '3.01',
    sha: '0000000000000000000000000000000000000000',
    psramsize: 8383511,
    flashsize: 16777216,
    rollback: true,
    ap_version: 37,
    ap_type: 198,
    ap_typename: 'ESP32-C6',
    channel: 11,
    heapsize: 296128,
    hasC6: 1,
};

// firmware 2.01 (2023) answers with the first eight keys only
const SYSINFO_201 = {
    alias: 'OpenEpaperLink',
    env: 'ESP32_S3_16_8_YELLOW_AP',
    buildtime: '1696700000',
    buildversion: '2.01',
    sha: '0000000000000000000000000000000000000000',
    psramsize: 8383511,
    flashsize: 16777216,
    rollback: false,
};

function freshOptions(existingInstances = []) {
    return {
        newInstances: [],
        existingInstances,
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

function serveHttp(port, answer) {
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            const result = answer(req.url);
            if (!result) {
                res.writeHead(404);
                return res.end('not found');
            }
            const [status, body] = result;
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(typeof body === 'string' ? body : JSON.stringify(body));
        });
        server.on('error', reject);
        server.listen(port, '127.0.0.1', () => resolve(server));
    });
}

const close = server => new Promise(resolve => server.close(resolve));

/** true when a test server may bind this port here */
function portUsable(port) {
    return new Promise(resolve => {
        const probe = net.createServer();
        probe.once('error', () => resolve(false));
        probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
    });
}

function detect(options, ip = '127.0.0.1') {
    return new Promise(resolve => {
        oepl.detect(ip, {}, options, (err, found, addr) => resolve({ err, found, addr }));
    });
}

describe('openepaperlink detection', () => {
    it('leaves the watchdog room and probes IP devices', () => {
        assert.ok(oepl.timeout > 1400, `timeout ${oepl.timeout}`);
        assert.deepStrictEqual(oepl.type, ['ip']);
    });

    it('needs all keys of the AP firmware, not just any JSON', () => {
        assert.strictEqual(oepl.isOeplSysinfo(SYSINFO), true);
        assert.strictEqual(oepl.isOeplSysinfo(SYSINFO_201), true);
        const { rollback, ...withoutRollback } = SYSINFO;
        assert.strictEqual(rollback, true);
        assert.strictEqual(oepl.isOeplSysinfo(withoutRollback), false);
        assert.strictEqual(oepl.isOeplSysinfo({ ...SYSINFO, env: 1 }), false);
        assert.strictEqual(oepl.isOeplSysinfo({ alias: 'x', env: 'y', version: '1.0' }), false);
        assert.strictEqual(oepl.isOeplSysinfo([]), false);
        assert.strictEqual(oepl.isOeplSysinfo(null), false);
    });

    describe('against a local access point', function () {
        let server;

        before(async function () {
            if (!(await portUsable(80))) {
                return this.skip();
            }
            server = await serveHttp(80, url => (url === '/sysinfo' ? [200, SYSINFO] : null));
        });

        after(async () => {
            if (server) {
                await close(server);
            }
        });

        it('proposes one instance with the access point in native.aps', async function () {
            this.timeout(5000);
            const options = freshOptions();

            const { found } = await detect(options);

            assert.strictEqual(found, true);
            assert.strictEqual(options.newInstances.length, 1);
            assert.strictEqual(options.newInstances[0].common.name, 'openepaperlink');
            assert.deepStrictEqual(options.newInstances[0].native, { aps: [{ host: '127.0.0.1' }] });
            assert.ok(options.newInstances[0].comment.add[0].includes('3.01'));
        });

        it('skips an access point that an instance already has', async function () {
            this.timeout(5000);
            const options = freshOptions([
                {
                    _id: 'system.adapter.openepaperlink.0',
                    common: { name: 'openepaperlink' },
                    native: { aps: [{ host: '127.0.0.1', key: 'kitchen' }] },
                },
            ]);

            const { found } = await detect(options);

            assert.strictEqual(found, false);
            assert.strictEqual(options.newInstances.length, 0);
        });

        it('extends an instance that lists a different access point', async function () {
            this.timeout(5000);
            const configured = {
                _id: 'system.adapter.openepaperlink.0',
                common: { name: 'openepaperlink' },
                native: { aps: [{ host: '192.0.2.10', key: 'hall' }], pollSec: 30 },
            };
            const options = freshOptions([configured]);

            const { found } = await detect(options);

            assert.strictEqual(found, true);
            assert.strictEqual(options.newInstances.length, 1);
            const extension = options.newInstances[0];
            assert.strictEqual(extension._id, 'system.adapter.openepaperlink.0');
            assert.strictEqual(extension._existing, true);
            assert.deepStrictEqual(extension.native.aps, [{ host: '192.0.2.10', key: 'hall' }, { host: '127.0.0.1' }]);
            assert.strictEqual(extension.native.pollSec, 30);
            assert.ok(extension.comment.extended[0].includes('127.0.0.1'));
            assert.deepStrictEqual(
                configured.native.aps,
                [{ host: '192.0.2.10', key: 'hall' }],
                'the configured instance stays as it is',
            );
        });

        it('extends an instance without access points', async function () {
            this.timeout(5000);
            const options = freshOptions([
                { _id: 'system.adapter.openepaperlink.0', common: { name: 'openepaperlink' }, native: {} },
            ]);

            const { found } = await detect(options);

            assert.strictEqual(found, true);
            assert.strictEqual(options.newInstances.length, 1);
            assert.deepStrictEqual(options.newInstances[0].native.aps, [{ host: '127.0.0.1' }]);
        });

        it('adds a second access point to the same proposal', async function () {
            this.timeout(5000);
            const options = freshOptions();
            options.newInstances.push({
                _id: 'system.adapter.openepaperlink.0',
                common: { name: 'openepaperlink' },
                native: { aps: [{ host: '192.0.2.10' }] },
                comment: { add: ['OpenEPaperLink AP 3.01 Hall (192.0.2.10)'] },
            });

            const { found } = await detect(options);

            assert.strictEqual(found, false);
            assert.strictEqual(options.newInstances.length, 1);
            assert.deepStrictEqual(options.newInstances[0].native.aps, [{ host: '192.0.2.10' }, { host: '127.0.0.1' }]);
            assert.strictEqual(options.newInstances[0].comment.add.length, 2);
        });
    });

    it('does not report a web server without /sysinfo', async function () {
        this.timeout(5000);
        if (!(await portUsable(80))) {
            return this.skip();
        }
        const server = await serveHttp(80, url => (url === '/' ? [200, '<html></html>'] : null));
        const options = freshOptions();

        try {
            const { found } = await detect(options);

            assert.strictEqual(found, false);
            assert.strictEqual(options.newInstances.length, 0);
        } finally {
            await close(server);
        }
    });
});
