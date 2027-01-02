'use strict';

/**
 * Tests for the Lupusec detection module. The names of the settings are those of the adapter
 * (schmupu/ioBroker.lupusec, io-package.json of 2.0.8): `alarm_hostname`, and `alarm_password`
 * in `encryptedNative`. The HTTP probe is replaced by a stub.
 */

const assert = require('node:assert');
const path = require('node:path');

const lupusec = require(path.join('..', '..', 'build', 'lib', 'adapters', 'lupusec.js'));
const tools = require(path.join('..', '..', 'build', 'lib', 'tools.js'));

const IP = '192.0.2.10';
const ANSWER = JSON.stringify({ result: 1, message: '{WEB_MSG_SUBMIT_SUCCESS}' });
const originalHttpGet = tools.httpGet;

function detect(existing = [], language = 'en') {
    const options = {
        newInstances: [],
        existingInstances: existing.map(native => ({
            _id: 'system.adapter.lupusec.0',
            common: { name: 'lupusec' },
            native,
        })),
        enums: null,
        language,
        log: { debug() {}, info() {}, warn() {}, error() {} },
    };
    return new Promise(resolve =>
        lupusec.detect(IP, { _addr: IP, _name: 'alarm.local' }, options, () => resolve(options.newInstances)),
    );
}

describe('lupusec', () => {
    beforeEach(() => {
        tools.httpGet = (url, callback) => {
            assert.strictEqual(url, `http://${IP}/action/logout`);
            setImmediate(callback, null, ANSWER);
        };
    });

    afterEach(() => {
        tools.httpGet = originalHttpGet;
    });

    it('proposes an instance with the address where the adapter reads it', async () => {
        const [instance, ...others] = await detect();
        assert.strictEqual(others.length, 0);
        assert.deepStrictEqual(instance.native, { alarm_hostname: IP, alarm_https: false });
        assert.ok(Array.isArray(instance.comment.add));
    });

    it('asks for the user, but never for the password the adapter keeps encrypted', async () => {
        const [instance] = await detect([], 'de');
        const [user, hint, ...others] = instance.comment.inputs;
        assert.strictEqual(others.length, 0);
        assert.strictEqual(user.name, 'native.alarm_user');
        assert.strictEqual(user.title, 'Lupusec-Benutzername');
        assert.strictEqual(hint.type, 'comment');
        assert.strictEqual(hint.name, undefined);
        assert.ok(hint.def.includes('Instanzeinstellungen'), hint.def);
    });

    it('recognises a configured instance', async () => {
        for (const native of [
            { alarm_hostname: IP },
            { alarm_hostname: `${IP}:80` },
            { alarm_hostname: 'alarm.local' },
            { alarm_host: IP },
        ]) {
            assert.deepStrictEqual(await detect([native]), [], JSON.stringify(native));
        }
        assert.strictEqual((await detect([{ alarm_hostname: '192.0.2.99' }])).length, 1);
    });
});
