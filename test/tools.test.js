'use strict';

/**
 * Tests for the shared helpers in lib/tools.
 *
 * The focus is httpGet's options form, which was added so that a probe can reach a device
 * with a self-signed certificate. The plain-number form has about forty callers, so the
 * first test here is the one that guards it against regressing.
 */

const assert = require('node:assert');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const path = require('node:path');

const tools = require(path.join('..', 'build', 'lib', 'tools.js'));
const selfsigned = require('./selfsigned.fixture');

function servePlain(port, body) {
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(body);
        });
        server.on('error', reject);
        server.listen(port, '127.0.0.1', () => resolve(server));
    });
}

function serveTls(port, body) {
    return new Promise((resolve, reject) => {
        const server = https.createServer({ key: selfsigned.key, cert: selfsigned.cert }, (req, res) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(body);
        });
        server.on('error', reject);
        server.listen(port, '127.0.0.1', () => resolve(server));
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

function get(link, second) {
    return new Promise(resolve => {
        tools.httpGet(link, second, (err, data) => resolve({ err, data }));
    });
}

describe('tools.httpGet', () => {
    const PORT = 8099;
    const BODY = '{"hello":"world"}';

    it('keeps working with a plain timeout - the form every caller uses', async function () {
        this.timeout(5000);
        if (!(await portUsable(PORT))) {
            return this.skip();
        }
        const server = await servePlain(PORT, BODY);

        try {
            const { err, data } = await get(`http://127.0.0.1:${PORT}/`, 1000);

            assert.strictEqual(err, null);
            assert.strictEqual(data, BODY);
        } finally {
            await close(server);
        }
    });

    it('takes the timeout out of an options object just the same', async function () {
        this.timeout(5000);
        if (!(await portUsable(PORT))) {
            return this.skip();
        }
        const server = await servePlain(PORT, BODY);

        try {
            const { err, data } = await get(`http://127.0.0.1:${PORT}/`, { timeout: 1000 });

            assert.strictEqual(err, null);
            assert.strictEqual(data, BODY);
        } finally {
            await close(server);
        }
    });

    it('refuses an untrusted certificate by default', async function () {
        this.timeout(5000);
        if (!(await portUsable(PORT))) {
            return this.skip();
        }
        const server = await serveTls(PORT, BODY);

        try {
            const { err, data } = await get(`https://127.0.0.1:${PORT}/`, { timeout: 1000 });

            // the certificate is self-signed, so the request must not silently succeed
            assert.ok(err, 'expected a certificate error');
            assert.strictEqual(data, null);
        } finally {
            await close(server);
        }
    });

    it('reaches the device when the certificate check is switched off', async function () {
        this.timeout(5000);
        if (!(await portUsable(PORT))) {
            return this.skip();
        }
        const server = await serveTls(PORT, BODY);

        try {
            const { err, data } = await get(`https://127.0.0.1:${PORT}/`, {
                timeout: 1000,
                rejectUnauthorized: false,
            });

            assert.strictEqual(err, null);
            assert.strictEqual(data, BODY);
        } finally {
            await close(server);
        }
    });

    it('still returns a promise when no callback is given', async function () {
        this.timeout(5000);
        if (!(await portUsable(PORT))) {
            return this.skip();
        }
        const server = await servePlain(PORT, BODY);

        try {
            assert.strictEqual(await tools.httpGet(`http://127.0.0.1:${PORT}/`, 1000), BODY);
        } finally {
            await close(server);
        }
    });
});

describe('tools.joinMulticastGroup', () => {
    const os = require('node:os');
    const dgram = require('node:dgram');
    const group = '239.12.255.254';
    const toolsPath = require.resolve(path.join('..', 'build', 'lib', 'tools.js'));
    const original = os.networkInterfaces;

    /** Load the module with other addresses, it only asks for them once */
    function load(addresses) {
        os.networkInterfaces = () =>
            Object.fromEntries(
                Object.entries(addresses).map(([name, ips]) => [
                    name,
                    ips.map(address => ({ address, family: 'IPv4', internal: false })),
                ]),
            );
        delete require.cache[toolsPath];
        const module = require(toolsPath);
        module.getIP4addresses();
        return module;
    }

    afterEach(() => {
        os.networkInterfaces = original;
        delete require.cache[toolsPath];
    });

    /** Behaves like the system: it knows the group per interface */
    function createSocket(addresses, broken = []) {
        const joined = new Set();
        return {
            joined,
            addMembership(_group, ip) {
                const name = Object.keys(addresses).find(item => addresses[item].includes(ip));
                if (broken.includes(name)) {
                    throw Object.assign(new Error('addMembership ENODEV'), { code: 'ENODEV' });
                }
                if (joined.has(name)) {
                    throw Object.assign(new Error('addMembership EADDRINUSE'), { code: 'EADDRINUSE' });
                }
                joined.add(name);
            },
        };
    }

    it('is quiet if an interface has several addresses, like the master of a redundant pair', () => {
        const addresses = { ens3: ['192.168.1.12', '192.168.1.10'], ens4: ['10.99.0.2'] };
        const socket = createSocket(addresses);
        const errors = [];
        assert.strictEqual(
            load(addresses).joinMulticastGroup(socket, group, (dev, e) => errors.push([dev.ip, e.message])),
            2,
        );
        assert.deepStrictEqual([...socket.joined], ['ens3', 'ens4']);
        assert.deepStrictEqual(errors, []);
    });

    it('reports an interface that does not work, and goes on with the others', () => {
        const addresses = { docker0: ['172.17.0.1'], eth0: ['192.168.1.5'] };
        const errors = [];
        const socket = createSocket(addresses, ['docker0']);
        const joined = load(addresses).joinMulticastGroup(socket, group, (dev, e) => errors.push([dev.name, e.message]));
        assert.strictEqual(joined, 1);
        assert.deepStrictEqual(errors, [['docker0', 'addMembership ENODEV']]);
    });

    it('does not throw with a real socket that has the group already', done => {
        const { address } = Object.values(original())
            .flat()
            .find(({ family, internal }) => family === 'IPv4' && !internal) || { address: '127.0.0.1' };
        const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        socket.bind(0, () => {
            // the same address twice is what two addresses of one interface are for the system
            const module = load({ eth0: [address, address] });
            const errors = [];
            assert.strictEqual(
                module.joinMulticastGroup(socket, group, (_dev, e) => errors.push(e.message)),
                1,
            );
            assert.deepStrictEqual(errors, []);
            // Linux and macOS, Windows
            assert.throws(() => socket.addMembership(group, address), /EADDRINUSE|EINVAL/);
            socket.close(done);
        });
    });
});
