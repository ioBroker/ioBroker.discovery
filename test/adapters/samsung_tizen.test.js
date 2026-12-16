'use strict';

/**
 * Tests for samsung_tizen.
 *
 * Where the probe comes from:
 *   ioBroker.samsung_tizen  src/lib/discover.ts - SSDP search for urn:samsung.com:device:RemoteControlReceiver:1,
 *                           confirmed with GET http://<ip>:8001/api/v2/ (answered without a token, also in standby)
 *   the answers below       not captured from a real TV: built from the fields the adapter reads in
 *                           readDeviceInfo() and the header shapes Samsung TVs are known to send.
 *                           A capture of a real TV (SSDP headers, `curl http://<tv>:8001/api/v2/`) should replace them.
 */

const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');

const samsungTizen = require(path.join('..', '..', 'build', 'lib', 'adapters', 'samsung_tizen.js'));

function freshOptions(existing = []) {
    return {
        newInstances: [],
        existingInstances: existing,
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

function detect(device, options, ip = '127.0.0.1') {
    return new Promise(resolve => {
        samsungTizen.detect(ip, device, options, (err, found, addr) => resolve({ err, found, addr }));
    });
}

const SSDP_TV = {
    'CACHE-CONTROL': 'max-age=1800',
    LOCATION: 'http://127.0.0.1:7678/nservice/',
    SERVER: 'SHP, UPnP/1.0, Samsung UPnP SDK/1.0',
    ST: 'urn:samsung.com:device:RemoteControlReceiver:1',
    USN: 'uuid:2c4f3a0e-1d3b-4f6a-9a41-5b0d6e7f8a9b::urn:samsung.com:device:RemoteControlReceiver:1',
};

// the same TV, heard as NOTIFY (advertise-alive) of its media renderer
const SSDP_TV_NOTIFY = {
    LOCATION: 'http://127.0.0.1:9197/dmr',
    NT: 'urn:schemas-upnp-org:device:MediaRenderer:1',
    NTS: 'ssdp:alive',
    SERVER: 'Samsung-Linux/4.1, UPnP/1.0, Samsung_UPnP_SDK/1.0',
    USN: 'uuid:0ee4b6f8-7c2a-4f0e-8b21-3c9d4e5f6a7b::urn:schemas-upnp-org:device:MediaRenderer:1',
};

const SSDP_SONOS = {
    LOCATION: 'http://127.0.0.1:1400/xml/device_description.xml',
    SERVER: 'Linux UPnP/1.0 Sonos/79.1-52010 (ZPS27)',
    ST: 'urn:schemas-upnp-org:device:ZonePlayer:1',
    USN: 'uuid:RINCON_000E58A1B2C301400::urn:schemas-upnp-org:device:ZonePlayer:1',
};

const TIZEN_INFO = {
    device: {
        FrameTVSupport: 'true',
        OS: 'Tizen',
        PowerState: 'standby',
        TokenAuthSupport: 'true',
        modelName: 'QE55LS03BAUXZG',
        name: 'Samsung The Frame 55',
        networkType: 'wired',
        type: 'Samsung SmartTV',
        wifiMac: '8C:EA:48:12:34:56',
    },
    isSupport: '{"DMP_DRM_PLAYREADY":"false","remote_available":"true"}',
    name: 'Samsung The Frame 55',
    type: 'Samsung SmartTV',
    version: '2.0.25',
};

/**
 * A fake TV REST API on 127.0.0.1:8001.
 *
 * @param answer the JSON for GET /api/v2/, a string to send as is, or a status code
 */
function serveTv(answer) {
    return new Promise(resolve => {
        const requests = [];
        const server = http.createServer((req, res) => {
            requests.push(req.url);
            if (typeof answer === 'number') {
                res.writeHead(answer);
                return res.end();
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(typeof answer === 'string' ? answer : JSON.stringify(answer));
        });
        server.once('error', () => resolve(null));
        server.listen(8001, '127.0.0.1', () => resolve({ server, requests }));
    });
}

const close = server => new Promise(resolve => server.close(resolve));

describe('samsung_tizen', function () {
    this.timeout(5000);

    it('reads UPnP answers and leaves the watchdog room for the probe', () => {
        assert.deepStrictEqual(samsungTizen.type, ['upnp']);
        assert.ok(samsungTizen.timeout >= 1500 + 500, `timeout ${samsungTizen.timeout}`);
    });

    it('proposes one instance with address, protocol, port and MAC of a TV with token auth', async function () {
        const fake = await serveTv(TIZEN_INFO);
        if (!fake) {
            this.skip(); // port 8001 in use on this host
        }
        try {
            const options = freshOptions();
            const result = await detect({ _addr: '127.0.0.1', _upnp: [SSDP_TV] }, options);
            assert.strictEqual(result.err, null);
            assert.strictEqual(result.found, true);
            assert.strictEqual(result.addr, '127.0.0.1');
            assert.deepStrictEqual(fake.requests, ['/api/v2/']);
            assert.strictEqual(options.newInstances.length, 1);
            const instance = options.newInstances[0];
            assert.strictEqual(instance._id, 'system.adapter.samsung_tizen.0');
            assert.strictEqual(instance.common.name, 'samsung_tizen');
            assert.deepStrictEqual(instance.native, {
                ipAddress: '127.0.0.1',
                protocol: 'wss',
                port: '8002',
                macAddress: '8c:ea:48:12:34:56',
            });
            assert.deepStrictEqual(instance.comment.add, ['Samsung The Frame 55 (QE55LS03BAUXZG)', '127.0.0.1']);
        } finally {
            await close(fake.server);
        }
    });

    it('takes a NOTIFY of the media renderer as well and uses http on 8001 without token auth', async function () {
        const info = {
            device: { ...TIZEN_INFO.device, TokenAuthSupport: 'false', wifiMac: 'not a mac', modelName: undefined },
        };
        const fake = await serveTv(info);
        if (!fake) {
            this.skip();
        }
        try {
            const options = freshOptions();
            const result = await detect({ _addr: '127.0.0.1', _upnp: [SSDP_SONOS, SSDP_TV_NOTIFY] }, options);
            assert.strictEqual(result.found, true);
            const instance = options.newInstances[0];
            assert.deepStrictEqual(instance.native, {
                ipAddress: '127.0.0.1',
                protocol: 'http',
                port: '8001',
                macAddress: '0',
            });
            assert.deepStrictEqual(instance.comment.add, ['Samsung The Frame 55', '127.0.0.1']);
        } finally {
            await close(fake.server);
        }
    });

    it('does not ask a device that is not from Samsung', async function () {
        const fake = await serveTv(TIZEN_INFO);
        if (!fake) {
            this.skip();
        }
        try {
            const options = freshOptions();
            const result = await detect({ _addr: '127.0.0.1', _upnp: [SSDP_SONOS] }, options);
            assert.strictEqual(result.found, false);
            assert.deepStrictEqual(fake.requests, []);
            assert.strictEqual(options.newInstances.length, 0);
        } finally {
            await close(fake.server);
        }
    });

    it('does not ask a TV that already has an instance', async function () {
        const fake = await serveTv(TIZEN_INFO);
        if (!fake) {
            this.skip();
        }
        try {
            const options = freshOptions([
                {
                    _id: 'system.adapter.samsung_tizen.0',
                    common: { name: 'samsung_tizen' },
                    native: { ipAddress: '127.0.0.1' },
                },
            ]);
            const result = await detect({ _addr: '127.0.0.1', _upnp: [SSDP_TV] }, options);
            assert.strictEqual(result.found, false);
            assert.deepStrictEqual(fake.requests, []);
            assert.strictEqual(options.newInstances.length, 0);
        } finally {
            await close(fake.server);
        }
    });

    it('proposes nothing for a Samsung device that is no Tizen TV', async function () {
        // e.g. an older Orsay TV or a soundbar: it may answer on 8001, but not with this JSON
        for (const answer of [{ device: { OS: 'Orsay', type: 'Soundbar' } }, '<html>no</html>', 404]) {
            const fake = await serveTv(answer);
            if (!fake) {
                this.skip();
            }
            try {
                const options = freshOptions();
                const result = await detect({ _addr: '127.0.0.1', _upnp: [SSDP_TV] }, options);
                assert.strictEqual(result.found, false, JSON.stringify(answer));
                assert.strictEqual(options.newInstances.length, 0);
            } finally {
                await close(fake.server);
            }
        }
    });

    it('calls back once and before the watchdog when the answer never ends or is cut off', async function () {
        for (const mode of ['hang', 'cut']) {
            const server = http.createServer((req, res) => {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.write('{"device":{"OS":"Ti');
                if (mode === 'cut') {
                    res.destroy();
                }
            });
            const listening = await new Promise(resolve => {
                server.once('error', () => resolve(false));
                server.listen(8001, '127.0.0.1', () => resolve(true));
            });
            if (!listening) {
                this.skip();
            }
            try {
                const options = freshOptions();
                let calls = 0;
                const started = Date.now();
                const result = await new Promise(resolve => {
                    samsungTizen.detect(
                        '127.0.0.1',
                        { _addr: '127.0.0.1', _upnp: [SSDP_TV] },
                        options,
                        (err, found) => {
                            calls++;
                            resolve({ err, found });
                        },
                    );
                });
                await new Promise(resolve => setTimeout(resolve, 100)); // a second call would come now
                assert.strictEqual(result.found, false, mode);
                assert.strictEqual(calls, 1, mode);
                assert.ok(
                    Date.now() - started < samsungTizen.timeout,
                    `${mode}: the probe must end before the watchdog`,
                );
            } finally {
                server.closeAllConnections();
                await close(server);
            }
        }
    });

    it('answers "not found" when nothing listens on 8001', async () => {
        const options = freshOptions();
        // TEST-NET-1 (RFC 5737) is never routed: the probe runs into its own timeout
        const started = Date.now();
        const result = await detect({ _addr: '192.0.2.1', _upnp: [SSDP_TV] }, options, '192.0.2.1');
        assert.strictEqual(result.found, false);
        assert.ok(Date.now() - started < samsungTizen.timeout, 'the probe must end before the watchdog');
        assert.strictEqual(options.newInstances.length, 0);
    });
});
