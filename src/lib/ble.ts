/**
 * What the BLE method hears, in one shape for both of its sources, and the decisions around it:
 * which source to use, whether the Bluetooth controller of the host is free, and how the
 * detection modules read an advertisement.
 *
 * The two sources:
 * - the adapter ble-gateway, which owns a controller and forwards the advertisements it hears to
 *   whoever subscribes (`subscribe` / `blePacket`, README "Message protocol" of ioBroker.ble-gateway);
 * - an own controller, opened by `@stoprocent/noble` in a process of its own (`methods/ble/scan.ts`).
 *
 * Both deliver binary fields as HEX strings, so one {@link BleAdvertisement} covers both.
 */
import * as tools from './tools';
import type { BleAdvertisement, DetectOptions, DiscoveryDevice, DiscoveryInstance, ProtocolData } from './types';

/** The Bluetooth base UUID; a 16-bit UUID `xxxx` stands for `0000xxxx-0000-1000-8000-00805f9b34fb` */
const BASE_UUID_TAIL = '00001000800000805f9b34fb';

/**
 * Lower case, without dashes, and a 16-bit UUID in its short form - noble reports `fcd2`,
 * another source may write `0000fcd2-0000-1000-8000-00805f9b34fb` for the same service.
 *
 * @param uuid as reported
 */
export function normalizeUuid(uuid: unknown): string {
    const value = (typeof uuid === 'string' ? uuid : '').trim().toLowerCase().replace(/-/g, '');
    if (value.length === 32 && value.startsWith('0000') && value.endsWith(BASE_UUID_TAIL)) {
        return value.substring(4, 8);
    }
    return value;
}

function isHex(value: unknown): value is string {
    return typeof value === 'string' && value.length % 2 === 0 && /^[0-9a-f]*$/i.test(value);
}

/**
 * One advertisement as the scan process or ble-gateway sends it, checked and normalized.
 *
 * @param raw the message of the scan process or the `blePacket` of ble-gateway
 * @returns null when there is no address to file it under
 */
export function toAdvertisement(raw: ProtocolData): BleAdvertisement | null {
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    const address = typeof raw.address === 'string' ? raw.address.trim().toLowerCase() : '';
    if (!address) {
        return null;
    }

    const advertisement: BleAdvertisement = {
        address,
        serviceData: [],
        serviceUuids: [],
    };
    if (typeof raw.addressType === 'string' && raw.addressType) {
        advertisement.addressType = raw.addressType;
    }
    if (typeof raw.connectable === 'boolean') {
        advertisement.connectable = raw.connectable;
    }
    if (typeof raw.rssi === 'number' && Number.isFinite(raw.rssi)) {
        advertisement.rssi = raw.rssi;
    }
    if (typeof raw.localName === 'string' && raw.localName.trim()) {
        advertisement.localName = raw.localName.trim();
    }
    if (isHex(raw.manufacturerData) && raw.manufacturerData) {
        advertisement.manufacturerData = raw.manufacturerData.toLowerCase();
    }
    if (Array.isArray(raw.serviceData)) {
        for (const entry of raw.serviceData) {
            const uuid = normalizeUuid(entry?.uuid);
            if (uuid && isHex(entry?.data)) {
                advertisement.serviceData.push({ uuid, data: entry.data.toLowerCase() });
            }
        }
    }
    if (Array.isArray(raw.serviceUuids)) {
        advertisement.serviceUuids = [...new Set((raw.serviceUuids as unknown[]).map(normalizeUuid).filter(Boolean))];
    }
    return advertisement;
}

/**
 * Adds a later advertisement of the same device to the first one. A device sends its data spread
 * over several packets (advertisement and scan response, alternating payloads), so what one
 * packet lacks another may carry; for the same field the later packet wins.
 *
 * @param target the advertisement collected so far, changed in place
 * @param from the new one
 */
export function mergeAdvertisement(target: BleAdvertisement, from: BleAdvertisement): BleAdvertisement {
    if (from.addressType) {
        target.addressType = from.addressType;
    }
    if (from.connectable !== undefined) {
        target.connectable = !!target.connectable || from.connectable;
    }
    if (from.rssi !== undefined) {
        target.rssi = from.rssi;
    }
    if (from.localName) {
        target.localName = from.localName;
    }
    if (from.manufacturerData) {
        target.manufacturerData = from.manufacturerData;
    }
    for (const entry of from.serviceData) {
        const existing = target.serviceData.find(e => e.uuid === entry.uuid);
        if (existing) {
            existing.data = entry.data;
        } else {
            target.serviceData.push({ ...entry });
        }
    }
    for (const uuid of from.serviceUuids) {
        if (!target.serviceUuids.includes(uuid)) {
            target.serviceUuids.push(uuid);
        }
    }
    return target;
}

/**
 * The device the detection modules get. It always carries a name, so that `getMissedNames()`
 * in main.ts does not try a reverse DNS lookup on a MAC address.
 *
 * @param advertisement everything heard from one address
 */
export function bleDevice(advertisement: BleAdvertisement): DiscoveryDevice {
    return {
        _addr: advertisement.address,
        _name: advertisement.localName || advertisement.address,
        _ble: advertisement,
    };
}

/**
 * The manufacturer specific data, company id included (its first two bytes, little endian).
 *
 * @param device a device of type `ble`
 */
export function manufacturerData(device: DiscoveryDevice): Buffer | null {
    const hex = device._ble?.manufacturerData;
    return hex ? Buffer.from(hex, 'hex') : null;
}

/**
 * The Bluetooth SIG company id of the manufacturer specific data, or null without one.
 *
 * @param device a device of type `ble`
 */
export function companyId(device: DiscoveryDevice): number | null {
    const data = manufacturerData(device);
    return data && data.length >= 2 ? data.readUInt16LE(0) : null;
}

/**
 * The service data of one service.
 *
 * @param device a device of type `ble`
 * @param uuid the service, in any of the forms {@link normalizeUuid} accepts
 */
export function serviceData(device: DiscoveryDevice, uuid: string): Buffer | null {
    const wanted = normalizeUuid(uuid);
    const entry = device._ble?.serviceData.find(e => e.uuid === wanted);
    return entry ? Buffer.from(entry.data, 'hex') : null;
}

/**
 * True if the device advertises the service, in its list of services or with service data.
 *
 * @param device a device of type `ble`
 * @param uuid the service, in any of the forms {@link normalizeUuid} accepts
 */
export function hasService(device: DiscoveryDevice, uuid: string): boolean {
    const wanted = normalizeUuid(uuid);
    const advertisement = device._ble;
    return !!advertisement && (advertisement.serviceUuids.includes(wanted) || !!serviceData(device, wanted));
}

/**
 * True if the device lists the service among its advertised services - without looking at
 * service data, for the adapters that only test that list.
 *
 * @param device a device of type `ble`
 * @param uuid the service, in any of the forms {@link normalizeUuid} accepts
 */
export function advertisesService(device: DiscoveryDevice, uuid: string): boolean {
    const advertisement = device._ble;
    return !!advertisement && advertisement.serviceUuids.includes(normalizeUuid(uuid));
}

/**
 * The address in the form `AA:BB:CC:DD:EE:FF` (upper case), or '' when it is none - on macOS
 * noble reports an id per peripheral instead of the address.
 *
 * @param device a device of type `ble`
 */
export function macAddress(device: DiscoveryDevice): string {
    const address = String(device._addr || '').toUpperCase();
    return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(address) ? address : '';
}

/**
 * The local name the device advertises, '' without one.
 *
 * @param device a device of type `ble`
 */
export function localName(device: DiscoveryDevice): string {
    return device._ble?.localName || '';
}

/** How one detection module of type `ble` files a device into an instance of its adapter */
export interface DeviceProposal {
    /** What to list for this device in the proposal, e.g. `XDZN_001_D472 (c0:d6:3c:51:d4:72)` */
    label: string;
    /** The `native` block of a new instance, before {@link DeviceProposal.extend} adds the device */
    native: () => ProtocolData;
    /** True if this instance already covers the device - then nothing is proposed */
    covers: (instance: DiscoveryInstance) => boolean;
    /** Adds the device to an instance: to a new one, an earlier proposal or a copy of an existing one */
    extend: (instance: DiscoveryInstance) => void;
    /** A hint for the user, shown with a new instance */
    text?: string;
}

/**
 * Files a device into the instance of its adapter: into an earlier proposal of this scan, else
 * into the first configured instance (as an extension), else into a new instance. Nothing is
 * proposed when a configured instance covers the device already; a proposal of this scan that
 * covers it only lists it.
 *
 * @param adapterName the adapter to propose
 * @param proposal what the detection module knows about the device and the adapter
 * @param options the detection options
 * @returns true if the device is listed in a proposal now - also in one that was there already, so
 *   that the device tree names the adapter for every device of it, not only for the first one
 *   (unlike `tools.proposeSharedInstance()`, whose callers need to know whether a proposal was added)
 */
export function proposeDevice(adapterName: string, proposal: DeviceProposal, options: DetectOptions): boolean {
    if (
        options.existingInstances.some(instance => instance.common?.name === adapterName && proposal.covers(instance))
    ) {
        return false;
    }
    let instance = tools.pendingProposal(options, adapterName) || tools.findInstance(options, adapterName);

    if (!instance) {
        instance = {
            _id: tools.getNextInstanceID(adapterName, options),
            common: { name: adapterName },
            native: proposal.native(),
            comment: { add: [] },
        };
        if (proposal.text) {
            instance.comment!.text = proposal.text;
        }
        options.newInstances.push(instance);
    } else if (instance._existing && !options.newInstances.includes(instance)) {
        // extending an instance that is already configured
        options.newInstances.push(instance);
    }

    instance.native ||= {};
    if (!proposal.covers(instance)) {
        proposal.extend(instance);
    }

    instance.comment ||= {};
    if (instance.comment.ack) {
        instance.comment.ack = false;
    }
    const list: string[] = instance.comment.add || (instance.comment.extended ||= []);
    if (!list.includes(proposal.label)) {
        list.push(proposal.label);
    }

    return true;
}

/**
 * What to list for a device: its name, if it has one, and its address.
 *
 * @param device a device of type `ble`
 * @param fallback what to call it without a name
 */
export function deviceLabel(device: DiscoveryDevice, fallback: string): string {
    return `${localName(device) || fallback} (${device._addr})`;
}

// --- ble-gateway -------------------------------------------------------------------------------

/** A filter of the `subscribe` command of ble-gateway: its criteria are AND-combined, a list is OR-combined */
export interface GatewayFilter {
    serviceUuids?: string[];
    namePrefixes?: string[];
    manufacturerId?: number;
}

/**
 * What the BLE scan subscribes to at ble-gateway: one subscription per criterion, because the
 * criteria of one filter must all match. An empty filter would match everything, but makes the
 * gateway log a warning on every scan.
 *
 * Every detection module of type `ble` exports the filters its devices pass as `gatewayFilters`,
 * and each of them has to be in here, or the module never sees its devices through the gateway -
 * test/ble.test.js checks that. The list cannot be collected from the modules at run time: they
 * are loaded only after the methods are done (`discoveryEnd()` in main.ts).
 */
export const GATEWAY_FILTERS: GatewayFilter[] = [
    // ble: BTHome, Xiaomi MiBeacon, Ruuvi data formats 2 and 4 (Eddystone URL)
    { serviceUuids: ['fcd2', 'fe95', 'feaa'] },
    // ble: Ruuvi data formats 3 and 5
    { manufacturerId: 0x0499 },
    // homekit-controller
    { manufacturerId: 0x004c },
    // matter
    { serviceUuids: ['fff6'] },
    // easee
    { serviceUuids: ['be312306-9797-2ebc-c947-08eff95544bc'] },
    { manufacturerId: 0x0c2e },
    // wattcycle
    { namePrefixes: ['WC', 'XDZN'] },
    // nubert-sub
    { namePrefixes: ['nubert', 'nupro', 'x-sub'] },
    // witmotion
    { namePrefixes: ['WT'] },
];

/**
 * At most one packet per address and second from ble-gateway. Enough to see the alternating
 * payloads of a device within the scan, and it keeps the phones and earbuds around, which send
 * Apple manufacturer data many times a second, from flooding the scan.
 */
export const GATEWAY_MIN_INTERVAL_MS = 1000;

let gatewayListener: ((packet: ProtocolData) => void) | null = null;

/**
 * Who gets the `blePacket` messages of ble-gateway - the running BLE scan, or nobody.
 *
 * @param listener the handler of the scan, null when it ends
 */
export function onGatewayPacket(listener: ((packet: ProtocolData) => void) | null): void {
    gatewayListener = listener;
}

/**
 * Called by main.ts for every `blePacket` message. Packets that arrive after the scan (the
 * gateway may still have some on their way when it unsubscribes) are dropped.
 *
 * @param packet the message of ble-gateway
 */
export function receiveGatewayPacket(packet: ProtocolData): void {
    gatewayListener?.(packet);
}

/**
 * The first running instance of ble-gateway, e.g. `ble-gateway.0`, or null.
 *
 * @param adapter this adapter
 */
export async function runningGateway(adapter: ioBroker.Adapter): Promise<string | null> {
    const states = await adapter.getForeignStatesAsync('system.adapter.ble-gateway.*.alive');
    const id = Object.keys(states || {})
        .sort()
        .find(key => states[key]?.val === true);
    return id ? id.replace(/^system\.adapter\./, '').replace(/\.alive$/, '') : null;
}

// --- the own controller ------------------------------------------------------------------------

/** Feature flag of js-controller 8+, which keeps the used resources (ports, serial ports, ...) per host */
const USED_RESOURCES_FEATURE = 'CONTROLLER_USED_RESOURCES';

/** The controller noble opens when nothing else is set: `NOBLE_HCI_DEVICE_ID` unset means device 0 */
const OWN_CONTROLLER = 'hci0';

/**
 * Adapters that keep a controller open the whole time they run. Only asked where js-controller
 * has no registry of used resources (before 8): the registry knows every adapter that declares
 * its controller, this list only the ones that scan permanently.
 */
const SCANNING_ADAPTERS = ['ble', 'mopeka', 'victron-ble', 'wattcycle'];

interface ResourceEntry {
    data?: { hci?: unknown };
    instance?: string;
    /** true: the instance runs and uses it; false: it is stopped and would take it when started */
    isBlocked?: boolean;
}

/** The methods of js-controller 8+, typed here so that a missing one is visible at run time */
interface ResourceAdapter {
    namespace: string;
    getHostUsedResources?: (type: string) => Promise<ResourceEntry[]>;
    supportsFeature?: (feature: string) => boolean;
}

/**
 * The instances that hold the Bluetooth controller noble would open, or an empty list when it
 * is free.
 *
 * noble resets the controller when it starts (`hci.js` of `@stoprocent/noble`), so opening it under
 * a running adapter takes the controller away from that adapter. The ble adapter reads the same
 * registry for the same reason (src/lib/usedResources.ts there).
 *
 * @param adapter this adapter
 * @param platform the platform, for tests; on Linux only hci0 counts, elsewhere every entry
 */
export async function controllerUsers(
    adapter: ioBroker.Adapter,
    platform: NodeJS.Platform = process.platform,
): Promise<string[]> {
    const resourceAdapter = adapter as unknown as ResourceAdapter;
    const users = new Set<string>();

    if (
        typeof resourceAdapter.getHostUsedResources === 'function' &&
        typeof resourceAdapter.supportsFeature === 'function' &&
        resourceAdapter.supportsFeature.call(adapter, USED_RESOURCES_FEATURE)
    ) {
        const entries = await resourceAdapter.getHostUsedResources.call(adapter, 'bluetooth');
        for (const entry of entries || []) {
            const hci = typeof entry?.data?.hci === 'string' ? entry.data.hci.trim().toLowerCase() : '';
            if (
                entry?.instance &&
                entry.instance !== adapter.namespace &&
                entry.isBlocked !== false &&
                (platform !== 'linux' || hci === OWN_CONTROLLER)
            ) {
                users.add(entry.instance);
            }
        }
        return [...users];
    }

    for (const name of SCANNING_ADAPTERS) {
        const states = await adapter.getForeignStatesAsync(`system.adapter.${name}.*.alive`);
        for (const [id, state] of Object.entries(states || {})) {
            if (state?.val === true) {
                users.add(id.replace(/^system\.adapter\./, '').replace(/\.alive$/, ''));
            }
        }
    }
    return [...users];
}
