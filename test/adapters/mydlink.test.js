'use strict';

/**
 * Tests for the mydlink detection module: how the PIN of a device is announced to the adapter.
 *
 * Up to version 1 of its configuration mydlink converts the rows itself and takes a PIN with
 * `pinNotEncrypted` as plain text (migrateLegacyDevices() in src/lib/Config.ts of the adapter).
 * With `configVersion: 2` js-controller decrypts `devices.pin`.
 */

const assert = require('node:assert');
const path = require('node:path');

const mydlink = require(path.join('..', '..', 'build', 'lib', 'adapters', 'mydlink.js'));

const IP = '192.0.2.20';

/** The TXT record as main.ts hands it over: an object with numeric keys, each text behind its length */
function txt(...texts) {
    const bytes = Buffer.concat(texts.map(text => Buffer.concat([Buffer.from([text.length]), Buffer.from(text)])));
    return Object.fromEntries([...bytes].map((byte, index) => [String(index), byte]));
}

function detect(existingInstances = []) {
    const options = {
        newInstances: [],
        existingInstances,
        enums: null,
        language: 'de',
        log: { debug() {}, info() {}, warn() {}, error() {} },
    };
    const device = {
        _addr: IP,
        _name: '_dhnap._tcp.local',
        _mdns: { TXT: { data: txt('mac=aa:bb:cc:dd:ee:ff', 'model_number=DSP-W215', 'mydlink=true') } },
    };
    return new Promise(resolve => mydlink.detect(IP, device, options, () => resolve(options.newInstances)));
}

function configured(native) {
    return [{ _id: 'system.adapter.mydlink.0', common: { name: 'mydlink' }, native }];
}

describe('mydlink', () => {
    it('proposes a new instance and asks for the PIN as plain text', async () => {
        const [instance] = await detect();
        assert.strictEqual(instance.native.devices[0].mac, 'AA:BB:CC:DD:EE:FF');
        assert.strictEqual(instance.native.devices[0].pinNotEncrypted, true);
        assert.strictEqual(instance.comment.inputs[0].name, 'native.devices.0.pin');
        assert.strictEqual(instance.comment.inputs[0].title, `PIN für ${IP}`);
    });

    it('adds a row to an old configuration in the same way', async () => {
        const [instance] = await detect(configured({ devices: [{ mac: '11:11:11:11:11:11' }] }));
        assert.strictEqual(instance.native.devices[1].pinNotEncrypted, true);
        assert.strictEqual(instance.comment.inputs[0].name, 'native.devices.1.pin');
    });

    it('does not announce plain text to a configuration whose PINs js-controller decrypts', async () => {
        const [instance] = await detect(configured({ configVersion: 2, devices: [{ mac: '11:11:11:11:11:11' }] }));
        assert.strictEqual('pinNotEncrypted' in instance.native.devices[1], false);
        assert.strictEqual(instance.comment.inputs[0].name, 'native.devices.1.pin');
    });
});
