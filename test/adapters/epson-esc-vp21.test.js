'use strict';

/**
 * Tests for the Epson ESC/VP.net projector detection (epson-esc-vp21).
 *
 * The answer of a projector on port 3629 to the connect request, as the ESC/VP.net specification
 * describes it and the adapter checks it: "ESC/VP.net", version 0x10, type 0x03, two reserved
 * bytes, the status (0x20 = OK) and the number of headers (0).
 */

const assert = require('node:assert');
const net = require('node:net');
const path = require('node:path');

const epson = require(path.join('..', '..', 'build', 'lib', 'adapters', 'epson-esc-vp21.js'));

const PORT = 3629;

function freshOptions(existingInstances = []) {
    return {
        newInstances: [],
        existingInstances,
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

function detect(options, ip = '127.0.0.1') {
    return new Promise(resolve => {
        epson.detect(ip, {}, options, (err, found, addr) => resolve({ err, found, addr }));
    });
}

/**
 * @param status the status byte of the answer
 */
function handshakeAnswer(status) {
    return Buffer.concat([Buffer.from('ESC/VP.net\x10\x03\x00\x00', 'latin1'), Buffer.from([status, 0x00])]);
}

/**
 * A TCP server on the ESC/VP.net port that answers with whatever `reply` makes of the request.
 *
 * @param reply called with the received bytes; return a Buffer to send or null to stay quiet
 * @param received collects every request
 */
function serve(reply, received = []) {
    return new Promise((resolve, reject) => {
        const server = net.createServer(socket => {
            socket.on('data', data => {
                received.push(data);
                const answer = reply(data);
                if (answer) {
                    // in two parts, to exercise the receive buffer
                    socket.write(answer.subarray(0, 5));
                    setImmediate(() => !socket.destroyed && socket.write(answer.subarray(5)));
                }
            });
            socket.on('error', () => {});
        });
        server.on('error', reject);
        server.listen(PORT, '127.0.0.1', () => resolve(server));
    });
}

const close = server => new Promise(resolve => server.close(resolve));

function portUsable(port) {
    return new Promise(resolve => {
        const probe = net.createServer();
        probe.once('error', () => resolve(false));
        probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
    });
}

describe('epson-esc-vp21 detection', () => {
    it('probes over TCP and leaves the watchdog room', () => {
        assert.deepStrictEqual(epson.type, ['ip']);
        assert.ok(epson.timeout > 1400, `timeout ${epson.timeout}`);
    });

    it('sends the ESC/VP.net connect request', () => {
        assert.strictEqual(epson.handshakeRequest().toString('hex'), '4553432f56502e6e6574100300000000');
    });

    it('accepts the answer of a projector, whatever the status', () => {
        assert.strictEqual(epson.isHandshakeAnswer(handshakeAnswer(0x20)), true); // OK
        assert.strictEqual(epson.isHandshakeAnswer(handshakeAnswer(0x41)), true); // password required
        assert.strictEqual(epson.isHandshakeAnswer(handshakeAnswer(0x53)), true); // busy
    });

    it('refuses foreign, wrong version and short answers', () => {
        assert.strictEqual(epson.isHandshakeAnswer(Buffer.from('SSH-2.0-OpenSSH_9.2\r\n')), false);
        const version = handshakeAnswer(0x20);
        version[10] = 0x20;
        assert.strictEqual(epson.isHandshakeAnswer(version), false);
        assert.strictEqual(epson.isHandshakeAnswer(handshakeAnswer(0x20).subarray(0, 12)), false);
    });

    it('proposes one instance per projector', async function () {
        this.timeout(8000);
        if (!(await portUsable(PORT))) {
            return this.skip();
        }
        const received = [];
        const server = await serve(() => handshakeAnswer(0x20), received);
        const options = freshOptions();

        try {
            const { found } = await detect(options);

            assert.strictEqual(found, true);
            assert.strictEqual(options.newInstances.length, 1);
            assert.strictEqual(options.newInstances[0]._id, 'system.adapter.epson-esc-vp21.0');
            assert.deepStrictEqual(options.newInstances[0].native, { net_address: '127.0.0.1', port_number: 3629 });
            assert.strictEqual(Buffer.concat(received).toString('hex'), epson.handshakeRequest().toString('hex'));
        } finally {
            await close(server);
        }
    });

    it('does not connect to a projector that already has an instance', async function () {
        this.timeout(8000);
        if (!(await portUsable(PORT))) {
            return this.skip();
        }
        let connections = 0;
        const server = await serve(() => handshakeAnswer(0x20));
        server.on('connection', () => connections++);
        const options = freshOptions([
            {
                _id: 'system.adapter.epson-esc-vp21.0',
                common: { name: 'epson-esc-vp21' },
                native: { net_address: '127.0.0.1', port_number: 3629 },
            },
        ]);

        try {
            const { found } = await detect(options);

            assert.strictEqual(found, false);
            assert.strictEqual(options.newInstances.length, 0);
            assert.strictEqual(connections, 0);
        } finally {
            await close(server);
        }
    });

    it('does not propose anything for another service on the port', async function () {
        this.timeout(8000);
        if (!(await portUsable(PORT))) {
            return this.skip();
        }
        const server = await serve(() => Buffer.from('HTTP/1.1 400 Bad Request\r\n\r\n'));
        const options = freshOptions();

        try {
            const { found } = await detect(options);

            assert.strictEqual(found, false);
            assert.strictEqual(options.newInstances.length, 0);
        } finally {
            await close(server);
        }
    });
});
