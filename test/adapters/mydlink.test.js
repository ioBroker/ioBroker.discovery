'use strict';

/**
 * Tests for the mydlink detection module. The TXT records are the ones of real devices
 * (DSP-W215 and DCH-S150 on _dhnap._tcp, DSP-W115 on _dcp._tcp), only shortened.
 */

const assert = require('node:assert');
const path = require('node:path');

const tools = require(path.join('..', '..', 'build', 'lib', 'tools.js'));
const mydlink = require(path.join('..', '..', 'build', 'lib', 'adapters', 'mydlink.js'));

function freshOptions(existingInstances = []) {
    return {
        newInstances: [],
        existingInstances,
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

/** TXT data as the mdns method delivers it: one buffer of length-prefixed strings */
function txtBuffer(entries) {
    return Buffer.concat(entries.map(entry => Buffer.concat([Buffer.from([entry.length]), Buffer.from(entry)])));
}

/** A device as the mdns method builds it */
function mdnsDevice(name, ptr, txt) {
    return {
        _addr: '192.168.1.50',
        _name: name,
        _mdns: {
            PTR: { name, data: ptr },
            TXT: { name: ptr, data: txtBuffer(txt) },
        },
    };
}

const W215 = mdnsDevice('_dhnap._tcp.local', 'D-Link HNAP Service._dhnap._tcp.local', [
    'mac=80:26:89:F0:53:E8',
    'model_number=DSP-W215',
    'hardware_ver=B2',
    'mydlink=true',
]);

const W115 = mdnsDevice('_dcp._tcp.local', 'DSP-W115-6C09._dcp._tcp.local', [
    'mac=180F76CC6C09',
    'model=DSP-W115',
    'hw_ver=A1',
    'version=2.0',
]);

function detect(device, options, ip = '192.168.1.50') {
    return new Promise(resolve => {
        mydlink.detect(ip, device, options, (err, found, addr) => resolve({ err, found, addr }));
    });
}

/** A device as the mdns method really builds it: the TXT record is an additional record and missing */
function withoutTxt(device) {
    return { ...device, _mdns: { PTR: device._mdns.PTR } };
}

/** Answers of /HNAP1/ for the tests, by IP */
const hnapAnswers = {};
const originalHttpGet = tools.httpGet;

describe('mydlink detection', () => {
    before(() => {
        tools.httpGet = async link => {
            const answer = hnapAnswers[new URL(link).hostname];
            if (answer instanceof Error) {
                throw answer;
            }
            return answer ?? null;
        };
    });
    after(() => {
        tools.httpGet = originalHttpGet;
    });

    it('proposes an instance without devices for an HNAP device with mydlink=true', async () => {
        const options = freshOptions();
        const { found } = await detect(W215, options);

        assert.strictEqual(found, true);
        assert.strictEqual(options.newInstances.length, 1);
        assert.strictEqual(options.newInstances[0].common.name, 'mydlink');
        assert.deepStrictEqual(options.newInstances[0].native, {});
        assert.deepStrictEqual(options.newInstances[0].comment.add, ['DSP-W215 (192.168.1.50)']);
    });

    it('detects websocket devices on _dcp._tcp', async () => {
        const options = freshOptions();
        const { found } = await detect(W115, options);

        assert.strictEqual(found, true);
        assert.deepStrictEqual(options.newInstances[0].comment.add, ['DSP-W115 (192.168.1.50)']);
    });

    it('ignores an HNAP device without mydlink=true', async () => {
        const options = freshOptions();
        const device = mdnsDevice('_dhnap._tcp.local', 'D-Link HNAP Service._dhnap._tcp.local', [
            'model_number=DIR-842',
        ]);
        const { found } = await detect(device, options);

        assert.strictEqual(found, false);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('proposes nothing if an instance exists, the adapter offers new devices itself', async () => {
        const options = freshOptions([
            { _id: 'system.adapter.mydlink.0', common: { name: 'mydlink' }, native: { devices: [] } },
        ]);
        const { found } = await detect(W115, options);

        assert.strictEqual(found, true);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('reads the model from /HNAP1/ if the TXT record is missing', async () => {
        hnapAnswers['192.168.1.51'] = '<DeviceSettings><ModelName>DSP-W215</ModelName></DeviceSettings>';
        const options = freshOptions();
        const { found } = await detect(withoutTxt(W215), options, '192.168.1.51');

        assert.strictEqual(found, true);
        assert.deepStrictEqual(options.newInstances[0].comment.add, ['192.168.1.51']);
    });

    it('ignores a D-Link router on _dhnap._tcp without TXT record', async () => {
        hnapAnswers['192.168.1.52'] = '<DeviceSettings><ModelName>DIR-842</ModelName></DeviceSettings>';
        const options = freshOptions();
        const { found } = await detect(withoutTxt(W215), options, '192.168.1.52');

        assert.strictEqual(found, false);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('takes an HNAP device that does not answer /HNAP1/ without login, like the DCH-S150', async () => {
        hnapAnswers['192.168.1.53'] = new Error('500');
        const options = freshOptions();
        const { found } = await detect(withoutTxt(W215), options, '192.168.1.53');

        assert.strictEqual(found, true);
    });

    it('detects websocket devices without TXT record by the service alone', async () => {
        const options = freshOptions();
        const { found } = await detect(withoutTxt(W115), options);

        assert.strictEqual(found, true);
        assert.deepStrictEqual(options.newInstances[0].comment.add, ['192.168.1.50']);
    });
});
