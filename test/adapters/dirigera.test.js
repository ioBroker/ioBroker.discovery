'use strict';

/**
 * Tests for the IKEA DIRIGERA detection module. Not a capture from a real hub: the service type
 * `_ihsp._tcp` is the one ioBroker.dirigera and lpgera/dirigera browse for, the record layout is what
 * the mdns method delivers for an announced service. The instance and host names are made up.
 */

const assert = require('node:assert');
const path = require('node:path');

const dirigera = require(path.join('..', '..', 'build', 'lib', 'adapters', 'dirigera.js'));

function freshOptions(existingInstances = []) {
    return {
        newInstances: [],
        existingInstances,
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

function hubDevice() {
    return {
        _addr: '192.168.1.40',
        _type: 'mdns',
        _source: 'mdns',
        _mdns: {
            PTR: { name: '_ihsp._tcp.local', data: 'gw2-0123456789ab._ihsp._tcp.local' },
            SRV: { name: 'gw2-0123456789ab._ihsp._tcp.local', data: 'gw2-0123456789ab.local' },
        },
    };
}

function detect(device, options, ip = '192.168.1.40') {
    return new Promise(resolve => dirigera.detect(ip, device, options, (err, found) => resolve({ err, found })));
}

describe('dirigera detection', () => {
    it('proposes one instance per hub, addressed by host', async () => {
        const options = freshOptions();
        const { err, found } = await detect(hubDevice(), options);

        assert.strictEqual(err, null);
        assert.strictEqual(found, true);
        assert.strictEqual(options.newInstances.length, 1);
        const instance = options.newInstances[0];
        assert.strictEqual(instance._id, 'system.adapter.dirigera.0');
        assert.deepStrictEqual(instance.native, { host: '192.168.1.40' });
        assert.deepStrictEqual(instance.comment.add, ['IKEA DIRIGERA', '192.168.1.40']);
    });

    it('skips a hub that already has an instance', async () => {
        const existing = {
            _id: 'system.adapter.dirigera.0',
            common: { name: 'dirigera' },
            native: { host: '192.168.1.40', token: 'secret' },
        };
        const options = freshOptions([existing]);
        const { found } = await detect(hubDevice(), options);

        assert.strictEqual(found, false);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('proposes a second hub next to an instance for another hub', async () => {
        const existing = {
            _id: 'system.adapter.dirigera.0',
            common: { name: 'dirigera' },
            native: { host: '192.168.1.41' },
        };
        const options = freshOptions([existing]);
        const { found } = await detect(hubDevice(), options);

        assert.strictEqual(found, true);
        assert.strictEqual(options.newInstances[0]._id, 'system.adapter.dirigera.1');
    });

    it('ignores a TRÅDFRI gateway, which announces _coap._udp', async () => {
        const options = freshOptions();
        const tradfri = {
            _addr: '192.168.1.42',
            _mdns: {
                PTR: { name: '_coap._udp.local', data: 'gw-0123456789ab._coap._udp.local' },
                SRV: {
                    name: 'gw-0123456789ab._coap._udp.local',
                    data: { port: 5684, target: 'TRADFRI-Gateway.local' },
                },
            },
        };
        const { found } = await detect(tradfri, options, '192.168.1.42');

        assert.strictEqual(found, false);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('ignores an mDNS device without records', async () => {
        const options = freshOptions();
        const { found } = await detect({ _addr: '192.168.1.43', _mdns: {} }, options, '192.168.1.43');

        assert.strictEqual(found, false);
    });
});
