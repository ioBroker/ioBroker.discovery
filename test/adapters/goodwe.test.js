'use strict';

/**
 * Tests for the GoodWe detection file (src/lib/adapters/goodwe.js).
 *
 * The inverter answers on UDP 8899, the WiFi/LAN dongle 2.0 connected by LAN on
 * Modbus TCP only. A local UDP responder and a local TCP server on a free port
 * stand in for the inverter.
 */

const assert = require('node:assert');
const dgram = require('node:dgram');
const net = require('node:net');
const path = require('node:path');
const goodwe = require(path.join('..', '..', 'build', 'lib', 'adapters', 'goodwe.js'));

const GOODWE_UDP_PORT = 8899;

function freshOptions() {
    return {
        newInstances: [],
        existingInstances: [],
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

// GoodWe API v1.7, 4.1: inverter -> AP "response ID info" packet.
function buildIdInfoResponse(modelName, serialNumber) {
    const response = Buffer.alloc(73);

    response[0] = 0xaa;
    response[1] = 0x55;
    response[2] = 0x7f;
    response[3] = 0xc0;
    response[4] = 0x01;
    response[5] = 0x82;
    response.write(modelName, 12, 10, 'ascii');
    response.write(serialNumber, 38, 16, 'ascii');

    let checksum = 0;
    for (let index = 0; index < response.length - 2; index++) {
        checksum += response[index];
    }
    response[response.length - 2] = (checksum >> 8) & 0xff;
    response[response.length - 1] = checksum & 0xff;

    return response;
}

function startResponder(answerFactory) {
    return new Promise((resolve, reject) => {
        const socket = dgram.createSocket('udp4');

        socket.on('error', reject);
        socket.on('message', (message, remote) => {
            const answer = answerFactory(message);

            if (answer) {
                socket.send(answer, remote.port, remote.address);
            }
        });
        socket.bind(GOODWE_UDP_PORT, '127.0.0.1', () => resolve(socket));
    });
}

// macOS only has 127.0.0.1 on its loopback interface, a second address has to be set up by hand.
function addressUsable(address) {
    return new Promise(resolve => {
        const probe = dgram.createSocket('udp4');

        probe.once('error', () => resolve(false));
        probe.bind(0, address, () => probe.close(() => resolve(true)));
    });
}

// Receives on the probed address but answers from a second loopback address, so that the
// detection sees a valid GoodWe frame with a foreign remote.address.
function startSpoofingResponder(answerFactory) {
    const sender = dgram.createSocket('udp4');

    return new Promise((resolve, reject) => {
        const receiver = dgram.createSocket('udp4');
        const close = () => {
            receiver.close();
            sender.close();
        };

        receiver.on('error', reject);
        sender.on('error', reject);
        receiver.on('message', (message, remote) => {
            const answer = answerFactory(message);

            if (answer) {
                sender.send(answer, remote.port, remote.address);
            }
        });
        sender.bind(0, '127.0.0.2', () => receiver.bind(GOODWE_UDP_PORT, '127.0.0.1', () => resolve({ close })));
    });
}

// Answer to the serial and model read: MBAP header, unit 0xF7, function 3, 26 bytes of registers.
function buildModbusAnswer(serialNumber, modelName, transaction = 0x4757) {
    const answer = Buffer.alloc(35);

    answer.writeUInt16BE(transaction, 0);
    answer.writeUInt16BE(0, 2);
    answer.writeUInt16BE(29, 4);
    answer[6] = 0xf7;
    answer[7] = 0x03;
    answer[8] = 26;
    answer.write(serialNumber, 9, 16, 'ascii');
    answer.write(modelName, 25, 10, 'ascii');

    return answer;
}

// Answers every request with what answerFactory returns, as one write per entry of the array.
function startModbusServer(answerFactory) {
    return new Promise((resolve, reject) => {
        const state = { connections: 0 };
        const sockets = new Set();
        const server = net.createServer(socket => {
            state.connections++;
            sockets.add(socket);
            socket.on('close', () => sockets.delete(socket));
            socket.on('error', () => {});
            socket.on('data', request => {
                for (const part of answerFactory(request)) {
                    socket.write(part);
                }
            });
        });

        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            state.port = server.address().port;
            state.close = () => {
                sockets.forEach(socket => socket.destroy());
                return new Promise(done => server.close(done));
            };
            resolve(state);
        });
    });
}

function detect(options) {
    return new Promise(resolve => {
        goodwe.detect('127.0.0.1', {}, options, (err, found) => resolve({ err, found }));
    });
}

describe('GoodWe detection', () => {
    it('builds the ID info request accepted by the inverter', () => {
        assert.deepStrictEqual(
            [...goodwe.buildIdInfoRequest()],
            [0xaa, 0x55, 0xc0, 0x7f, 0x01, 0x02, 0x00, 0x02, 0x41],
        );
    });

    it('rejects short, foreign and corrupted answers', () => {
        const response = buildIdInfoResponse('GW10K-ET', '9010KETU231W1723');

        assert.strictEqual(goodwe.isIdInfoResponse(response), true);
        assert.strictEqual(goodwe.isIdInfoResponse(response.slice(0, 40)), false);
        assert.strictEqual(goodwe.isIdInfoResponse(Buffer.alloc(73)), false);

        const corrupted = Buffer.from(response);
        corrupted[20] = corrupted[20] ^ 0xff;
        assert.strictEqual(goodwe.isIdInfoResponse(corrupted), false);
    });

    it('creates an instance for an answering inverter', async function () {
        this.timeout(5000);

        const responder = await startResponder(() => buildIdInfoResponse('GW10K-ET', '9010KETU231W1723'));
        const options = freshOptions();

        try {
            const { err, found } = await detect(options);

            assert.strictEqual(err, null);
            assert.strictEqual(found, true);
            assert.strictEqual(options.newInstances.length, 1);
            assert.strictEqual(options.newInstances[0].native.ipAddr, '127.0.0.1');
            assert.strictEqual(options.newInstances[0].common.name, 'goodwe');
            assert.ok(options.newInstances[0].common.title.includes('GW10K-ET'));
            assert.ok(options.newInstances[0].common.title.includes('9010KETU231W1723'));
        } finally {
            responder.close();
        }
    });

    it('ignores a device that answers something else', async function () {
        this.timeout(5000);

        const responder = await startResponder(() => Buffer.from('not a goodwe inverter'));
        const options = freshOptions();

        try {
            const { found } = await detect(options);

            assert.strictEqual(found, false);
            assert.strictEqual(options.newInstances.length, 0);
        } finally {
            responder.close();
        }
    });

    it('ignores a valid answer that comes from another address', async function () {
        this.timeout(5000);

        if (!(await addressUsable('127.0.0.2'))) {
            return this.skip();
        }

        const responder = await startSpoofingResponder(() => buildIdInfoResponse('GW10K-ET', '9010KETU231W1723'));
        const options = freshOptions();

        try {
            const { found } = await detect(options);

            assert.strictEqual(found, false);
            assert.strictEqual(options.newInstances.length, 0);
        } finally {
            responder.close();
        }
    });

    it('does not add a second instance for an already configured inverter', async function () {
        this.timeout(5000);

        const responder = await startResponder(() => buildIdInfoResponse('GW10K-ET', '9010KETU231W1723'));
        const options = freshOptions();

        options.existingInstances.push({
            _id: 'system.adapter.goodwe.0',
            common: { name: 'goodwe' },
            native: { ipAddr: '127.0.0.1' },
        });

        try {
            const { found } = await detect(options);

            assert.strictEqual(found, false);
            assert.strictEqual(options.newInstances.length, 0);
        } finally {
            responder.close();
        }
    });

    describe('over Modbus TCP', () => {
        const defaultPort = goodwe.ports.tcp;
        let server = null;

        async function useServer(answerFactory) {
            server = await startModbusServer(answerFactory);
            goodwe.ports.tcp = server.port;
        }

        afterEach(async () => {
            goodwe.ports.tcp = defaultPort;
            if (server) {
                await server.close();
                server = null;
            }
        });

        it('builds the serial and model read of unit 0xF7', () => {
            assert.deepStrictEqual(
                [...goodwe.buildModbusRequest()],
                [0x47, 0x57, 0x00, 0x00, 0x00, 0x06, 0xf7, 0x03, 0x88, 0xbb, 0x00, 0x0d],
            );
        });

        it('reads serial number and model name from a valid answer', () => {
            assert.deepStrictEqual(goodwe.parseModbusAnswer(buildModbusAnswer('9010KETU231W1723', 'GW10K-ET')), {
                serialNumber: '9010KETU231W1723',
                modelName: 'GW10K-ET',
            });
        });

        it('rejects answers that do not fit the request', () => {
            const valid = buildModbusAnswer('9010KETU231W1723', 'GW10K-ET');
            const changed = (offset, value) => {
                const answer = Buffer.from(valid);
                answer[offset] = value;
                return answer;
            };

            assert.strictEqual(goodwe.parseModbusAnswer(null), null);
            assert.strictEqual(goodwe.parseModbusAnswer('not a buffer'), null);
            assert.strictEqual(goodwe.parseModbusAnswer(valid.subarray(0, 34)), null);
            assert.strictEqual(goodwe.parseModbusAnswer(Buffer.concat([valid, Buffer.from([0])])), null);
            assert.strictEqual(goodwe.parseModbusAnswer(buildModbusAnswer('9010KETU231W1723', 'GW10K-ET', 1)), null);
            assert.strictEqual(goodwe.parseModbusAnswer(changed(2, 1)), null); // protocol id
            assert.strictEqual(goodwe.parseModbusAnswer(changed(5, 28)), null); // MBAP length
            assert.strictEqual(goodwe.parseModbusAnswer(changed(6, 0x01)), null); // unit id
            assert.strictEqual(goodwe.parseModbusAnswer(changed(7, 0x04)), null); // function code
            assert.strictEqual(goodwe.parseModbusAnswer(changed(8, 24)), null); // byte count
        });

        it('rejects a serial number that is empty or not printable', () => {
            assert.strictEqual(goodwe.parseModbusAnswer(buildModbusAnswer('', 'GW10K-ET')), null);
            assert.strictEqual(goodwe.parseModbusAnswer(buildModbusAnswer('9010KETU 31W1723', 'GW10K-ET')), null);

            const unprintable = buildModbusAnswer('9010KETU231W1723', 'GW10K-ET');
            unprintable.fill(0xff, 9, 25);
            assert.strictEqual(goodwe.parseModbusAnswer(unprintable), null);
        });

        it('proposes a tcp instance when UDP stays silent and Modbus TCP answers', async function () {
            this.timeout(5000);

            await useServer(() => [buildModbusAnswer('9010KETU231W1723', 'GW10K-ET')]);
            const options = freshOptions();
            const { err, found } = await detect(options);

            assert.strictEqual(err, null);
            assert.strictEqual(found, true);
            assert.strictEqual(server.connections, 1);
            assert.strictEqual(options.newInstances.length, 1);
            assert.deepStrictEqual(options.newInstances[0].native, { ipAddr: '127.0.0.1', transport: 'tcp' });
            assert.strictEqual(options.newInstances[0].common.title, 'GoodWe GW10K-ET 9010KETU231W1723 (127.0.0.1)');
        });

        it('accepts an answer that arrives in two parts', async function () {
            this.timeout(5000);

            await useServer(() => {
                const answer = buildModbusAnswer('9010KETU231W1723', 'GW10K-ET');
                return [answer.subarray(0, 8), answer.subarray(8)];
            });
            const options = freshOptions();
            const { found } = await detect(options);

            assert.strictEqual(found, true);
            assert.strictEqual(options.newInstances[0].native.transport, 'tcp');
        });

        it('ignores a Modbus device that rejects the read', async function () {
            this.timeout(5000);

            // exception answer: function code | 0x80, exception code 2 (illegal data address)
            await useServer(() => [Buffer.from([0x47, 0x57, 0x00, 0x00, 0x00, 0x03, 0xf7, 0x83, 0x02])]);
            const options = freshOptions();
            const { found } = await detect(options);

            assert.strictEqual(found, false);
            assert.strictEqual(options.newInstances.length, 0);
        });

        it('gives up on a Modbus device that never answers', async function () {
            this.timeout(5000);

            await useServer(() => []);
            const options = freshOptions();
            const { found } = await detect(options);

            assert.strictEqual(found, false);
            assert.strictEqual(options.newInstances.length, 0);
        });

        it('does not connect over Modbus TCP when UDP answers', async function () {
            this.timeout(5000);

            await useServer(() => [buildModbusAnswer('9010KETU231W1723', 'GW10K-ET')]);
            const responder = await startResponder(() => buildIdInfoResponse('GW10K-ET', '9010KETU231W1723'));
            const options = freshOptions();

            try {
                const { found } = await detect(options);

                assert.strictEqual(found, true);
                assert.strictEqual(server.connections, 0);
                assert.deepStrictEqual(options.newInstances[0].native, { ipAddr: '127.0.0.1', transport: 'udp' });
            } finally {
                responder.close();
            }
        });

        it('does not ask a configured inverter at all', async function () {
            this.timeout(5000);

            await useServer(() => [buildModbusAnswer('9010KETU231W1723', 'GW10K-ET')]);
            const options = freshOptions();

            options.existingInstances.push({
                _id: 'system.adapter.goodwe.0',
                common: { name: 'goodwe' },
                native: { ipAddr: '127.0.0.1', transport: 'tcp' },
            });

            const { found } = await detect(options);

            assert.strictEqual(found, false);
            assert.strictEqual(server.connections, 0);
            assert.strictEqual(options.newInstances.length, 0);
        });
    });
});
