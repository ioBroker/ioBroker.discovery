'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const detector = require('../../build/lib/adapters/mhi-wfrac');

function options(existingInstances = []) {
    return { existingInstances, newInstances: [], log: { debug() {} } };
}

// Based on avahi-browse -rt _beaver._tcp on 2026-12-13 (firmware unknown).
// MAC addresses replaced with synthetic, locally administered addresses:
// 02aabbccdd01.local = 192.168.1.41, 02aabbccdd02.local = 192.168.1.42,
// 02aabbccdd03.local = 192.168.1.43; all port 51443, TXT [].
function announcement(mac = '02aabbccdd01', port = 51443) {
    const name = `${mac}._beaver._tcp.local`;
    return {
        _mdns: {
            PTR: { name: '_beaver._tcp.local', data: name },
            SRV: { name, data: { port, target: `${mac}.local` } },
            TXT: { name, data: [] },
        },
    };
}

function detect(ip, device, config) {
    let calls = 0;
    let found;
    detector.detect(ip, device, config, (error, result, address) => {
        assert.equal(error, null);
        assert.equal(address, ip);
        calls++;
        found = result;
    });
    assert.equal(calls, 1, 'callback must be called exactly once');
    return found;
}

function existing(id, devices) {
    return {
        _id: `system.adapter.mhi-wfrac.${id}`,
        common: { name: 'mhi-wfrac', enabled: false },
        native: { interval: 37, customSetting: 'keep', devices },
    };
}

describe('MHI WF-RAC mDNS discovery', () => {
    it('proposes a configured instance from a matching PTR/SRV announcement', () => {
        const config = options();
        assert.equal(detect('192.168.1.41', announcement(), config), true);
        const instance = config.newInstances[0];
        assert.equal(instance._id, 'system.adapter.mhi-wfrac.0');
        assert.deepEqual(instance.native, {
            devices: [{ name: 'WF-RAC 02aabbccdd01', ip: '192.168.1.41', enabled: true }],
        });
        assert.ok(instance.comment.add[0].includes('192.168.1.41'));
    });

    it('accumulates multiple units in one proposal and ignores duplicate announcements', () => {
        const config = options();
        assert.equal(detect('192.168.1.41', announcement(), config), true);
        assert.equal(detect('192.168.1.42', announcement('02aabbccdd02'), config), true);
        assert.equal(detect('192.168.1.41', announcement(), config), false);
        assert.equal(config.newInstances.length, 1);
        assert.equal(config.newInstances[0].native.devices.length, 2);
    });

    it('extends one copy of an existing instance without changing settings or the original object', () => {
        const original = existing(2, [{ name: 'Bedroom', ip: '192.168.1.40', enabled: false }]);
        const before = JSON.stringify(original);
        const config = options([original]);
        assert.equal(detect('192.168.1.41', announcement(), config), true);
        assert.equal(detect('192.168.1.42', announcement('02aabbccdd02'), config), true);
        const proposal = config.newInstances[0];
        assert.equal(config.newInstances.length, 1);
        assert.equal(proposal._id, original._id);
        assert.equal(proposal.native.interval, 37);
        assert.equal(proposal.native.customSetting, 'keep');
        assert.equal(proposal.common.enabled, false);
        assert.deepEqual(proposal.native.devices[0], original.native.devices[0]);
        assert.equal(proposal.native.devices.length, 3);
        assert.equal(proposal.comment.extended.length, 2);
        assert.equal(JSON.stringify(original), before);
    });

    it('does not duplicate an address configured in another instance or enable a disabled unit', () => {
        const instances = [existing(0, []), existing(1, [{ name: 'Bedroom', ip: '192.168.1.41', enabled: false }])];
        const config = options(instances);
        assert.equal(detect('192.168.1.41', announcement(), config), false);
        assert.equal(config.newInstances.length, 0);
        assert.equal(instances[1].native.devices[0].enabled, false);
    });

    it('accepts case-insensitive DNS names, a trailing dot, string ports, and PTR-only packets', () => {
        const config = options();
        const device = announcement('02AABBCCDD01');
        device._mdns.PTR.data += '.';
        device._mdns.SRV.data.port = '51443';
        assert.equal(detect('192.168.1.41', device, config), true);
        const partial = { _mdns: { PTR: { data: '02aabbccdd02._beaver._tcp.local.' } } };
        assert.equal(detect('192.168.1.42', partial, config), true);
    });

    it('ignores unrelated services, malformed names, mismatching SRV records, and wrong ports', () => {
        const config = options();
        const unrelated = announcement();
        unrelated._mdns.PTR.data = 'lamp._http._tcp.local';
        const suffix = announcement();
        suffix._mdns.PTR.data += '.example';
        const mismatch = announcement();
        mismatch._mdns.SRV.name = '02aabbccdd02._beaver._tcp.local';
        for (const device of [null, {}, { _mdns: {} }, unrelated, suffix, mismatch, announcement(undefined, 80)]) {
            assert.equal(detect('192.168.1.41', device, config), false);
        }
        assert.equal(detect('', announcement(), config), false);
        assert.equal(config.newInstances.length, 0);
    });

    // mdns-discovery emits individual records. Like the core's addDevice(), collect
    // them per sender before calling the detector. These fixtures have one record per type.
    function parsedAnnouncement(mac, ip, sender = ip, port = 51443) {
        const Mdns = require('mdns-discovery');
        const browser = new Mdns({ name: '_beaver._tcp.local', find: '*', details: true });
        const device = { _addr: sender, _mdns: {} };
        browser.on('entry', entry => {
            for (const type of ['PTR', 'SRV', 'TXT', 'A']) {
                if (entry[type]) {
                    device._mdns[type] = { ...device._mdns[type], ...entry[type] };
                }
            }
        });
        const fixture = announcement(mac, port)._mdns;
        // Separate packets also occur in practice; detection runs after the scan.
        for (const record of [
            { type: 'PTR', name: fixture.PTR.name, data: fixture.PTR.data },
            { type: 'SRV', name: fixture.SRV.name, data: fixture.SRV.data },
            { type: 'TXT', name: fixture.TXT.name, data: [] },
            { type: 'A', name: `${mac}.local`, data: ip },
        ]) {
            browser.onPacket({ answers: [record] }, { address: sender });
        }
        return device;
    }

    it('collects all three captured units after parsing and merging their records', () => {
        const config = options();
        for (const [mac, ip] of [
            ['02aabbccdd01', '192.168.1.41'],
            ['02aabbccdd02', '192.168.1.42'],
            ['02aabbccdd03', '192.168.1.43'],
        ]) {
            const device = parsedAnnouncement(mac, ip);
            assert.equal(device._mdns.SRV.data.port, 51443);
            assert.equal(device._mdns.A.data, ip);
            assert.equal(detect(ip, device, config), true);
        }
        assert.equal(config.newInstances.length, 1);
        assert.deepEqual(config.newInstances[0].native, {
            devices: [
                { name: 'WF-RAC 02aabbccdd01', ip: '192.168.1.41', enabled: true },
                { name: 'WF-RAC 02aabbccdd02', ip: '192.168.1.42', enabled: true },
                { name: 'WF-RAC 02aabbccdd03', ip: '192.168.1.43', enabled: true },
            ],
        });
    });

    it('rejects reflected announcements after parsing and merging their records', () => {
        const config = options();
        const device = parsedAnnouncement('02aabbccdd01', '192.168.1.41', '192.168.1.1');
        assert.equal(detect('192.168.1.1', device, config), false);
        assert.equal(config.newInstances.length, 0);
    });

    it('checks all IPv4 addresses preserved by the core in datax', () => {
        const config = options();
        const device = announcement();
        device._mdns.A = { data: '192.168.1.1', datax: ['192.168.1.41'] };
        assert.equal(detect('192.168.1.1', device, config), false);
        assert.equal(config.newInstances.length, 0);
    });

    it('rejects a wrong port after parsing and merging separate PTR and SRV records', () => {
        const config = options();
        const device = parsedAnnouncement('02aabbccdd01', '192.168.1.41', '192.168.1.41', 80);
        assert.equal(detect('192.168.1.41', device, config), false);
        assert.equal(config.newInstances.length, 0);
    });

    it('queries the beaver service in the discovery mDNS method', () => {
        let queried;
        let queryClass;
        class Browser {
            constructor(settings) {
                queried = settings.name;
                queryClass = settings.q.class;
            }
            on() {}
            run(done) {
                done();
            }
            close() {}
        }
        const context = {
            exports: {},
            setTimeout,
            require(name) {
                return name === 'mdns-discovery'
                    ? Browser
                    : name === '../mdns'
                      ? require('../../build/lib/mdns')
                      : require(name);
            },
        };
        vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../build/lib/methods/mdns.js'), 'utf8'), context);
        const method = { timeout: 1000, setTimeout() {}, done() {}, log: { info() {} } };
        context.exports.browse.call(method, method);
        assert.ok(queried.includes('_beaver._tcp.local'));
        assert.equal(queryClass, 1, 'request multicast replies from reflectors');
    });
});
