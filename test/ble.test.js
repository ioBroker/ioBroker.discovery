'use strict';

/**
 * Tests for lib/ble.ts and the BLE method: what an advertisement becomes, which source the scan
 * takes, and that ble-gateway is asked for everything the detection modules look for.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const build = (...parts) => path.join(__dirname, '..', 'build', 'lib', ...parts);
const ble = require(build('ble.js'));
const method = require(build('methods', 'ble.js'));
const discoveryStates = require(build('discovery-states.js'));

describe('ble: advertisements', () => {
    it('shortens the UUIDs of the Bluetooth base and leaves all others alone', () => {
        assert.strictEqual(ble.normalizeUuid('0000FCD2-0000-1000-8000-00805F9B34FB'), 'fcd2');
        assert.strictEqual(ble.normalizeUuid('fcd2'), 'fcd2');
        assert.strictEqual(
            ble.normalizeUuid('be312306-9797-2ebc-c947-08eff95544bc'),
            'be31230697972ebcc94708eff95544bc',
        );
        // the WitMotion sensors advertise this one - one digit off the base, so not short
        assert.strictEqual(ble.normalizeUuid('0000ffe500001000800000805f9a34fb'), '0000ffe500001000800000805f9a34fb');
        assert.strictEqual(ble.normalizeUuid(undefined), '');
        assert.strictEqual(ble.normalizeUuid({}), '');
    });

    it('reads a packet of ble-gateway', () => {
        // the example of the README of ble-gateway
        const advertisement = ble.toAdvertisement({
            subscriptionId: 'discovery-0',
            address: 'AA:BB:CC:DD:EE:FF',
            addressType: 'public',
            rssi: -67,
            ts: 1717000000000,
            connectable: true,
            localName: 'Govee_1234',
            txPowerLevel: -59,
            serviceUuids: ['fff0'],
            manufacturerData: '4C000215',
            serviceData: [{ uuid: '0000FFF0-0000-1000-8000-00805F9B34FB', data: 'AB' }],
        });
        assert.deepStrictEqual(advertisement, {
            address: 'aa:bb:cc:dd:ee:ff',
            addressType: 'public',
            connectable: true,
            rssi: -67,
            localName: 'Govee_1234',
            manufacturerData: '4c000215',
            serviceData: [{ uuid: 'fff0', data: 'ab' }],
            serviceUuids: ['fff0'],
        });
    });

    it('drops what is not hex and what has no address', () => {
        assert.strictEqual(ble.toAdvertisement({ localName: 'x' }), null);
        assert.strictEqual(ble.toAdvertisement(null), null);
        const advertisement = ble.toAdvertisement({
            address: 'aa:bb:cc:dd:ee:ff',
            manufacturerData: 'xyz',
            serviceData: [{ uuid: 'fcd2', data: 'abc' }, { uuid: 'fe95', data: '' }, null],
            serviceUuids: ['FCD2', 'fcd2', 7],
        });
        assert.strictEqual(advertisement.manufacturerData, undefined);
        assert.deepStrictEqual(advertisement.serviceData, [{ uuid: 'fe95', data: '' }]);
        assert.deepStrictEqual(advertisement.serviceUuids, ['fcd2']);
    });

    it('merges the packets of one device, the later one winning per field', () => {
        const first = ble.toAdvertisement({
            address: 'aa:bb:cc:dd:ee:ff',
            connectable: true,
            rssi: -70,
            manufacturerData: '0100',
            serviceData: [{ uuid: 'fcd2', data: '40' }],
        });
        ble.mergeAdvertisement(
            first,
            ble.toAdvertisement({
                address: 'aa:bb:cc:dd:ee:ff',
                connectable: false,
                rssi: -60,
                localName: 'SBWS-90CM',
                serviceData: [
                    { uuid: 'fcd2', data: '44' },
                    { uuid: 'fe95', data: '00' },
                ],
                serviceUuids: ['fcd2'],
            }),
        );
        assert.deepStrictEqual(first, {
            address: 'aa:bb:cc:dd:ee:ff',
            connectable: true,
            rssi: -60,
            localName: 'SBWS-90CM',
            manufacturerData: '0100',
            serviceData: [
                { uuid: 'fcd2', data: '44' },
                { uuid: 'fe95', data: '00' },
            ],
            serviceUuids: ['fcd2'],
        });
    });

    it('gives every device a name, so that no reverse DNS lookup is tried on a MAC', () => {
        const advertisement = ble.toAdvertisement({ address: 'aa:bb:cc:dd:ee:ff' });
        assert.deepStrictEqual(ble.bleDevice(advertisement), {
            _addr: 'aa:bb:cc:dd:ee:ff',
            _name: 'aa:bb:cc:dd:ee:ff',
            _ble: advertisement,
        });
    });

    it('reads company id, service data and the MAC of a device', () => {
        const device = ble.bleDevice(
            ble.toAdvertisement({
                address: 'c0:d6:3c:51:d4:72',
                manufacturerData: 'e102100012c0',
                serviceData: [{ uuid: 'fcd2', data: '40' }],
                serviceUuids: ['fee5'],
            }),
        );
        assert.strictEqual(ble.companyId(device), 0x02e1);
        assert.deepStrictEqual(ble.serviceData(device, '0000fcd2-0000-1000-8000-00805f9b34fb'), Buffer.from([0x40]));
        assert.ok(ble.hasService(device, 'fcd2'));
        assert.ok(ble.hasService(device, 'fee5'));
        assert.ok(!ble.advertisesService(device, 'fcd2'));
        assert.strictEqual(ble.macAddress(device), 'C0:D6:3C:51:D4:72');
        assert.strictEqual(ble.macAddress({ _addr: '6e1f0c2b3a4d4e5f8a9b0c1d2e3f4a5b' }), '');
    });

    it('files the address of a Bluetooth device as a MAC in the device tree', () => {
        const rows = discoveryStates.deviceStateRows({ _addr: 'aa:bb:cc:dd:ee:ff', _type: 'ble' }, 0);
        assert.strictEqual(rows.find(row => row.key === 'address').role, 'info.mac');
        const ipRows = discoveryStates.deviceStateRows({ _addr: '192.168.1.2', _type: 'ip' }, 0);
        assert.strictEqual(ipRows.find(row => row.key === 'address').role, 'info.ip');
    });
});

describe('ble: the gateway subscriptions', () => {
    const adaptersDir = build('adapters');
    const bleModules = fs
        .readdirSync(adaptersDir)
        .filter(file => file.endsWith('.js'))
        .map(file => [file.replace(/\.js$/, ''), require(path.join(adaptersDir, file))])
        .filter(([, module]) => [].concat(module.type).includes('ble'));

    it('finds the detection modules of type ble', () => {
        assert.deepStrictEqual(bleModules.map(([name]) => name).sort(), [
            'ble',
            'easee',
            'homekit-controller',
            'matter',
            'nubert-sub',
            'wattcycle',
            'witmotion',
        ]);
    });

    for (const [name, module] of bleModules) {
        it(`asks ble-gateway for everything ${name} looks for`, () => {
            assert.ok(Array.isArray(module.gatewayFilters) && module.gatewayFilters.length, 'no gatewayFilters');
            for (const filter of module.gatewayFilters) {
                assert.ok(
                    ble.GATEWAY_FILTERS.some(entry => JSON.stringify(entry) === JSON.stringify(filter)),
                    `${JSON.stringify(filter)} is not in GATEWAY_FILTERS`,
                );
            }
        });
    }

    it('subscribes to nothing no module asked for', () => {
        const asked = bleModules.flatMap(([, module]) => module.gatewayFilters).map(filter => JSON.stringify(filter));
        for (const filter of ble.GATEWAY_FILTERS) {
            assert.ok(asked.includes(JSON.stringify(filter)), `${JSON.stringify(filter)} is asked by no module`);
        }
        // an empty filter would make the gateway forward everything and warn about it
        assert.ok(ble.GATEWAY_FILTERS.every(filter => Object.keys(filter).length));
    });
});

describe('ble: is the controller free?', () => {
    function adapterWith({ resources, alive = {} }) {
        return {
            namespace: 'discovery.0',
            supportsFeature: resources ? feature => feature === 'CONTROLLER_USED_RESOURCES' : undefined,
            getHostUsedResources: resources ? async type => (type === 'bluetooth' ? resources : []) : undefined,
            getForeignStatesAsync: async pattern => {
                const result = {};
                for (const [id, val] of Object.entries(alive)) {
                    const re = new RegExp(`^${pattern.replace(/\./g, '\\.').replace('*', '[^.]+')}$`);
                    if (re.test(id)) {
                        result[id] = { val };
                    }
                }
                return result;
            },
        };
    }

    it('reads the registry of js-controller 8: running instances on hci0 hold it', async () => {
        const adapter = adapterWith({
            resources: [
                { type: 'bluetooth', data: { hci: 'hci0' }, instance: 'ble.0', isBlocked: true },
                { type: 'bluetooth', data: { hci: 'hci1' }, instance: 'mopeka.0', isBlocked: true },
                { type: 'bluetooth', data: { hci: 'HCI0' }, instance: 'wattcycle.0', isBlocked: false },
                { type: 'bluetooth', data: { hci: 'hci0' }, instance: 'discovery.0', isBlocked: true },
            ],
        });
        assert.deepStrictEqual(await ble.controllerUsers(adapter, 'linux'), ['ble.0']);
        // elsewhere there is no hciN: every running user counts
        assert.deepStrictEqual(await ble.controllerUsers(adapter, 'win32'), ['ble.0', 'mopeka.0']);
    });

    it('asks the alive states of the scanning adapters before js-controller 8', async () => {
        const adapter = adapterWith({
            alive: {
                'system.adapter.ble.0.alive': false,
                'system.adapter.victron-ble.1.alive': true,
                'system.adapter.hm-rpc.0.alive': true,
            },
        });
        assert.deepStrictEqual(await ble.controllerUsers(adapter, 'linux'), ['victron-ble.1']);
    });

    it('finds the first running ble-gateway', async () => {
        const adapter = adapterWith({
            alive: {
                'system.adapter.ble-gateway.1.alive': true,
                'system.adapter.ble-gateway.0.alive': false,
            },
        });
        assert.strictEqual(await ble.runningGateway(adapter), 'ble-gateway.1');
        assert.strictEqual(await ble.runningGateway(adapterWith({})), null);
    });
});

describe('ble: the method', () => {
    function instance(adapter, timeout = 60000) {
        const self = {
            source: 'ble',
            type: 'ble',
            timeout,
            devices: [],
            timers: [],
            adapter,
            addDevice: device => self.devices.push(device),
            setTimeout: ms => self.timers.push(ms),
            done: error => {
                self.finished = { error };
            },
        };
        return self;
    }
    const log = () => ({ debug: () => {}, info: text => log.lines.push(text), warn: text => log.lines.push(text) });
    const flush = () => new Promise(resolve => setImmediate(resolve));

    beforeEach(() => {
        log.lines = [];
    });

    it('listens through a running ble-gateway and hands the devices over when the scan ends', async () => {
        const sent = [];
        const self = instance({
            log: log(),
            namespace: 'discovery.0',
            getForeignStatesAsync: async pattern =>
                pattern.startsWith('system.adapter.ble-gateway')
                    ? { 'system.adapter.ble-gateway.0.alive': { val: true } }
                    : {},
            sendTo: (target, command, message, callback) => {
                sent.push({ target, command, message });
                callback?.(
                    command === 'subscribe' && message.subscriptionId === 'discovery-1'
                        ? { error: 'busy' }
                        : { ok: true },
                );
            },
        });
        method.browse(self);
        await flush();
        await flush();

        const subscriptions = sent.filter(entry => entry.command === 'subscribe');
        assert.strictEqual(subscriptions.length, ble.GATEWAY_FILTERS.length);
        assert.deepStrictEqual(
            subscriptions.map(entry => entry.message.filter),
            ble.GATEWAY_FILTERS,
        );
        assert.ok(
            subscriptions.every(entry => entry.target === 'ble-gateway.0' && entry.message.minIntervalMs === 1000),
        );
        assert.ok(log.lines.some(line => line.includes('refused a subscription: busy')));
        assert.deepStrictEqual(self.timers, [60000]);

        // two packets of one battery and one of a sensor
        ble.receiveGatewayPacket({ address: 'C0:D6:3C:51:D4:72', manufacturerData: 'c0d63c51d472ff', rssi: -81 });
        ble.receiveGatewayPacket({ address: 'c0:d6:3c:51:d4:72', localName: 'XDZN_001_D472', rssi: -80 });
        ble.receiveGatewayPacket({ address: '08:b9:5f:d1:dd:7b', serviceData: [{ uuid: 'fcd2', data: '40' }] });
        assert.strictEqual(self.devices.length, 0, 'devices are handed over only at the end');

        self.close();
        assert.deepStrictEqual(
            self.devices.map(device => [device._addr, device._name]),
            [
                ['c0:d6:3c:51:d4:72', 'XDZN_001_D472'],
                ['08:b9:5f:d1:dd:7b', '08:b9:5f:d1:dd:7b'],
            ],
        );
        assert.strictEqual(self.devices[0]._ble.manufacturerData, 'c0d63c51d472ff');
        assert.deepStrictEqual(sent.at(-1), { target: 'ble-gateway.0', command: 'unsubscribe', message: {} });

        // a packet after the end is dropped, and the scan ends once
        ble.receiveGatewayPacket({ address: '11:22:33:44:55:66' });
        self.close();
        assert.strictEqual(self.devices.length, 2);
        assert.strictEqual(sent.filter(entry => entry.command === 'unsubscribe').length, 1);
    });

    it('does not open a controller another adapter holds', async () => {
        const self = instance({
            log: log(),
            namespace: 'discovery.0',
            supportsFeature: () => true,
            getHostUsedResources: async () => [
                { type: 'bluetooth', data: { hci: 'hci0' }, instance: 'ble.0', isBlocked: true },
                { type: 'bluetooth', data: { hci: 'hci1' }, instance: 'ble.1', isBlocked: true },
            ],
            getForeignStatesAsync: async () => ({}),
            sendTo: () => assert.fail('nothing to send'),
        });
        method.browse(self);
        for (let i = 0; i < 5 && !self.finished; i++) {
            await flush();
        }
        assert.deepStrictEqual(self.finished, { error: undefined });
        const expected = process.platform === 'linux' ? 'in use by ble.0.' : 'in use by ble.0, ble.1.';
        assert.ok(
            log.lines.some(line => line.includes(expected)),
            log.lines.join('\n'),
        );
    });
});
