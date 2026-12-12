import * as ble from '../ble';
import type { DetectCallback, DetectOptions, DiscoveryDevice, DiscoveryInstance, ProtocolData } from '../types';

const adapterName = 'ble';

/**
 * The three plugins of the ble adapter a device can be told by from its advertisement, and how.
 * Each test is the one of the plugin itself (ioBroker.ble 1.0.0, src/plugins/), so that nothing is
 * proposed that the plugin would then drop:
 *
 * - `bthome`: service data `fcd2` (bthome.ts:37-40), whose first byte is neither BTHome v1 nor
 *   encrypted - both are refused (plugins/lib/bthome_protocol.ts:443-457)
 * - `xiaomi`: service data `fe95` (xiaomi.ts:43-51) of at least 5 bytes, not encrypted, with an
 *   event and not a binding frame (xiaomi.ts:17-28, plugins/lib/xiaomi_protocol.ts:67-93) - the
 *   ones a device sends before it is set up in its app carry no values
 * - `ruuvi-tag`: manufacturer data `99 04` followed by data format 3 or 5, or Eddystone service data
 *   `feaa` whose URL carries data format 2 or 4 after its `#` (ruuvi-tag.ts:47-81)
 */
type Plugin = 'bthome' | 'xiaomi' | 'ruuvi-tag';

const BTHOME_SERVICE = 'fcd2';
const XIAOMI_SERVICE = 'fe95';
const RUUVI_SERVICE = 'feaa';
const RUUVI_COMPANY_ID = 0x0499;

/** The frame control flags of a MiBeacon frame (plugins/lib/xiaomi_protocol.ts:1-12 of the ble adapter) */
const XIAOMI_ENCRYPTED = 1 << 3;
const XIAOMI_EVENT = 1 << 6;
const XIAOMI_BINDING = 1 << 9;

const LABELS: Record<Plugin, string> = {
    bthome: 'BTHome device',
    xiaomi: 'Xiaomi sensor',
    'ruuvi-tag': 'RuuviTag',
};

export const gatewayFilters: ble.GatewayFilter[] = [
    { serviceUuids: [BTHOME_SERVICE, XIAOMI_SERVICE, RUUVI_SERVICE] },
    { manufacturerId: RUUVI_COMPANY_ID },
];

function isBtHome(device: DiscoveryDevice): boolean {
    const data = ble.serviceData(device, BTHOME_SERVICE);
    if (!data?.length) {
        return false;
    }
    const encrypted = !!(data[0] & 0b1);
    const version = data[0] >>> 5;
    return version !== 1 && !encrypted;
}

function isXiaomi(device: DiscoveryDevice): boolean {
    const data = ble.serviceData(device, XIAOMI_SERVICE);
    if (!data || data.length < 5) {
        return false;
    }
    const flags = data.readUInt16LE(0) & 0xfff;
    return !(flags & XIAOMI_ENCRYPTED) && !!(flags & XIAOMI_EVENT) && !(flags & XIAOMI_BINDING);
}

/**
 * The data format of a RuuviTag, or 0 if the device is none. Formats 3 and 5 travel in the
 * manufacturer data, 2 and 4 as base64 after the `#` of an Eddystone URL (`ruu.vi/#...`).
 */
function ruuviFormat(device: DiscoveryDevice): number {
    const manufacturer = ble.manufacturerData(device);
    if (manufacturer && manufacturer.length > 2 && manufacturer.readUInt16LE(0) === RUUVI_COMPANY_ID) {
        const format = manufacturer[2];
        return format === 3 || format === 5 ? format : 0;
    }
    const eddystone = ble.serviceData(device, RUUVI_SERVICE);
    if (eddystone) {
        const url = eddystone.toString('utf8');
        const hash = url.indexOf('#');
        if (hash !== -1) {
            // the plugin decodes the hash of the URL, `#` included - Node skips what is not base64
            const data = Buffer.from(url.substring(hash), 'base64');
            // parseDataFormat2or4() reads up to byte 5 (the pressure)
            if (data.length >= 6 && (data[0] === 2 || data[0] === 4)) {
                return data[0];
            }
        }
    }
    return 0;
}

/**
 * The plugin names an instance has switched on: `pluginList` of ble 1.0, `plugins` of every
 * version (a comma separated string; ble 0.x has only that). Lower case, as the adapter compares
 * them (src/lib/plugin-settings.ts of ioBroker.ble).
 */
function enabledPlugins(instance: DiscoveryInstance): string[] {
    const native = instance.native || {};
    const list = Array.isArray(native.pluginList) ? (native.pluginList as unknown[]) : [];
    const text = typeof native.plugins === 'string' ? native.plugins.split(',') : [];
    return [...list, ...text]
        .filter((name): name is string => typeof name === 'string')
        .map(name => name.trim().toLowerCase())
        .filter(Boolean);
}

/**
 * Switches the plugin on in an instance: in `pluginList` where the instance has one (ble 1.0),
 * else in `plugins` - which ble 1.0 also reads and moves into `pluginList` by itself.
 */
function enablePlugin(native: ProtocolData, plugin: Plugin): void {
    if (Array.isArray(native.pluginList)) {
        native.pluginList = [...native.pluginList, plugin].sort();
        return;
    }
    const names =
        typeof native.plugins === 'string'
            ? (native.plugins as string).split(',').map((name: string) => name.trim())
            : [];
    native.plugins = [...names.filter(Boolean), plugin].join(', ');
}

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    const format = ruuviFormat(device);
    const plugin: Plugin | null = isBtHome(device)
        ? 'bthome'
        : isXiaomi(device)
          ? 'xiaomi'
          : format
            ? 'ruuvi-tag'
            : null;
    if (!plugin) {
        return callback(null, false, ip);
    }
    // formats 3 and 5 carry no service UUID: only an instance that listens to every service hears them
    const allServices = plugin === 'ruuvi-tag' && (format === 3 || format === 5);

    options.log.debug(`${LABELS[plugin]} detected at ${ip}`);

    const found = ble.proposeDevice(
        adapterName,
        {
            label: ble.deviceLabel(device, LABELS[plugin]),
            // mode '' lets the adapter choose: ble-gateway if one runs on this host, else its own controller
            native: () => ({ plugins: '' }),
            covers: instance =>
                enabledPlugins(instance).includes(plugin) &&
                (!allServices || String(instance.native?.services ?? '').trim() === '*'),
            extend: instance => {
                const native = instance.native!;
                if (!enabledPlugins(instance).includes(plugin)) {
                    enablePlugin(native, plugin);
                }
                if (allServices) {
                    native.services = '*';
                }
            },
            // the adapter records no new device until this is switched on (main.ts:125, 876-885 there)
            text: 'Switch on "options.allowNewDevices" of the instance, or search in its device manager, to add the devices',
        },
        options,
    );
    callback(null, found, ip);
}

export const type = ['ble'];
export const timeout = 500;
