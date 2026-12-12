import * as tools from '../tools';
import * as ble from '../ble';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const adapterName = 'nubert-sub';

/**
 * A Nubert subwoofer is told by its name, as the adapter tells it (`isNubert()`,
 * lib/protocol.js:166-168 of ioBroker.nubert-sub 0.4.8). One instance serves one subwoofer, whose
 * MAC address it keeps in upper case (main.js:20 and 200-206 there).
 *
 * Through ble-gateway only names that start with one of the words are heard: the gateway filters
 * by prefix, the adapter looks for the words anywhere in the name.
 */
const reNubert = /nubert|nupro|x-sub/i;

export const gatewayFilters: ble.GatewayFilter[] = [{ namePrefixes: ['nubert', 'nupro', 'x-sub'] }];

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    const name = ble.localName(device);
    const mac = ble.macAddress(device);
    if (!mac || !reNubert.test(name)) {
        return callback(null, false, ip);
    }
    options.log.debug(`Nubert subwoofer detected at ${ip} (${name})`);

    const label = `${name} (${mac})`;
    const sameMac = (native?: { mac?: unknown }): boolean =>
        (typeof native?.mac === 'string' ? native.mac : '').toUpperCase() === mac;
    if (
        options.existingInstances.some(instance => instance.common?.name === adapterName && sameMac(instance.native)) ||
        options.newInstances.some(instance => instance.common?.name === adapterName && sameMac(instance.native))
    ) {
        return callback(null, false, ip);
    }

    // an instance that has no subwoofer yet gets this one, any other subwoofer an instance of its own
    const empty = options.existingInstances.find(
        instance => instance.common?.name === adapterName && !instance.native?.mac,
    );
    if (empty && !options.newInstances.some(instance => instance._id === empty._id)) {
        const copy = JSON.parse(JSON.stringify(empty));
        copy._existing = true;
        copy.native.mac = mac;
        copy.comment = { extended: [label] };
        options.newInstances.push(copy);
        return callback(null, true, ip);
    }

    options.newInstances.push({
        _id: tools.getNextInstanceID(adapterName, options),
        common: { name: adapterName },
        native: { mac },
        comment: { add: [label] },
    });
    callback(null, true, ip);
}

export const type = ['ble'];
export const timeout = 500;
