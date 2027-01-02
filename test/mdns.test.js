'use strict';

/**
 * Tests for the mdns method: the DNS packets (lib/methods/mdns/packet.ts), the entries made of them and
 * the sockets (client.ts). No test touches the network, the sockets are replaced by a stub.
 *
 * The packets are built here byte by byte after RFC 1035 and RFC 6762, names and addresses are made up.
 */

const assert = require('node:assert');
const dgram = require('node:dgram');
const os = require('node:os');
const path = require('node:path');

const lib = path.join(__dirname, '..', 'build', 'lib');
const { encodeQuery, decodeAnswers } = require(path.join(lib, 'methods', 'mdns', 'packet.js'));
const { toEntries, openMdns } = require(path.join(lib, 'methods', 'mdns', 'client.js'));
const { SERVICES } = require(path.join(lib, 'methods', 'mdns', 'services.js'));
const mdns = require(path.join(lib, 'methods', 'mdns.js'));
const tools = require(path.join(lib, 'tools.js'));

const HEADER = 12;

/** A name without compression, or with a pointer as its end */
function name(text, pointer) {
    const labels = text ? text.split('.').map(l => Buffer.concat([Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)])) : [];
    const end = pointer === undefined ? [0] : [0xc0 | (pointer >> 8), pointer & 0xff];
    return Buffer.concat([...labels, Buffer.from(end)]);
}

function record(owner, type, data) {
    const fixed = Buffer.alloc(10);
    fixed.writeUInt16BE(type, 0);
    fixed.writeUInt16BE(0x8001, 2); // IN with the cache flush bit
    fixed.writeUInt32BE(120, 4);
    fixed.writeUInt16BE(data.length, 8);
    return Buffer.concat([owner, fixed, data]);
}

function packet(answers, { questions = [], additionals = [] } = {}) {
    const header = Buffer.alloc(HEADER);
    header.writeUInt16BE(0x8400, 2);
    header.writeUInt16BE(questions.length, 4);
    header.writeUInt16BE(answers.length, 6);
    header.writeUInt16BE(additionals.length, 10);
    return Buffer.concat([header, ...questions, ...answers, ...additionals]);
}

const srv = (port, target) => Buffer.concat([Buffer.from([0, 1, 0, 2, port >> 8, port & 0xff]), target]);

describe('mdns packets', () => {
    it('builds a PTR question that allows a unicast answer', () => {
        assert.equal(
            encodeQuery('_http._tcp.local').toString('hex'),
            `${'0000' + '0000' + '0001' + '0000' + '0000' + '0000'}055f68747470045f746370056c6f63616c00000c8001`,
        );
    });

    it('reads PTR, SRV, TXT, A and AAAA records', () => {
        const txt = Buffer.from('\x05a=one\x03b=2', 'latin1');
        const answers = decodeAnswers(
            packet([
                record(name('_demo._tcp.local'), 12, name('Küche._demo._tcp.local')),
                record(name('Küche._demo._tcp.local'), 33, srv(8080, name('demo.local'))),
                record(name('Küche._demo._tcp.local'), 16, txt),
                record(name('demo.local'), 1, Buffer.from([192, 168, 1, 50])),
                record(name('demo.local'), 28, Buffer.from('fe800000000000000000000000000050', 'hex')),
            ]),
        );
        assert.deepEqual(answers, [
            { name: '_demo._tcp.local', type: 'PTR', data: 'Küche._demo._tcp.local' },
            {
                name: 'Küche._demo._tcp.local',
                type: 'SRV',
                data: { priority: 1, weight: 2, port: 8080, target: 'demo.local' },
            },
            { name: 'Küche._demo._tcp.local', type: 'TXT', data: txt },
            { name: 'demo.local', type: 'A', data: '192.168.1.50' },
            { name: 'demo.local', type: 'AAAA', data: 'fe80::50' },
        ]);
    });

    it('follows compression pointers and goes on behind them', () => {
        // the question is at 12: `_demo` 12, `_tcp` 18, `local` 23
        const question = Buffer.concat([name('_demo._tcp.local'), Buffer.from([0, 12, 0, 1])]);
        const answers = decodeAnswers(
            packet(
                [
                    record(name('', HEADER), 12, name('lamp', HEADER)),
                    record(name('lamp', 23), 1, Buffer.from([10, 0, 0, 7])),
                ],
                { questions: [question] },
            ),
        );
        assert.deepEqual(answers, [
            { name: '_demo._tcp.local', type: 'PTR', data: 'lamp._demo._tcp.local' },
            { name: 'lamp.local', type: 'A', data: '10.0.0.7' },
        ]);
    });

    it('keeps the raw bytes of a record it does not know, and does not read the additional section', () => {
        const answers = decodeAnswers(
            packet([record(name('demo.local'), 47, Buffer.from([1, 2, 3])), record(name(''), 99, Buffer.alloc(0))], {
                additionals: [Buffer.from([0xff])],
            }),
        );
        assert.deepEqual(answers, [
            { name: 'demo.local', type: 'NSEC', data: Buffer.from([1, 2, 3]) },
            { name: '.', type: 'UNKNOWN_99', data: Buffer.alloc(0) },
        ]);
    });

    it('rejects pointers that loop or point forwards', () => {
        const a = Buffer.from([1, 2, 3, 4]);
        assert.throws(() => decodeAnswers(packet([record(name('', HEADER), 1, a)])), RangeError); // itself
        assert.throws(() => decodeAnswers(packet([record(name('x', HEADER), 1, a)])), RangeError); // its own start
        assert.throws(() => decodeAnswers(packet([record(name('', 40), 1, a)])), RangeError);
    });

    it('rejects names that are too long and labels of a reserved type', () => {
        const a = Buffer.from([1, 2, 3, 4]);
        const long = Array(50).fill('abcdef').join('.');
        assert.throws(() => decodeAnswers(packet([record(name(long), 1, a)])), RangeError);
        assert.throws(() => decodeAnswers(packet([record(name('a'.repeat(64)), 1, a)])), RangeError);
    });

    it('rejects a packet that is cut off, wherever that is', () => {
        const whole = packet([
            record(name('_demo._tcp.local'), 12, name('lamp._demo._tcp.local')),
            record(name('lamp._demo._tcp.local'), 33, srv(80, name('lamp.local'))),
        ]);
        assert.equal(decodeAnswers(whole).length, 2);
        for (let length = 0; length < whole.length; length++) {
            assert.throws(() => decodeAnswers(whole.subarray(0, length)), RangeError, `${length} bytes`);
        }
    });
});

describe('mdns method', () => {
    const originalCreateSocket = dgram.createSocket;
    const originalInterfaces = os.networkInterfaces;
    let sockets;
    let failMembership;

    beforeEach(() => {
        sockets = [];
        failMembership = null;
        os.networkInterfaces = () => ({
            lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
            eth0: [
                { family: 'IPv4', address: '192.168.1.2', internal: false },
                { family: 'IPv6', address: 'fe80::2', internal: false },
            ],
            eth1: [{ family: 'IPv4', address: '10.0.0.2', internal: false }],
        });
        dgram.createSocket = options => {
            const handlers = {};
            const socket = {
                options,
                sent: [],
                closed: 0,
                on: (event, handler) => (handlers[event] = handler),
                emit: (event, ...args) => handlers[event](...args),
                bind: (port, address) => (socket.bound = { port, address }),
                addMembership: (group, address) => {
                    if (failMembership === address) {
                        throw new Error('addMembership ENODEV');
                    }
                    socket.group = { group, address };
                },
                setMulticastTTL() {},
                setMulticastLoopback() {},
                setTTL() {},
                send: (message, port, address, callback) => {
                    assert.equal(typeof callback, 'function');
                    socket.sent.push({ message, port, address });
                },
                close: () => socket.closed++,
            };
            sockets.push(socket);
            return socket;
        };
    });

    afterEach(() => {
        dgram.createSocket = originalCreateSocket;
        os.networkInterfaces = originalInterfaces;
    });

    it('makes one entry per record, all with the name of the first one', () => {
        const txt = Buffer.from('\x03a=1', 'latin1');
        const entries = toEntries(
            [
                { name: '_demo._tcp.local', type: 'PTR', data: 'lamp._demo._tcp.local' },
                { name: 'lamp._demo._tcp.local', type: 'TXT', data: txt },
            ],
            '192.168.1.50',
        );
        assert.deepEqual(entries, [
            {
                ip: '192.168.1.50',
                type: 'answer',
                name: '_demo._tcp.local',
                PTR: { name: '_demo._tcp.local', data: 'lamp._demo._tcp.local' },
            },
            {
                ip: '192.168.1.50',
                type: 'answer',
                name: '_demo._tcp.local',
                TXT: { name: 'lamp._demo._tcp.local', data: txt },
            },
        ]);
        assert.deepEqual(tools.mdnsTxt({ _mdns: entries[1] }), { a: '1' });
    });

    it('asks on every external IPv4 interface and reports the address of the sender', () => {
        const entries = [];
        const close = openMdns({ names: ['_a._tcp.local', '_b._tcp.local'], onEntry: entry => entries.push(entry) });
        assert.deepEqual(
            sockets.map(({ bound }) => bound),
            [
                { port: 5353, address: '192.168.1.2' },
                { port: 5353, address: '10.0.0.2' },
            ],
        );
        for (const socket of sockets) {
            socket.emit('listening');
            assert.deepEqual(socket.options, { type: 'udp4', reuseAddr: true });
            assert.deepEqual(socket.group, { group: '224.0.0.251', address: socket.bound.address });
            assert.deepEqual(
                socket.sent.map(({ message }) => message),
                [encodeQuery('_a._tcp.local'), encodeQuery('_b._tcp.local')],
            );
            assert.ok(socket.sent.every(({ port, address }) => port === 5353 && address === '224.0.0.251'));
        }

        const sender = { address: '192.168.1.50' };
        sockets[0].emit('message', Buffer.from('no DNS'), sender);
        sockets[0].emit('message', encodeQuery('_a._tcp.local'), sender);
        assert.equal(entries.length, 0);
        sockets[0].emit('message', packet([record(name('_a._tcp.local'), 12, name('x._a._tcp.local'))]), sender);
        assert.deepEqual(
            entries.map(({ ip, PTR }) => [ip, PTR.data]),
            [['192.168.1.50', 'x._a._tcp.local']],
        );

        close();
        close();
        assert.deepEqual(
            sockets.map(({ closed }) => closed),
            [1, 1],
        );
    });

    it('asks also where it cannot join the multicast group', () => {
        failMembership = '10.0.0.2';
        const errors = [];
        openMdns({
            names: ['_a._tcp.local'],
            onEntry() {},
            onError: (address, error) => errors.push([address, error.message]),
        });
        sockets.forEach(socket => socket.emit('listening'));
        sockets[0].emit('error', new Error('bind EACCES'));
        assert.deepEqual(errors, [
            ['10.0.0.2', 'addMembership ENODEV'],
            ['192.168.1.2', 'bind EACCES'],
        ]);
        assert.deepEqual(
            sockets.map(({ sent }) => sent.length),
            [1, 1],
        );
    });

    function method(timeout) {
        const self = { timeout, setTimeout() {}, log: { info() {}, debug() {} }, devices: [], finished: 0 };
        self.addDevice = device => self.devices.push(device);
        self.done = () => self.finished++;
        mdns.browse.call(self, self);
        return self;
    }

    it('hands over a device per record and ends with the scan time', async () => {
        const self = method(20);
        sockets[0].emit('listening');
        assert.deepEqual(
            sockets[0].sent.map(({ message }) => message),
            SERVICES.map(encodeQuery),
        );
        sockets[1].emit('message', packet([record(name('_a._tcp.local'), 12, name('x._a._tcp.local'))]), {
            address: '10.0.0.9',
        });
        assert.deepEqual(self.devices, [
            {
                _addr: '10.0.0.9',
                _name: '_a._tcp.local',
                _mdns: {
                    ip: '10.0.0.9',
                    type: 'answer',
                    name: '_a._tcp.local',
                    PTR: { name: '_a._tcp.local', data: 'x._a._tcp.local' },
                },
            },
        ]);
        assert.equal(self.finished, 0);
        await new Promise(resolve => setTimeout(resolve, 100));
        assert.equal(self.finished, 1);
        assert.ok(sockets.every(({ closed }) => closed === 1));
    });

    it('ends at once when the scan is stopped', async () => {
        const self = method(30);
        self.close();
        assert.equal(self.finished, 1);
        assert.ok(sockets.every(({ closed }) => closed === 1));
        await new Promise(resolve => setTimeout(resolve, 80));
        assert.equal(self.finished, 1, 'the timer of the scan is cleared');
    });
});
