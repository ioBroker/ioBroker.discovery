import * as ble from '../ble';
import type { DetectCallback, DetectOptions, DiscoveryDevice, ProtocolData } from '../types';

const adapterName = 'wattcycle';

/**
 * WattCycle batteries are told by their name only: the adapter keeps the devices whose local name
 * starts with one of `namePrefixes`, compared in lower case (src/main.ts:375-393 and 946 of
 * ioBroker.wattcycle 2.2.0), and the default of that setting is `WC,XDZN` (io-package.json).
 * A name is a weak sign, but it is the very one the adapter goes by.
 */
const NAME_PREFIXES = ['WC', 'XDZN'];

export const gatewayFilters: ble.GatewayFilter[] = [{ namePrefixes: NAME_PREFIXES }];

function isWattCycle(name: string): boolean {
    const lower = name.toLowerCase();
    return NAME_PREFIXES.some(prefix => lower.startsWith(prefix.toLowerCase()));
}

/** The batteries of an instance: entries `{ mac, name, enabled, includeInTotals }`, the MAC in lower case */
function batteries(native: ProtocolData): ProtocolData[] {
    return Array.isArray(native?.batteries) ? native.batteries : [];
}

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    const name = ble.localName(device);
    const mac = ble.macAddress(device).toLowerCase();
    if (!name || !mac || !isWattCycle(name)) {
        return callback(null, false, ip);
    }
    options.log.debug(`WattCycle battery detected at ${ip} (${name})`);

    // ble-gateway shares the controller; without it, the adapter opens its own
    const gateway = options.existingInstances.find(instance => instance.common?.name === 'ble-gateway');

    const found = ble.proposeDevice(
        adapterName,
        {
            label: `${name} (${mac})`,
            native: () =>
                gateway
                    ? {
                          source: 'gateway',
                          gatewayInstance: gateway._id.replace(/^system\.adapter\./, ''),
                          batteries: [],
                      }
                    : { batteries: [] },
            covers: instance =>
                batteries(instance.native).some(battery => String(battery?.mac || '').toLowerCase() === mac),
            extend: instance => {
                // the entry the adapter's own search writes (src/main.ts:1139-1144 there)
                instance.native!.batteries = [
                    ...batteries(instance.native),
                    { mac, name, enabled: true, includeInTotals: true },
                ];
            },
        },
        options,
    );
    callback(null, found, ip);
}

export const type = ['ble'];
export const timeout = 500;
