'use strict';

/**
 * Tests for the mihome-vacuum detection module. Not a capture from a real robot: the instance name format
 * `<model with dashes>_miio<device id>._miio._udp.local` is the one python-miio reads (miio/discovery.py),
 * the record layout is what the mdns method delivers for an announced service. Device ids and addresses are
 * made up.
 */

const assert = require('node:assert');
const path = require('node:path');

const mihomeVacuum = require(path.join('..', '..', 'build', 'lib', 'adapters', 'mihome-vacuum.js'));

function freshOptions(existingInstances = []) {
    return {
        newInstances: [],
        existingInstances,
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

function miioDevice(instanceName, ip = '192.168.1.60') {
    return {
        _addr: ip,
        _type: 'mdns',
        _source: 'mdns',
        _mdns: {
            PTR: { name: '_miio._udp.local', data: `${instanceName}._miio._udp.local` },
            SRV: { name: `${instanceName}._miio._udp.local`, data: `${instanceName}.local` },
        },
    };
}

function detect(device, options, ip = '192.168.1.60') {
    return new Promise(resolve => mihomeVacuum.detect(ip, device, options, (err, found) => resolve({ err, found })));
}

describe('mihome-vacuum detection', () => {
    it('proposes one instance per robot with address and model', async () => {
        const options = freshOptions();
        const { err, found } = await detect(miioDevice('xiaomi-vacuum-c102gl_miio123456789'), options);

        assert.strictEqual(err, null);
        assert.strictEqual(found, true);
        assert.strictEqual(options.newInstances.length, 1);
        const instance = options.newInstances[0];
        assert.strictEqual(instance._id, 'system.adapter.mihome-vacuum.0');
        assert.deepStrictEqual(instance.native, { ip: '192.168.1.60', model: 'xiaomi.vacuum.c102gl' });
        assert.deepStrictEqual(instance.comment.add, ['xiaomi.vacuum.c102gl (192.168.1.60)']);
        assert.ok(instance.comment.text.includes('token'));
    });

    it('reads the model of every supported maker', () => {
        const models = [
            'rockrobo-vacuum-v1_miio1',
            'roborock-vacuum-s5_miio2',
            'viomi-vacuum-v8_miio3',
            'dreame-vacuum-p2008_miio4',
            'xiaomi-vacuum-b106eu_miio5',
        ].map(name => mihomeVacuum.vacuumModel(miioDevice(name)));

        assert.deepStrictEqual(models, [
            'rockrobo.vacuum.v1',
            'roborock.vacuum.s5',
            'viomi.vacuum.v8',
            'dreame.vacuum.p2008',
            'xiaomi.vacuum.b106eu',
        ]);
    });

    it('finds the model in the PTR record alone', () => {
        const device = {
            _addr: '192.168.1.60',
            _mdns: { PTR: { name: '_miio._udp.local', data: 'roborock-vacuum-a15_miio42._miio._udp.local' } },
        };

        assert.strictEqual(mihomeVacuum.vacuumModel(device), 'roborock.vacuum.a15');
    });

    it('ignores other miIO devices and robots of makers the adapter does not support', async () => {
        for (const name of ['yeelink-light-color1_miio7', 'chuangmi-plug-m1_miio8', 'xtl-vacuum-xm2216_miio9']) {
            const options = freshOptions();
            const { found } = await detect(miioDevice(name), options);

            assert.strictEqual(found, false, name);
            assert.strictEqual(options.newInstances.length, 0, name);
        }
    });

    it('ignores a vacuum name that is not announced as _miio._udp', async () => {
        const device = {
            _addr: '192.168.1.60',
            _mdns: { SRV: { name: 'roborock-vacuum-s5_miio2._http._tcp.local' } },
        };
        const options = freshOptions();
        const { found } = await detect(device, options);

        assert.strictEqual(found, false);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('skips a robot that already has an instance', async () => {
        const existing = {
            _id: 'system.adapter.mihome-vacuum.0',
            common: { name: 'mihome-vacuum' },
            native: { ip: '192.168.1.60', token: 'secret' },
        };
        const options = freshOptions([existing]);
        const { found } = await detect(miioDevice('roborock-vacuum-s5_miio2'), options);

        assert.strictEqual(found, false);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('proposes a second robot next to an instance for another robot', async () => {
        const existing = {
            _id: 'system.adapter.mihome-vacuum.0',
            common: { name: 'mihome-vacuum' },
            native: { ip: '192.168.1.61' },
        };
        const options = freshOptions([existing]);
        const { found } = await detect(miioDevice('dreame-vacuum-p2008_miio4'), options);

        assert.strictEqual(found, true);
        assert.strictEqual(options.newInstances[0]._id, 'system.adapter.mihome-vacuum.1');
    });
});
