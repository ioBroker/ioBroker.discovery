'use strict';

/**
 * Tests for rpi2: a `once` module that reads the board model from the device tree of the host.
 */

const assert = require('node:assert');
const path = require('node:path');

const rpi2 = require(path.join('..', '..', 'build', 'lib', 'adapters', 'rpi2.js'));

/** A stand-in for node:fs: the content of the model file, or null if it does not exist */
const fakeFs = content => ({
    readFileSync: () => {
        if (content === null) {
            throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
        }
        return content;
    },
});

describe('rpi2 board detection', () => {
    it('runs once against the host, not against a device', () => {
        assert.deepStrictEqual(rpi2.type, ['once']);
    });

    it('recognises the Raspberry Pi models, as their device tree names them', () => {
        // /proc/device-tree/model of real boards, with the NUL byte the kernel ends it with
        assert.strictEqual(
            rpi2.raspberryModel('/x', fakeFs('Raspberry Pi 4 Model B Rev 1.2\0')),
            'Raspberry Pi 4 Model B Rev 1.2',
        );
        assert.strictEqual(
            rpi2.raspberryModel('/x', fakeFs('Raspberry Pi 5 Model B Rev 1.0\0')),
            'Raspberry Pi 5 Model B Rev 1.0',
        );
        assert.strictEqual(rpi2.raspberryModel('/x', fakeFs('Raspberry Pi 500 Rev 1.0\0')), 'Raspberry Pi 500 Rev 1.0');
        assert.strictEqual(
            rpi2.raspberryModel('/x', fakeFs('Raspberry Pi Compute Module 4 Rev 1.0\0')),
            'Raspberry Pi Compute Module 4 Rev 1.0',
        );
    });

    it('does not take other ARM boards for a Raspberry Pi', () => {
        assert.strictEqual(rpi2.raspberryModel('/x', fakeFs('Xunlong Orange Pi 5\0')), null);
        assert.strictEqual(rpi2.raspberryModel('/x', fakeFs('Banana Pi BPI-M5\0')), null);
        assert.strictEqual(rpi2.raspberryModel('/x', fakeFs('Hardkernel ODROID-C4\0')), null);
    });

    it('copes with a host without device tree', () => {
        assert.strictEqual(rpi2.raspberryModel('/x', fakeFs(null)), null);
    });
});

describe('rpi2 proposal', () => {
    function freshOptions(existingInstances = []) {
        return {
            newInstances: [],
            existingInstances,
            enums: null,
            language: 'en',
            log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
        };
    }

    it('proposes one instance with the model as name', () => {
        const options = freshOptions();
        assert.strictEqual(rpi2.propose('Raspberry Pi 4 Model B Rev 1.2', options), true);
        assert.strictEqual(options.newInstances.length, 1);
        const [proposal] = options.newInstances;
        assert.strictEqual(proposal._id, 'system.adapter.rpi2.0');
        assert.strictEqual(proposal.common.name, 'rpi2');
        assert.deepStrictEqual(proposal.native, {});
        assert.deepStrictEqual(proposal.comment, { add: ['Raspberry Pi 4 Model B Rev 1.2'] });
    });

    it('proposes nothing if this host already has an instance', () => {
        const options = freshOptions([{ _id: 'system.adapter.rpi2.0', common: { name: 'rpi2' }, native: {} }]);
        assert.strictEqual(rpi2.propose('Raspberry Pi 4 Model B Rev 1.2', options), false);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('calls back exactly once, also on a host that is not a Raspberry Pi', async () => {
        const options = freshOptions();
        let calls = 0;
        const result = await new Promise(resolve => {
            rpi2.detect('0.0.0.0', { _addr: '0.0.0.0' }, options, (err, found) => {
                calls++;
                resolve({ err, found });
            });
        });
        assert.strictEqual(result.err, null);
        assert.strictEqual(calls, 1);
        // detect() reads the real model file of the machine the test runs on
        assert.strictEqual(result.found, rpi2.raspberryModel() !== null);
    });
});
