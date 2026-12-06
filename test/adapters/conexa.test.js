'use strict';

const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const tls = require('node:tls');
const path = require('node:path');

const conexa = require(path.join('..', '..', 'build', 'lib', 'adapters', 'conexa.js'));

function freshOptions() {
    return {
        newInstances: [],
        existingInstances: [],
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

function certificateSocket(subject) {
    const socket = Object.create(tls.TLSSocket.prototype);
    socket.getPeerCertificate = () => ({ subject });
    return socket;
}

function mockResponse(statusCode, challenge, subject) {
    return {
        statusCode,
        headers: { 'www-authenticate': challenge },
        socket: certificateSocket(subject),
        resume: () => {},
    };
}

function mockHttpsGet(response) {
    const originalGet = https.get;
    let requestOptions;
    https.get = (options, callback) => {
        requestOptions = options;
        const request = new EventEmitter();
        request.destroy = () => request.emit('error', new Error('request destroyed'));
        process.nextTick(() => callback(response));
        return request;
    };
    return {
        requestOptions: () => requestOptions,
        restore: () => {
            https.get = originalGet;
        },
    };
}

function detect(options) {
    return new Promise(resolve => {
        conexa.detect('192.0.2.10', { _addr: '192.0.2.10' }, options, (error, found, address) =>
            resolve({ error, found, address }),
        );
    });
}

describe('CONEXA discovery', () => {
    it('probes the M2M endpoint and proposes an instance with credential prompts', async () => {
        const response = mockResponse(401, 'Digest realm="conexa-123456"', { O: 'SMGW', OU: 'THE' });
        const probe = mockHttpsGet(response);
        const options = freshOptions();

        try {
            const result = await detect(options);

            assert.strictEqual(result.error, null);
            assert.strictEqual(result.found, true);
            assert.strictEqual(result.address, '192.0.2.10');
            assert.deepStrictEqual(probe.requestOptions(), {
                hostname: '192.0.2.10',
                port: 443,
                path: '/smgw/m2m/',
                method: 'GET',
                rejectUnauthorized: false,
            });
            assert.strictEqual(options.newInstances.length, 1);
            assert.deepStrictEqual(options.newInstances[0].native, {
                useIpv6: false,
                ipV4: '192.0.2.10',
            });
            assert.deepStrictEqual(options.newInstances[0].comment.inputs, [
                { name: 'native.username', def: '', type: 'text', title: 'M2M username' },
                { name: 'native.password', def: '', type: 'password', title: 'M2M password' },
            ]);
        } finally {
            probe.restore();
        }
    });

    it('ignores a server without the CONEXA Digest realm', async () => {
        const probe = mockHttpsGet(mockResponse(401, 'Digest realm="other-device"', { O: 'SMGW', OU: 'THE' }));
        const options = freshOptions();

        try {
            const result = await detect(options);

            assert.strictEqual(result.found, false);
            assert.strictEqual(options.newInstances.length, 0);
        } finally {
            probe.restore();
        }
    });

    it('ignores a server without the expected TLS certificate subject', async () => {
        const probe = mockHttpsGet(mockResponse(401, 'Digest realm="conexa-123456"', { O: 'Other', OU: 'THE' }));
        const options = freshOptions();

        try {
            const result = await detect(options);

            assert.strictEqual(result.found, false);
            assert.strictEqual(options.newInstances.length, 0);
        } finally {
            probe.restore();
        }
    });

    it('does not propose an already configured gateway', async () => {
        const probe = mockHttpsGet(mockResponse(401, 'Digest realm="conexa-123456"', { O: 'SMGW', OU: 'THE' }));
        const options = freshOptions();
        options.existingInstances.push({
            _id: 'system.adapter.conexa.0',
            common: { name: 'conexa' },
            native: { ipV4: '192.0.2.10' },
        });

        try {
            const result = await detect(options);

            assert.strictEqual(result.found, false);
            assert.strictEqual(options.newInstances.length, 0);
        } finally {
            probe.restore();
        }
    });
});
