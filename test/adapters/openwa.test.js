'use strict';

const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');

const mod = require(path.join('..', '..', 'build', 'lib', 'adapters', 'openwa.js'));

const IP = '127.0.0.1';

function freshOptions(existingInstances = []) {
    return {
        newInstances: [],
        existingInstances,
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

// Captured with `curl -s http://<server>:2785/api/health/ready` (no API key) from OpenWA v0.36.0, systemd install
const OPENWA_READY = {
    status: 'ok',
    details: { mainDatabase: { status: 'up' }, dataDatabase: { status: 'up' } },
};
// what an unrelated service with a generic health check could answer
const OTHER_READY = { status: 'ok', timestamp: '2026-12-17T12:00:00.000Z' };

let answer = OPENWA_READY;
let server;

function detect(options) {
    return new Promise(resolve => mod.detect(IP, { _addr: IP }, options, (err, found) => resolve({ err, found })));
}

describe('openwa detection', function () {
    this.timeout(5000);

    before(done => {
        server = http.createServer((req, res) => {
            if (req.url === '/api/health/ready') {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(answer));
            } else {
                res.writeHead(404);
                res.end();
            }
        });
        // the module probes the fixed OpenWA port
        server.listen(2785, IP, done);
    });

    after(done => server.close(done));

    it('proposes an instance with the server URL, asks only for the session and points to the API key', async () => {
        answer = OPENWA_READY;
        const options = freshOptions();
        const { found } = await detect(options);
        assert.strictEqual(found, true);
        assert.strictEqual(options.newInstances.length, 1);
        const p = options.newInstances[0];
        assert.strictEqual(p._id, 'system.adapter.openwa.0');
        assert.deepStrictEqual(p.native, { serverIp: 'http://127.0.0.1:2785' });
        assert.deepStrictEqual(p.comment.add, ['OpenWA', IP]);
        // apiToken is encrypted in openwa - the dialog must not write it to native in plain text
        assert.deepStrictEqual(
            p.comment.inputs.map(i => i.name),
            ['native.sessionID'],
        );
        assert.match(p.comment.text, /API key/);
    });

    it('skips a server that already has an instance', async () => {
        answer = OPENWA_READY;
        const options = freshOptions([
            {
                _id: 'system.adapter.openwa.0',
                common: { name: 'openwa' },
                native: { serverIp: 'http://127.0.0.1:2785' },
            },
        ]);
        const { found } = await detect(options);
        assert.strictEqual(found, false);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('does not propose for another service with a generic health answer', async () => {
        answer = OTHER_READY;
        const options = freshOptions();
        const { found } = await detect(options);
        assert.strictEqual(found, false);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('accepts the parsed answer only from OpenWA', () => {
        assert.strictEqual(mod.isOpenWaReady(OPENWA_READY), true);
        assert.strictEqual(mod.isOpenWaReady(OTHER_READY), false);
        assert.strictEqual(mod.isOpenWaReady({ status: 'error', details: OPENWA_READY.details }), false);
        assert.strictEqual(mod.isOpenWaReady(null), false);
    });
});
