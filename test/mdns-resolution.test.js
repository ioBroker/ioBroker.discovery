'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { createMdnsResolver } = require('../build/lib/mdns');
const detector = require('../build/lib/adapters/mhi-wfrac');
// Captured inside the host-networked container on 2026-12-13.
// Router 192.168.0.1 reflects the three WF-RAC units; MACs are synthetic.
const captures = require('./fixtures/mhi-wfrac-mdns.json');

describe('mDNS service address resolution', () => {
    function packet(capture) {
        const records = capture.records.map(record => record.type === 'TXT' && record.data?.type === 'Buffer'
            ? { ...record, data: Buffer.from(record.data.data) }
            : record);
        return {
            answers: records.filter(record => record.type === 'PTR'),
            additionals: records.filter(record => record.type !== 'PTR'),
        };
    }

    it('receives reflected multicast through the production method and installed packet parser', () => {
        const Mdns = require('mdns-discovery');
        const dnsPacket = require('dns-packet');
        const devices = [];
        const handlers = {};
        const queries = [];
        let bound;
        const socket = {
            on(event, handler) { handlers[event] = handler; return this; },
            addMembership() {},
            setMulticastInterface() {},
            setMulticastTTL() {},
            bind(port, address) { bound = { port, address }; handlers.listening(); },
            send(payload) { queries.push(...dnsPacket.decode(payload).questions); },
        };
        class Browser extends Mdns {
            run(done) {
                this.prepare('192.168.0.149');
                for (const capture of captures) {
                    handlers.message(dnsPacket.encode({ type: 'response', ...packet(capture) }), { address: capture.sender });
                }
                done();
            }
        }
        const file = path.resolve(__dirname, '../build/lib/methods/mdns.js');
        const localRequire = createRequire(file);
        const context = {
            exports: {}, setTimeout,
            require(name) {
                if (name === 'node:dgram') return { createSocket: () => socket };
                return name === 'mdns-discovery' ? Browser : localRequire(name);
            },
        };
        vm.runInNewContext(fs.readFileSync(file, 'utf8'), context);
        const method = { timeout: 1000, setTimeout() {}, done() {}, log: { info() {} }, addDevice: device => devices.push(device) };
        context.exports.browse.call(method, method);
        assert.deepEqual(bound, { port: 5353, address: '0.0.0.0' });
        assert.ok(queries.some(query => query.name === '_beaver._tcp.local' && query.class === 1));
        assert.deepEqual(devices.filter(device => device._addr.startsWith('192.168.1.')).map(device => device._addr).sort(),
            ['192.168.1.41', '192.168.1.42', '192.168.1.43']);
    });

    it('proposes all three captured WF-RAC units at their advertised addresses, never the router', () => {
        const options = { existingInstances: [], newInstances: [], log: { debug() {} } };
        const addresses = [];
        const resolve = createMdnsResolver(device => {
            addresses.push(device._addr);
            detector.detect(device._addr, device, options, (error, found, ip) => {
                assert.equal(error, null);
                assert.equal(found, true);
                assert.equal(ip, device._addr);
            });
        });
        for (const capture of captures) resolve(packet(capture));
        assert.deepEqual(addresses.sort(), ['192.168.1.41', '192.168.1.42', '192.168.1.43']);
        assert.equal(options.newInstances.length, 1);
        assert.deepEqual(options.newInstances[0].native.devices.map(device => device.ip).sort(), addresses);
    });

    it('collects records across reordered packets and suppresses duplicate announcements', () => {
        const devices = [];
        const resolve = createMdnsResolver(device => devices.push(device));
        const records = [...captures[0].records].reverse();
        for (const record of records) resolve({ additionals: [record] });
        resolve(packet(captures[0]));
        assert.equal(devices.length, 1);
        assert.equal(devices[0]._addr, '192.168.1.42');
    });

    it('requires an A record for the SRV target, rather than an unrelated address in the packet', () => {
        const devices = [];
        const resolve = createMdnsResolver(device => devices.push(device));
        const capture = JSON.parse(JSON.stringify(captures[0]));
        capture.records.find(record => record.type === 'A').name = 'router.local';
        resolve(packet(capture));
        assert.equal(devices.length, 0);
    });

    it('does not resolve PTR-only announcements or goodbye records', () => {
        const devices = [];
        const resolve = createMdnsResolver(device => devices.push(device));
        resolve({ answers: captures[0].records.filter(record => record.type === 'PTR') });
        resolve({ answers: captures[0].records.map(record => ({ ...record, ttl: 0 })) });
        assert.equal(devices.length, 0);
    });

    it('adds TXT data received after the address was resolved', () => {
        const devices = [];
        const resolve = createMdnsResolver(device => devices.push(device));
        const records = captures[0].records;
        resolve({ answers: records.filter(record => record.type !== 'TXT') });
        resolve({ additionals: records.filter(record => record.type === 'TXT') });
        assert.equal(devices.length, 2);
        assert.ok(devices[1]._mdns.TXT);
    });
});
