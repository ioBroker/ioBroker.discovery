'use strict';

/**
 * Tests for the MARO Model 1 detection module. The machine announces `_maro._tcp` for its local
 * REST API, which is HTTPS only with a certificate for `maro-api` from the MARO Root CA.
 *
 * The device below is what the mdns method hands over for a real MARO Model 1 with firmware 2.2.1:
 * the machine answered a PTR query for `_maro._tcp.local` from its own address with a single PTR
 * record, no SRV, TXT or A record. The TLS handshake runs against a local server with a test CA
 * (test/maro-pki.fixture.js) - no test touches the network.
 */

const assert = require('node:assert');
const net = require('node:net');
const path = require('node:path');
const tls = require('node:tls');

const maro = require(path.join('..', '..', 'build', 'lib', 'adapters', 'maro.js'));
const pki = require(path.join('..', 'maro-pki.fixture.js'));
const selfsigned = require(path.join('..', 'selfsigned.fixture.js'));

const IP = '127.0.0.1';

function freshOptions(existingInstances = []) {
    const debug = [];
    return {
        newInstances: [],
        existingInstances,
        enums: null,
        language: 'de',
        log: { debug: msg => debug.push(msg), info: () => {}, warn: () => {}, error: () => {} },
        debug,
    };
}

function maroDevice(addr = IP) {
    return {
        _addr: addr,
        _name: '_maro._tcp.local',
        _type: 'mdns',
        _source: 'mdns',
        _mdns: {
            ip: addr,
            type: 'answer',
            name: '_maro._tcp.local',
            PTR: { name: '_maro._tcp.local', data: 'MM1-EG-3-0627._maro._tcp.local' },
        },
    };
}

function instance(host) {
    return { _id: 'system.adapter.maro.0', common: { name: 'maro' }, native: { host, port: 443 } };
}

/** a TLS server on a free port of the loopback, counting connections and what arrives after the handshake */
function startServer(key, cert) {
    return new Promise(resolve => {
        const stats = { connections: 0, bytes: 0 };
        const server = tls.createServer({ key, cert, minVersion: 'TLSv1.3' }, socket => {
            socket.on('data', chunk => (stats.bytes += chunk.length));
            socket.on('error', () => {});
        });
        // counted when the connection is accepted, before the client can see the handshake complete
        server.on('connection', () => stats.connections++);
        server.on('tlsClientError', () => {});
        server.listen(0, IP, () => resolve({ server, port: server.address().port, stats }));
    });
}

function stopServer(server) {
    return new Promise(resolve => server.close(() => resolve()));
}

function detect(device, options, port, ca = pki.ca, ip = IP) {
    return new Promise(resolve =>
        maro.detectOnPort(ip, device, options, (err, found) => resolve({ err, found }), port, ca),
    );
}

describe('maro detection', function () {
    this.timeout(maro.timeout + 2000);

    let maroServer;
    before(async () => {
        maroServer = await startServer(pki.key, pki.cert);
    });
    after(() => stopServer(maroServer.server));

    it('proposes one instance per machine with its address, after a handshake without a request', async () => {
        const options = freshOptions();
        const before = maroServer.stats.connections;
        const { err, found } = await detect(maroDevice(), options, maroServer.port);

        assert.strictEqual(err, null);
        assert.strictEqual(found, true);
        assert.strictEqual(maroServer.stats.connections, before + 1);
        // give a request that would follow the handshake the time to arrive
        await new Promise(resolve => setTimeout(resolve, 100));
        assert.strictEqual(maroServer.stats.bytes, 0, 'nothing is sent after the handshake');
        assert.strictEqual(options.newInstances.length, 1);
        const proposal = options.newInstances[0];
        assert.strictEqual(proposal._id, 'system.adapter.maro.0');
        assert.deepStrictEqual(proposal.common, { name: 'maro' });
        assert.deepStrictEqual(proposal.native, { host: IP, port: maroServer.port });
        assert.deepStrictEqual(proposal.comment.add, ['MM1-EG-3-0627', IP]);
        assert.strictEqual(proposal.comment.inputs.length, 1);
        assert.strictEqual(proposal.comment.inputs[0].type, 'comment');
        assert.strictEqual(proposal.comment.inputs[0].name, undefined, 'the hint writes nothing into the instance');
        assert.match(proposal.comment.inputs[0].def, /API-Token/);
    });

    it('proposes no token or other secret', async () => {
        const options = freshOptions();
        await detect(maroDevice(), options, maroServer.port);
        assert.deepStrictEqual(Object.keys(options.newInstances[0].native).sort(), ['host', 'port']);
    });

    for (const host of [IP, 'MM1-EG-3-0627', 'mm1-eg-3-0627.local', ' MM1-EG-3-0627.LOCAL ']) {
        it(`leaves a machine alone that has an instance with host "${host}"`, async () => {
            const options = freshOptions([instance(host)]);
            const before = maroServer.stats.connections;
            const { found } = await detect(maroDevice(), options, maroServer.port);

            assert.strictEqual(found, false);
            assert.strictEqual(options.newInstances.length, 0);
            assert.strictEqual(maroServer.stats.connections, before, 'a configured machine is not probed');
        });
    }

    it('proposes a second machine next to a configured one', async () => {
        const options = freshOptions([instance('192.168.1.99')]);
        const { found } = await detect(maroDevice(), options, maroServer.port);

        assert.strictEqual(found, true);
        assert.strictEqual(options.newInstances[0]._id, 'system.adapter.maro.1');
    });

    it('proposes the same machine only once in a scan', async () => {
        const options = freshOptions();
        await detect(maroDevice(), options, maroServer.port);
        const { found } = await detect(maroDevice(), options, maroServer.port);

        assert.strictEqual(found, false);
        assert.strictEqual(options.newInstances.length, 1);
    });

    it('ignores other mDNS services', async () => {
        const options = freshOptions();
        const device = maroDevice();
        device._name = '_http._tcp.local';
        device._mdns.name = '_http._tcp.local';
        device._mdns.PTR = { name: '_http._tcp.local', data: 'maro._http._tcp.local' };
        const before = maroServer.stats.connections;
        const { found } = await detect(device, options, maroServer.port);

        assert.strictEqual(found, false);
        assert.strictEqual(maroServer.stats.connections, before, 'nothing is probed without the service');
    });

    it('proposes nothing when the address shows a certificate of another CA', async () => {
        // the MARO Root CA does not know the test CA - what a reflector or any other HTTPS device presents
        const options = freshOptions();
        const { found } = await detect(maroDevice(), options, maroServer.port, selfsigned.cert);

        assert.strictEqual(found, false);
        assert.strictEqual(options.newInstances.length, 0);
        assert.ok(options.debug.some(msg => msg.includes('not proposed')));
    });

    it('proposes nothing for a certificate of the right CA for another name', async () => {
        const other = await startServer(pki.otherKey, pki.otherCert);
        try {
            const options = freshOptions();
            const { found } = await detect(maroDevice(), options, other.port);
            assert.strictEqual(found, false);
            assert.strictEqual(options.newInstances.length, 0);
        } finally {
            await stopServer(other.server);
        }
    });

    it('proposes nothing when the port is closed', async () => {
        const closed = await startServer(pki.key, pki.cert);
        const port = closed.port;
        await stopServer(closed.server);

        const options = freshOptions();
        const { found } = await detect(maroDevice(), options, port);
        assert.strictEqual(found, false);
    });

    it('gives up before the watchdog when nothing answers the handshake', async () => {
        const sockets = [];
        const silent = net.createServer(socket => sockets.push(socket));
        await new Promise(resolve => silent.listen(0, IP, resolve));
        try {
            const started = Date.now();
            const options = freshOptions();
            const { found } = await detect(maroDevice(), options, silent.address().port);
            const took = Date.now() - started;

            assert.strictEqual(found, false);
            assert.ok(took < maro.timeout, `took ${took} ms, the watchdog fires after ${maro.timeout} ms`);
        } finally {
            sockets.forEach(socket => socket.destroy());
            await new Promise(resolve => silent.close(resolve));
        }
    });

    it('calls back once only', async () => {
        let calls = 0;
        await new Promise(resolve => {
            maro.probeCertificate(IP, maroServer.port, pki.ca, () => {
                calls++;
                setTimeout(resolve, 200);
            });
        });
        assert.strictEqual(calls, 1);
    });

    it('is an mdns module whose watchdog outlasts the probe', () => {
        assert.deepStrictEqual(maro.type, ['mdns']);
        assert.ok(maro.timeout > 2000);
    });
});
