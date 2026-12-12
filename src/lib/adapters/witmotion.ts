import * as ble from '../ble';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const adapterName = 'witmotion';

/**
 * WitMotion sensors (the adapter is made for the WT901BLECL 5.0) advertise no service or company
 * id of their own; the SDK of the manufacturer tells them by a name starting with `WT`
 * (Android_Java/wit-example-ble5/.../MainActivity.java:191 of WITMOTION/WitBluetooth_BWT901BLE5_0,
 * commit 9efaab0; its other samples look for `WT` anywhere in the name).
 *
 * The adapter reads the sensor over its USB cable, not over Bluetooth: the advertisement only says
 * that there is one. So one instance is proposed, and no port - the user picks it in the settings.
 */
const NAME_PREFIX = 'WT';

export const gatewayFilters: ble.GatewayFilter[] = [{ namePrefixes: [NAME_PREFIX] }];

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    const name = ble.localName(device);
    if (!name.startsWith(NAME_PREFIX)) {
        return callback(null, false, ip);
    }
    options.log.debug(`WitMotion sensor detected at ${ip} (${name})`);

    const found = ble.proposeDevice(
        adapterName,
        {
            label: `${name} (${ip})`,
            native: () => ({}),
            // a configured instance has its sensor already; which one it is cannot be told from here
            covers: () => true,
            extend: () => {},
            text: 'The adapter reads the sensor over USB: connect it with its cable and select its serial port',
        },
        options,
    );
    callback(null, found, ip);
}

export const type = ['ble'];
export const timeout = 500;
