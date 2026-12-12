import * as ble from '../ble';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const adapterName = 'homekit-controller';

/**
 * A HomeKit accessory that pairs over Bluetooth, as hap-controller tells it - the library the
 * adapter discovers with (src/transport/ble/ble-discovery.ts:257-283 and 307 of hap-controller-node,
 * after chapter 6.4.2.2 of the HomeKit Accessory Protocol): a local name, manufacturer data of at
 * least 17 bytes with the company id of Apple, the type 0x06 and the compatible version 0x02.
 *
 * Only an accessory that is not paired yet is proposed: the adapter ignores one that is paired
 * elsewhere (src/main.ts:591-598 of ioBroker.homekit-controller 0.5.11).
 */
const APPLE_COMPANY_ID = 0x004c;
const TYPE_HAP = 0x06;
const COMPATIBLE_VERSION = 0x02;
/** Bit of the status flags: the accessory is not paired */
const NOT_PAIRED = 0x01;

export const gatewayFilters: ble.GatewayFilter[] = [{ manufacturerId: APPLE_COMPANY_ID }];

function isUnpairedAccessory(device: DiscoveryDevice): boolean {
    const data = ble.manufacturerData(device);
    if (!ble.localName(device) || !data || data.length < 17) {
        return false;
    }
    return (
        data.readUInt16LE(0) === APPLE_COMPANY_ID &&
        data[2] === TYPE_HAP &&
        data[16] === COMPATIBLE_VERSION &&
        !!(data[4] & NOT_PAIRED)
    );
}

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    if (!isUnpairedAccessory(device)) {
        return callback(null, false, ip);
    }
    options.log.debug(`HomeKit accessory ready to pair over Bluetooth at ${ip} (${ble.localName(device)})`);

    // The adapter pairs every accessory it finds itself, with the PIN in its admin states - it
    // only has to look for them over Bluetooth, which it does not by default.
    const found = ble.proposeDevice(
        adapterName,
        {
            label: ble.deviceLabel(device, 'HomeKit accessory'),
            native: () => ({ discoverBle: true }),
            covers: instance => instance.native?.discoverBle === true,
            extend: instance => {
                instance.native!.discoverBle = true;
            },
            text: 'Pair the accessory with the PIN on its label, in the admin states of its device',
        },
        options,
    );
    callback(null, found, ip);
}

export const type = ['ble'];
export const timeout = 500;
