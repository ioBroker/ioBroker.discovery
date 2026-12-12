import * as ble from '../ble';
import type { DetectCallback, DetectOptions, DiscoveryDevice, ProtocolData } from '../types';

const adapterName = 'easee';

/**
 * An Easee charger advertises its service, or its company id in the manufacturer data - the two
 * signs the adapter looks for (src/lib/bluetooth-protocol.ts:3-4 and
 * src/lib/noble-bluetooth-transport.ts:148-165 of ioBroker.easee 4.2.0; the service is tested in
 * the list of advertised services only).
 */
const SERVICE_UUID = 'be312306-9797-2ebc-c947-08eff95544bc';
const COMPANY_ID = 3118;

/** What the adapter accepts as serial number (src/lib/connection-mode.ts:219 there) */
const reSerial = /^[A-Za-z0-9_-]+$/;

export const gatewayFilters: ble.GatewayFilter[] = [{ serviceUuids: [SERVICE_UUID] }, { manufacturerId: COMPANY_ID }];

function chargers(native: ProtocolData): ProtocolData[] {
    return Array.isArray(native?.bluetoothChargerList) ? native.bluetoothChargerList : [];
}

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    if (!ble.advertisesService(device, SERVICE_UUID) && ble.companyId(device) !== COMPANY_ID) {
        return callback(null, false, ip);
    }
    // the advertised name of a charger is its serial number (docs/bluetooth.md:72-74 of the adapter)
    const name = ble.localName(device);
    const serialNumber = reSerial.test(name) ? name : '';
    options.log.debug(`Easee charger detected at ${ip}${serialNumber ? ` (${serialNumber})` : ''}`);

    const found = ble.proposeDevice(
        adapterName,
        {
            label: ble.deviceLabel(device, 'Easee charger'),
            native: () => ({ connectionMode: 'bluetooth', bluetoothChargerList: [] }),
            covers: instance =>
                // an instance in cloud mode reaches the chargers of its account without Bluetooth
                instance.native?.connectionMode !== 'bluetooth' ||
                (!!serialNumber && chargers(instance.native).some(charger => charger?.serialNumber === serialNumber)),
            extend: instance => {
                if (serialNumber) {
                    instance.native!.bluetoothChargerList = [
                        ...chargers(instance.native),
                        { serialNumber, pin: '', name: serialNumber },
                    ];
                }
            },
            text: 'Enter the PIN of the charger, and its serial number where it is missing',
        },
        options,
    );
    callback(null, found, ip);
}

export const type = ['ble'];
export const timeout = 500;
