'use strict';

/**
 * Tests for the KNX gateway detection (#504).
 *
 * Where the probe comes from: KNXUltimate, the KNXnet/IP library of openknx - KNXClient.sendSearchRequestMessage()
 * sends a SEARCH_REQUEST (0x0201) with the HPAI of its own endpoint to 224.0.23.12:3671, KNXSearchResponse and
 * DeviceInfo.createFromBuffer() read the answer: header, HPAI of the control endpoint, DIB device info (54 bytes,
 * friendly name at offset 24), DIB supported service families. openknx.ts of this adapter reads the same layout.
 * The answers below are built after that layout; they are not captures from a real gateway.
 */

const assert = require('node:assert');
const dgram = require('node:dgram');
const path = require('node:path');

const knx = require(path.join('..', '..', 'build', 'lib', 'adapters', 'knx.js'));

function freshOptions(existingInstances = []) {
    return {
        newInstances: [],
        existingInstances,
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

/** A SEARCH_RESPONSE; `families: null` leaves the service family DIB out */
function searchResponse({
    ip = [192, 168, 1, 20],
    port = 3671,
    individual = 0x1100,
    name = 'KNX IP Interface',
    families = [
        [0x02, 1], // core
        [0x03, 1], // device management
        [0x04, 1], // tunnelling
        [0x05, 1], // routing
    ],
} = {}) {
    const header = Buffer.from([0x06, 0x10, 0x02, 0x02, 0, 0]);
    const hpai = Buffer.from([0x08, 0x01, ...ip, port >> 8, port & 0xff]);
    const dib = Buffer.alloc(0x36);
    dib[0] = 0x36;
    dib[1] = 0x01; // device info
    dib[2] = 0x02; // TP1
    dib.writeUInt16BE(individual, 4);
    Buffer.from([224, 0, 23, 12]).copy(dib, 14);
    dib.write(name, 24, 'latin1');
    const familyDib = families ? Buffer.from([2 + families.length * 2, 0x02, ...families.flat()]) : Buffer.alloc(0);
    const message = Buffer.concat([header, hpai, dib, familyDib]);
    message.writeUInt16BE(message.length, 4);
    return message;
}

describe('knx search request and response', () => {
    it('builds the SEARCH_REQUEST with the endpoint the answers go to', () => {
        assert.deepStrictEqual(
            [...knx.searchRequest('192.168.1.5', 50000)],
            [0x06, 0x10, 0x02, 0x01, 0x00, 0x0e, 0x08, 0x01, 192, 168, 1, 5, 0xc3, 0x50],
        );
    });

    it('reads address, port, name and individual address of a gateway', () => {
        assert.deepStrictEqual(knx.parseSearchResponse(searchResponse(), '192.168.1.20'), {
            ip: '192.168.1.20',
            port: 3671,
            name: 'KNX IP Interface',
            address: '1.1.0',
            tunnelling: true,
        });
    });

    it('takes the sender when the gateway names no address of its own', () => {
        const gateway = knx.parseSearchResponse(searchResponse({ ip: [0, 0, 0, 0] }), '10.0.0.7');
        assert.strictEqual(gateway.ip, '10.0.0.7');
    });

    it('sees whether tunnelling is offered', () => {
        const routerOnly = searchResponse({
            families: [
                [0x02, 1],
                [0x05, 1],
            ],
        });
        assert.strictEqual(knx.parseSearchResponse(routerOnly, '192.168.1.20').tunnelling, false);
        // without the service family DIB nothing speaks against it
        assert.strictEqual(
            knx.parseSearchResponse(searchResponse({ families: null }), '192.168.1.20').tunnelling,
            true,
        );
    });

    it('ignores everything that is not a SEARCH_RESPONSE', () => {
        const connectResponse = searchResponse();
        connectResponse.writeUInt16BE(0x0206, 2);
        assert.strictEqual(knx.parseSearchResponse(connectResponse, '192.168.1.20'), null);
        assert.strictEqual(knx.parseSearchResponse(searchResponse().subarray(0, 40), '192.168.1.20'), null);
        assert.strictEqual(knx.parseSearchResponse(Buffer.from('hello'), '192.168.1.20'), null);
    });
});

describe('knx proposal', () => {
    const gateway = {
        ip: '192.168.1.20',
        port: 3671,
        name: 'KNX IP Interface',
        address: '1.1.0',
        tunnelling: true,
    };

    it('proposes an instance with the gateway filled in', () => {
        const options = freshOptions();

        assert.strictEqual(knx.proposeGateway(gateway, options), true);
        assert.strictEqual(options.newInstances.length, 1);
        const instance = options.newInstances[0];
        assert.strictEqual(instance._id, 'system.adapter.knx.0');
        assert.deepStrictEqual(instance.native, { gwip: '192.168.1.20', gwipport: 3671, eibadr: '1.1.1' });
        assert.deepStrictEqual(instance.comment.add, ['KNX-LAN GW (192.168.1.20:3671) - KNX IP Interface']);
        assert.strictEqual(instance.comment.license, 'CC-BY-NC-4.0');
    });

    it('leaves a gateway alone that already has an instance', () => {
        const options = freshOptions([
            { _id: 'system.adapter.knx.0', common: { name: 'knx' }, native: { gwip: '192.168.1.20', gwipport: 3671 } },
        ]);

        assert.strictEqual(knx.proposeGateway(gateway, options), false);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('proposes a gateway that answers on two interfaces once', () => {
        const options = freshOptions();

        knx.proposeGateway(gateway, options);
        assert.strictEqual(knx.proposeGateway(gateway, options), false);
        assert.strictEqual(options.newInstances.length, 1);
    });

    it('does not propose a server without tunnelling', () => {
        const options = freshOptions();

        assert.strictEqual(knx.proposeGateway({ ...gateway, tunnelling: false }, options), false);
        assert.strictEqual(options.newInstances.length, 0);
    });
});

describe('knx search', () => {
    it('gives the watchdog more room than the search needs', () => {
        assert.ok(knx.timeout > 1000, `timeout ${knx.timeout}`);
        assert.deepStrictEqual(knx.type, ['udp']);
    });

    it('collects the answer of a gateway at the endpoint named in the request', async function () {
        this.timeout(5000);
        const gateway = dgram.createSocket('udp4');
        const requests = [];
        gateway.on('message', message => {
            requests.push(message);
            // answer where the HPAI of the request says
            const ip = `${message[8]}.${message[9]}.${message[10]}.${message[11]}`;
            gateway.send(searchResponse({ ip: [0, 0, 0, 0] }), message.readUInt16BE(12), ip);
        });
        await new Promise(resolve => gateway.bind(0, '127.0.0.1', resolve));
        const warnings = [];
        const log = { ...freshOptions().log, warn: text => warnings.push(text) };

        try {
            const gateways = await new Promise(resolve =>
                knx.searchGateways(
                    ['127.0.0.1'],
                    { address: '127.0.0.1', port: gateway.address().port },
                    300,
                    log,
                    resolve,
                ),
            );

            assert.strictEqual(requests.length, 1);
            assert.strictEqual(requests[0].readUInt16BE(2), 0x0201);
            assert.deepStrictEqual(gateways, [
                { ip: '127.0.0.1', port: 3671, name: 'KNX IP Interface', address: '1.1.0', tunnelling: true },
            ]);
            assert.deepStrictEqual(warnings, []);
        } finally {
            gateway.close();
        }
    });

    it('finds nothing, without a warning and with one callback, where it may not send', async function () {
        this.timeout(5000);
        const debug = [];
        const warnings = [];
        const log = { ...freshOptions().log, debug: text => debug.push(text), warn: text => warnings.push(text) };
        let calls = 0;

        // TEST-NET-1 is no address of this host: the bind fails
        const gateways = await new Promise(resolve =>
            knx.searchGateways(['192.0.2.1'], { address: '127.0.0.1', port: 3671 }, 200, log, found => {
                calls++;
                setTimeout(() => resolve(found), 50);
            }),
        );

        assert.deepStrictEqual(gateways, []);
        assert.strictEqual(calls, 1);
        assert.deepStrictEqual(warnings, []);
        assert.ok(
            debug.some(text => text.includes('192.0.2.1')),
            JSON.stringify(debug),
        );
    });
});
