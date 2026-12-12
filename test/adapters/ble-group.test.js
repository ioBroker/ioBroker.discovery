'use strict';

/**
 * Tests for the detection modules of type `ble`.
 *
 * Where a device was in reach, its advertisement is the one the BLE method heard (the XDZN battery,
 * the WT901BLE68, the Shelly BLU device with BTHome and the devices that must not be claimed:
 * Victron, Mopeka, Shelly Plus). The others are built after the code the modules cite: the HomeKit
 * layout of hap-controller, the Matter example of matter.js, the frames the plugins of the ble
 * adapter parse.
 */

const assert = require('node:assert');
const path = require('node:path');

const build = (...parts) => path.join(__dirname, '..', '..', 'build', 'lib', ...parts);
const ble = require(build('ble.js'));
const modules = {
    ble: require(build('adapters', 'ble.js')),
    easee: require(build('adapters', 'easee.js')),
    homekit: require(build('adapters', 'homekit-controller.js')),
    matter: require(build('adapters', 'matter.js')),
    nubert: require(build('adapters', 'nubert-sub.js')),
    wattcycle: require(build('adapters', 'wattcycle.js')),
    witmotion: require(build('adapters', 'witmotion.js')),
};

function freshOptions(existingInstances = []) {
    return {
        newInstances: [],
        existingInstances,
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

function device(raw) {
    return { ...ble.bleDevice(ble.toAdvertisement(raw)), _type: 'ble', _source: 'ble' };
}

function detect(module, dev, options) {
    return new Promise(resolve => {
        module.detect(dev._addr, dev, options, (err, found, addr) => resolve({ err, found, addr }));
    });
}

// --- heard by the BLE method -------------------------------------------------------------------

const battery = raw =>
    device({
        address: 'c0:d6:3c:51:d4:72',
        addressType: 'random',
        connectable: true,
        manufacturerData: 'c0d63c51d472ff',
        localName: 'XDZN_001_D472',
        ...raw,
    });
const witmotionSensor = device({
    address: 'c0:49:52:16:77:93',
    addressType: 'random',
    connectable: true,
    localName: 'WT901BLE68',
    serviceUuids: ['0000ffe500001000800000805f9a34fb'],
});
const shellyBluBtHome = device({
    address: '08:b9:5f:d1:dd:7b',
    addressType: 'public',
    connectable: true,
    localName: 'SBWS-90CM',
    manufacturerData: 'a90b0101000b0b000a7bddd15fb908',
    serviceData: [{ uuid: 'fcd2', data: '40003705a84e182001440000440000460a5e8c6e' }],
});
const notOurs = [
    // Victron Cerbo GX, SmartShunt
    device({
        address: '42:2e:83:7e:27:f0',
        localName: 'VitaNova Cerbo',
        manufacturerData: 'e102100012c0',
        serviceUuids: ['cd54c012880b425bb16781ed6a15e913'],
    }),
    device({
        address: 'f7:7f:4c:e1:65:42',
        localName: 'VitaNova SmartShunt',
        manufacturerData: 'e10202d8f48b0299c9d2431e014a3b35316d6899228e9ea1',
    }),
    // Mopeka Pro Check
    device({ address: 'd7:ae:2d:0a:6e:5a', manufacturerData: '5900035e33fa800a6e5a2001', serviceUuids: ['fee5'] }),
    // Shelly Plus RGBW PM and Shelly BLU Gateway, both on WiFi
    device({
        address: '94:51:dc:0a:a2:3a',
        localName: 'ShellyPlusRGBWPM-9451DC0AA238',
        manufacturerData: 'a90b0107000b09100a38a20adc5194',
    }),
    device({
        address: 'b0:b2:1c:fb:85:ee',
        localName: 'ShellyBluGw-B0B21CFB85EC',
        manufacturerData: 'a90b0107000b08180aec85fb1cb2b0',
    }),
    // Google Fast Pair
    device({ address: '03:d7:5e:7f:d5:00', serviceData: [{ uuid: 'fef3', data: '4a17235548504b113a51219bf2722182' }] }),
];

// --- built after the cited code ----------------------------------------------------------------

/** MiBeacon frame: frame control (version 2, flags), product id 0x0098, counter, MAC, event */
function xiaomi(flags) {
    const frame = Buffer.alloc(5);
    frame.writeUInt16LE((2 << 12) | flags, 0);
    frame.writeUInt16LE(0x0098, 2);
    frame[4] = 7;
    return device({
        address: 'c4:7c:8d:6a:11:22',
        serviceData: [{ uuid: 'fe95', data: `${frame.toString('hex')}2211 6a8d7cc4 0d10 0104 e100`.replace(/ /g, '') }],
    });
}
const XIAOMI_MAC = 1 << 4;
const XIAOMI_EVENT = 1 << 6;

const ruuviFormat5 = device({
    address: 'e8:1a:2b:3c:4d:5e',
    manufacturerData: `9904 05 12fc 5394 c37c 0004 fffc 040c ac36 42 00cd cbb8334c884f`.replace(/ /g, ''),
});
/** Eddystone URL frame: type 0x10, tx power, scheme https://, then `ruu.vi/#` and the data in base64 */
function ruuviEddystone(data) {
    const url = Buffer.concat([
        Buffer.from([0x10, 0xf9, 0x03]),
        Buffer.from(`ruu.vi/#${Buffer.from(data).toString('base64').replace(/=+$/, '')}`),
    ]);
    return device({ address: 'e8:1a:2b:3c:4d:60', serviceData: [{ uuid: 'feaa', data: url.toString('hex') }] });
}

/** HomeKit over BLE: CoID, TY, AIL, SF, device id (6), ACID, GSN, CN, CV */
function homekit(statusFlags, { name = 'Eve Door 6A1F', type = 0x06, version = 0x02 } = {}) {
    const data = Buffer.from([
        0x4c,
        0x00,
        type,
        0x31,
        statusFlags,
        1,
        2,
        3,
        4,
        5,
        6,
        0x0a,
        0x00,
        0x05,
        0x00,
        0x01,
        version,
    ]);
    return device({ address: 'd0:11:22:33:44:55', localName: name, manufacturerData: data.toString('hex') });
}

// the example in packages/nodejs-ble/src/NobleBleClient.ts:167 of matter.js
const matterDevice = device({
    address: 'f0:11:22:33:44:66',
    connectable: true,
    localName: 'MATTER-3840',
    serviceData: [{ uuid: 'fff6', data: Buffer.from([0, 0, 15, 241, 255, 1, 128, 0]).toString('hex') }],
    serviceUuids: ['fff6'],
});

const easeeCharger = device({
    address: 'e0:11:22:33:44:77',
    localName: 'EH123456',
    serviceUuids: ['be312306-9797-2ebc-c947-08eff95544bc'],
});

const subwoofer = device({ address: 'e4:11:22:33:44:88', localName: 'nuPro X-Sub' });

describe('ble detection modules', () => {
    describe('nothing is claimed that is not meant', () => {
        for (const [name, module] of Object.entries(modules)) {
            it(`${name} leaves Victron, Mopeka, Shelly on WiFi and Fast Pair alone`, async () => {
                const options = freshOptions();
                for (const dev of notOurs) {
                    const { found } = await detect(module, dev, options);
                    assert.strictEqual(found, false, `${dev._name} claimed`);
                }
                assert.deepStrictEqual(options.newInstances, []);
            });
        }
    });

    describe('ble', () => {
        it('proposes the BTHome plugin for a Shelly BLU device', async () => {
            const options = freshOptions();
            const { found, addr } = await detect(modules.ble, shellyBluBtHome, options);
            assert.strictEqual(found, true);
            assert.strictEqual(addr, '08:b9:5f:d1:dd:7b');
            assert.strictEqual(options.newInstances.length, 1);
            const [instance] = options.newInstances;
            assert.strictEqual(instance._id, 'system.adapter.ble.0');
            assert.deepStrictEqual(instance.native, { plugins: 'bthome' });
            assert.deepStrictEqual(instance.comment.add, ['SBWS-90CM (08:b9:5f:d1:dd:7b)']);
            assert.match(instance.comment.text, /allowNewDevices/);
        });

        it('refuses encrypted BTHome and BTHome v1', async () => {
            const options = freshOptions();
            const encrypted = device({ address: '08:b9:5f:00:00:01', serviceData: [{ uuid: 'fcd2', data: '4100' }] });
            const v1 = device({ address: '08:b9:5f:00:00:02', serviceData: [{ uuid: 'fcd2', data: '2000' }] });
            assert.strictEqual((await detect(modules.ble, encrypted, options)).found, false);
            assert.strictEqual((await detect(modules.ble, v1, options)).found, false);
        });

        it('proposes the xiaomi plugin only for unencrypted frames that carry an event', async () => {
            let options = freshOptions();
            assert.strictEqual((await detect(modules.ble, xiaomi(XIAOMI_MAC | XIAOMI_EVENT), options)).found, true);
            assert.strictEqual(options.newInstances[0].native.plugins, 'xiaomi');

            options = freshOptions();
            for (const flags of [
                XIAOMI_MAC,
                XIAOMI_MAC | XIAOMI_EVENT | (1 << 3),
                XIAOMI_MAC | XIAOMI_EVENT | (1 << 9),
            ]) {
                assert.strictEqual(
                    (await detect(modules.ble, xiaomi(flags), options)).found,
                    false,
                    flags.toString(16),
                );
            }
        });

        it('proposes ruuvi-tag and all services for data format 5', async () => {
            const options = freshOptions();
            assert.strictEqual((await detect(modules.ble, ruuviFormat5, options)).found, true);
            assert.deepStrictEqual(options.newInstances[0].native, { plugins: 'ruuvi-tag', services: '*' });
        });

        it('proposes ruuvi-tag for data format 4 in an Eddystone URL, and not for other URLs', async () => {
            const options = freshOptions();
            assert.strictEqual(
                (await detect(modules.ble, ruuviEddystone([4, 0x40, 0x20, 0x36, 0xa4, 0x00, 0x2a]), options)).found,
                true,
            );
            assert.deepStrictEqual(options.newInstances[0].native, { plugins: 'ruuvi-tag' });

            const other = freshOptions();
            assert.strictEqual((await detect(modules.ble, ruuviEddystone([9, 1, 2, 3, 4, 5]), other)).found, false);
            // too short for the parser of the plugin, which reads the pressure from bytes 4 and 5
            assert.strictEqual((await detect(modules.ble, ruuviEddystone([4, 1, 2, 3, 4]), other)).found, false);
        });

        it('lists further devices in the same proposal and adds their plugins', async () => {
            const options = freshOptions();
            await detect(modules.ble, shellyBluBtHome, options);
            assert.strictEqual(
                (
                    await detect(
                        modules.ble,
                        device({ address: '08:b9:5f:00:00:03', serviceData: [{ uuid: 'fcd2', data: '44' }] }),
                        options,
                    )
                ).found,
                true,
                'a device listed in the proposal is claimed, so that the device tree names the adapter',
            );
            await detect(modules.ble, xiaomi(XIAOMI_EVENT), options);
            assert.strictEqual(options.newInstances.length, 1);
            assert.strictEqual(options.newInstances[0].native.plugins, 'bthome, xiaomi');
            assert.deepStrictEqual(options.newInstances[0].comment.add, [
                'SBWS-90CM (08:b9:5f:d1:dd:7b)',
                'BTHome device (08:b9:5f:00:00:03)',
                'Xiaomi sensor (c4:7c:8d:6a:11:22)',
            ]);
        });

        it('leaves an instance alone that has the plugin, in pluginList or in plugins', async () => {
            for (const native of [{ pluginList: ['bthome'], plugins: '' }, { plugins: 'Xiaomi, BTHome' }]) {
                const options = freshOptions([{ _id: 'system.adapter.ble.0', common: { name: 'ble' }, native }]);
                assert.strictEqual((await detect(modules.ble, shellyBluBtHome, options)).found, false);
                assert.deepStrictEqual(options.newInstances, []);
            }
        });

        it('switches the plugin on in a configured instance without touching the original', async () => {
            const existing = {
                _id: 'system.adapter.ble.0',
                common: { name: 'ble' },
                native: { pluginList: ['xiaomi'], plugins: '' },
            };
            const options = freshOptions([existing]);
            assert.strictEqual((await detect(modules.ble, ruuviFormat5, options)).found, true);
            const [extension] = options.newInstances;
            assert.strictEqual(extension._existing, true);
            assert.deepStrictEqual(extension.native.pluginList, ['ruuvi-tag', 'xiaomi']);
            assert.strictEqual(extension.native.services, '*');
            assert.deepStrictEqual(extension.comment.extended, ['RuuviTag (e8:1a:2b:3c:4d:5e)']);
            assert.deepStrictEqual(existing.native, { pluginList: ['xiaomi'], plugins: '' });
        });
    });

    describe('wattcycle', () => {
        it('proposes the battery with the entry the adapter writes itself', async () => {
            const options = freshOptions();
            assert.strictEqual((await detect(modules.wattcycle, battery(), options)).found, true);
            assert.deepStrictEqual(options.newInstances[0].native, {
                batteries: [{ mac: 'c0:d6:3c:51:d4:72', name: 'XDZN_001_D472', enabled: true, includeInTotals: true }],
            });
        });

        it('reads through ble-gateway where there is one, and adds further batteries to the proposal', async () => {
            const options = freshOptions([
                { _id: 'system.adapter.ble-gateway.0', common: { name: 'ble-gateway' }, native: {} },
            ]);
            await detect(modules.wattcycle, battery(), options);
            await detect(modules.wattcycle, battery({ address: 'c0:d6:3c:58:19:23', localName: 'wc-2' }), options);
            assert.strictEqual(options.newInstances.length, 1);
            const { native } = options.newInstances[0];
            assert.strictEqual(native.source, 'gateway');
            assert.strictEqual(native.gatewayInstance, 'ble-gateway.0');
            assert.deepStrictEqual(
                native.batteries.map(entry => entry.mac),
                ['c0:d6:3c:51:d4:72', 'c0:d6:3c:58:19:23'],
            );
        });

        it('leaves a battery alone that an instance has, and ignores other names', async () => {
            const options = freshOptions([
                {
                    _id: 'system.adapter.wattcycle.0',
                    common: { name: 'wattcycle' },
                    native: { batteries: [{ mac: 'C0:D6:3C:51:D4:72', name: 'Keller' }] },
                },
            ]);
            assert.strictEqual((await detect(modules.wattcycle, battery(), options)).found, false);
            assert.strictEqual(
                (
                    await detect(
                        modules.wattcycle,
                        battery({ address: 'c0:d6:3c:00:00:01', localName: 'BMS_XDZN' }),
                        options,
                    )
                ).found,
                false,
            );
            assert.deepStrictEqual(options.newInstances, []);
        });
    });

    describe('homekit-controller', () => {
        it('proposes Bluetooth discovery for an accessory that is not paired', async () => {
            const options = freshOptions();
            assert.strictEqual((await detect(modules.homekit, homekit(0x01), options)).found, true);
            assert.deepStrictEqual(options.newInstances[0].native, { discoverBle: true });
            assert.deepStrictEqual(options.newInstances[0].comment.add, ['Eve Door 6A1F (d0:11:22:33:44:55)']);
        });

        it('ignores paired accessories, other Apple frames and frames without a name', async () => {
            const options = freshOptions();
            for (const dev of [
                homekit(0x00),
                homekit(0x01, { type: 0x11 }),
                homekit(0x01, { version: 0x01 }),
                homekit(0x01, { name: '' }),
            ]) {
                assert.strictEqual((await detect(modules.homekit, dev, options)).found, false);
            }
        });

        it('switches Bluetooth on in an instance that has it off, and leaves one alone that has it on', async () => {
            const off = freshOptions([
                {
                    _id: 'system.adapter.homekit-controller.0',
                    common: { name: 'homekit-controller' },
                    native: { discoverBle: false },
                },
            ]);
            assert.strictEqual((await detect(modules.homekit, homekit(0x01), off)).found, true);
            assert.strictEqual(off.newInstances[0].native.discoverBle, true);

            const on = freshOptions([
                {
                    _id: 'system.adapter.homekit-controller.0',
                    common: { name: 'homekit-controller' },
                    native: { discoverBle: true },
                },
            ]);
            assert.strictEqual((await detect(modules.homekit, homekit(0x01), on)).found, false);
        });
    });

    describe('matter', () => {
        it('proposes the controller for a device waiting to be commissioned over Bluetooth', async () => {
            const options = freshOptions();
            assert.strictEqual((await detect(modules.matter, matterDevice, options)).found, true);
            const [instance] = options.newInstances;
            assert.strictEqual(instance._id, 'system.adapter.matter.0');
            assert.deepStrictEqual(instance.comment.add, ['MATTER-3840 (f0:11:22:33:44:66)']);
            assert.match(instance.comment.text, /Bluetooth in the controller settings/);

            // a second one joins the proposal and is claimed as well
            const second = device({
                address: 'f0:11:22:33:44:69',
                serviceData: [{ uuid: 'fff6', data: '00000ff1ff018000' }],
            });
            assert.strictEqual((await detect(modules.matter, second, options)).found, true);
            assert.strictEqual(options.newInstances.length, 1);
            assert.deepStrictEqual(instance.comment.add, [
                'MATTER-3840 (f0:11:22:33:44:66)',
                'Matter device (Bluetooth) (f0:11:22:33:44:69)',
            ]);
        });

        it('ignores service data of another length and devices that take no connection', async () => {
            const options = freshOptions();
            const short = device({ address: 'f0:11:22:33:44:67', serviceData: [{ uuid: 'fff6', data: '0000' }] });
            const silent = device({
                address: 'f0:11:22:33:44:68',
                connectable: false,
                serviceData: [{ uuid: 'fff6', data: '00000ff1ff018000' }],
            });
            assert.strictEqual((await detect(modules.matter, short, options)).found, false);
            assert.strictEqual((await detect(modules.matter, silent, options)).found, false);
        });
    });

    describe('easee', () => {
        it('proposes Bluetooth mode with the charger, the PIN left to the user', async () => {
            const options = freshOptions();
            assert.strictEqual((await detect(modules.easee, easeeCharger, options)).found, true);
            assert.deepStrictEqual(options.newInstances[0].native, {
                connectionMode: 'bluetooth',
                bluetoothChargerList: [{ serialNumber: 'EH123456', pin: '', name: 'EH123456' }],
            });
        });

        it('knows a charger by its company id as well', async () => {
            const options = freshOptions();
            const byCompany = device({ address: 'e0:11:22:33:44:78', manufacturerData: '2e0c0102' });
            assert.strictEqual((await detect(modules.easee, byCompany, options)).found, true);
            assert.deepStrictEqual(options.newInstances[0].native.bluetoothChargerList, []);
        });

        it('leaves the chargers to an instance in cloud mode', async () => {
            const options = freshOptions([
                { _id: 'system.adapter.easee.0', common: { name: 'easee' }, native: { connectionMode: 'cloud' } },
            ]);
            assert.strictEqual((await detect(modules.easee, easeeCharger, options)).found, false);
        });
    });

    describe('nubert-sub', () => {
        it('proposes an instance per subwoofer, the MAC in upper case', async () => {
            const options = freshOptions();
            assert.strictEqual((await detect(modules.nubert, subwoofer, options)).found, true);
            assert.strictEqual(
                (
                    await detect(
                        modules.nubert,
                        device({ address: 'e4:11:22:33:44:89', localName: 'Nubert X-Sub' }),
                        options,
                    )
                ).found,
                true,
            );
            assert.deepStrictEqual(
                options.newInstances.map(instance => [instance._id, instance.native.mac]),
                [
                    ['system.adapter.nubert-sub.0', 'E4:11:22:33:44:88'],
                    ['system.adapter.nubert-sub.1', 'E4:11:22:33:44:89'],
                ],
            );
        });

        it('fills an instance without subwoofer and leaves a known one alone', async () => {
            const empty = { _id: 'system.adapter.nubert-sub.0', common: { name: 'nubert-sub' }, native: { mac: '' } };
            const options = freshOptions([empty]);
            assert.strictEqual((await detect(modules.nubert, subwoofer, options)).found, true);
            assert.strictEqual(options.newInstances[0]._existing, true);
            assert.strictEqual(options.newInstances[0].native.mac, 'E4:11:22:33:44:88');
            assert.strictEqual(empty.native.mac, '');

            const known = freshOptions([
                {
                    _id: 'system.adapter.nubert-sub.0',
                    common: { name: 'nubert-sub' },
                    native: { mac: 'e4:11:22:33:44:88' },
                },
            ]);
            assert.strictEqual((await detect(modules.nubert, subwoofer, known)).found, false);
        });
    });

    describe('witmotion', () => {
        it('proposes one instance for the sensors, the port left to the user', async () => {
            const options = freshOptions();
            assert.strictEqual((await detect(modules.witmotion, witmotionSensor, options)).found, true);
            assert.strictEqual(
                (
                    await detect(
                        modules.witmotion,
                        device({ address: 'c0:49:52:16:77:94', localName: 'WT901BLE69' }),
                        options,
                    )
                ).found,
                true,
            );
            const [instance] = options.newInstances;
            assert.deepStrictEqual(instance.native, {});
            assert.deepStrictEqual(instance.comment.add, [
                'WT901BLE68 (c0:49:52:16:77:93)',
                'WT901BLE69 (c0:49:52:16:77:94)',
            ]);
            assert.match(instance.comment.text, /USB/);
        });

        it('proposes nothing when an instance exists, and nothing for other names', async () => {
            const options = freshOptions([
                { _id: 'system.adapter.witmotion.0', common: { name: 'witmotion' }, native: {} },
            ]);
            assert.strictEqual((await detect(modules.witmotion, witmotionSensor, options)).found, false);
            const other = freshOptions();
            assert.strictEqual(
                (await detect(modules.witmotion, device({ address: 'c0:49:52:16:77:95', localName: 'SWT-3' }), other))
                    .found,
                false,
            );
        });
    });
});
