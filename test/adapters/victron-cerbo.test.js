'use strict';

/**
 * Tests for the victron-cerbo detection module: the address of the GX device belongs in
 * `native.mqttHost`, the key the adapter has had since 0.0.1 - the module used `host`, so it never
 * recognised a configured instance and proposed one the adapter could not read.
 *
 * The name lookup and the port probe are replaced, so that the test runs without the network.
 */

const assert = require('node:assert');
const dns = require('node:dns');
const path = require('node:path');

const build = (...parts) => path.join(__dirname, '..', '..', 'build', 'lib', ...parts);
const tools = require(build('tools.js'));
const victronCerbo = require(build('adapters', 'victron-cerbo.js'));

const GX_ADDRESS = '192.168.1.123';

function freshOptions(existingInstances = []) {
    return {
        newInstances: [],
        existingInstances,
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

function detect(options) {
    return new Promise(resolve => {
        victronCerbo.detect('0.0.0.0', { _addr: '0.0.0.0', _type: 'once' }, options, (err, found) =>
            resolve({ err, found }),
        );
    });
}

describe('victron-cerbo detection', () => {
    const originalLookup = dns.lookup;
    const originalTestPort = tools.testPort;

    beforeEach(() => {
        // only venus.local resolves, as on a GX device with its default name
        dns.lookup = (hostname, _options, callback) =>
            setImmediate(() =>
                hostname === 'venus.local' ? callback(null, GX_ADDRESS, 4) : callback(new Error('ENOTFOUND')),
            );
        tools.testPort = (ip, port, _timeout, callback) =>
            setImmediate(() => callback(null, ip === GX_ADDRESS && port === 1883));
    });

    afterEach(() => {
        dns.lookup = originalLookup;
        tools.testPort = originalTestPort;
    });

    it('proposes the GX device with its address in mqttHost', async () => {
        const options = freshOptions();
        const { found } = await detect(options);
        assert.strictEqual(found, true);
        assert.strictEqual(options.newInstances.length, 1);
        assert.deepStrictEqual(options.newInstances[0].native, { mqttHost: GX_ADDRESS });
        assert.deepStrictEqual(options.newInstances[0].comment.add, [`Victron Cerbo GX (venus.local / ${GX_ADDRESS})`]);
    });

    it('proposes nothing when an instance has the device in mqttHost', async () => {
        const options = freshOptions([
            {
                _id: 'system.adapter.victron-cerbo.0',
                common: { name: 'victron-cerbo' },
                native: { mqttHost: GX_ADDRESS, mqttPort: 1883 },
            },
        ]);
        const { found } = await detect(options);
        assert.strictEqual(found, false);
        assert.deepStrictEqual(options.newInstances, []);
    });

    it('proposes nothing when no GX device answers', async () => {
        tools.testPort = (_ip, _port, _timeout, callback) => setImmediate(() => callback(null, false));
        const options = freshOptions();
        const { found } = await detect(options);
        assert.strictEqual(found, false);
        assert.deepStrictEqual(options.newInstances, []);
    });
});
