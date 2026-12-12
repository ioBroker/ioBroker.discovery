/**
 * The BLE scan in a process of its own, started by `methods/ble.ts` with `fork()`.
 *
 * noble opens and resets the Bluetooth controller when it starts and keeps it open until the
 * process ends. In a process of its own the controller is released for certain when the scan is
 * over, and a crash of the native binding cannot take the adapter with it. The ble adapter runs
 * noble the same way (src/scanProcess.ts there).
 *
 * argv[2]: how long to listen, in ms. The parent ends this process when its scan is over; the
 * time given here is only the limit for a process whose parent went away without doing so.
 *
 * Messages to the parent:
 * - `{ type: 'state', state }` - every state change of noble (`poweredOn`, `unauthorized`, ...)
 * - `{ type: 'advertisement', advertisement }` - an advertisement in the shape of `toAdvertisement()`
 *   in lib/ble.ts, sent again only when its content changed
 * - `{ type: 'error', message }` - noble could not be loaded or the scan could not start
 */

/** The parts of noble used here, typed loosely: `@stoprocent/noble` is an optional dependency */
interface NoblePeripheral {
    id?: string;
    address?: string;
    addressType?: string;
    connectable?: boolean;
    rssi?: number;
    advertisement?: {
        localName?: string;
        manufacturerData?: Buffer;
        serviceData?: { uuid: string; data?: Buffer }[];
        serviceUuids?: string[];
    };
}

interface Noble {
    state?: string;
    on(event: 'stateChange', listener: (state: string) => void): void;
    on(event: 'discover', listener: (peripheral: NoblePeripheral) => void): void;
    startScanningAsync(serviceUuids: string[], allowDuplicates: boolean): Promise<void>;
    stopScanning(): void;
}

const listenMs = Math.max(1000, parseInt(process.argv[2], 10) || 30000);

function send(message: Record<string, unknown>): void {
    try {
        process.send?.(message);
    } catch {
        // the parent is gone; the timer below ends this process
    }
}

/** Ends this process: noble keeps its socket open, so it would never end by itself */
function end(): void {
    process.kill(process.pid, 'SIGTERM');
}

process.on('disconnect', end);
setTimeout(end, listenMs).unref?.();

let noble: Noble;
try {
    let loaded = require('@stoprocent/noble');
    if (typeof loaded.on !== 'function') {
        // some versions export a factory instead of the instance (src/scanProcess.ts of the ble adapter)
        loaded = loaded({ extended: false });
    }
    noble = loaded as Noble;
} catch (error) {
    send({ type: 'error', message: `Cannot load @stoprocent/noble: ${(error as Error).message}` });
    end();
    throw error;
}

/** What was sent for each address, so that the stream of repeated packets is not passed on */
const sent = new Map<string, string>();

noble.on('discover', (peripheral: NoblePeripheral): void => {
    const advertisement = peripheral.advertisement || {};
    // macOS reports no addresses, only an id per peripheral
    const address = peripheral.address && peripheral.address !== 'unknown' ? peripheral.address : peripheral.id;
    if (!address) {
        return;
    }
    const message = {
        address,
        addressType: peripheral.addressType,
        connectable: peripheral.connectable,
        rssi: peripheral.rssi,
        localName: advertisement.localName,
        manufacturerData: advertisement.manufacturerData?.toString('hex'),
        serviceData: (advertisement.serviceData || []).map(entry => ({
            uuid: entry.uuid,
            data: entry.data?.toString('hex') || '',
        })),
        serviceUuids: advertisement.serviceUuids || [],
    };
    const content = JSON.stringify([
        message.localName,
        message.manufacturerData,
        message.serviceData,
        message.serviceUuids,
    ]);
    if (sent.get(address) !== content) {
        sent.set(address, content);
        send({ type: 'advertisement', advertisement: message });
    }
});

let scanning = false;

function startScanning(): void {
    if (scanning) {
        return;
    }
    scanning = true;
    // all services, and duplicates: a device spreads its data over several packets
    noble.startScanningAsync([], true).catch(error => {
        send({ type: 'error', message: `Cannot start the scan: ${(error as Error).message}` });
        end();
    });
}

noble.on('stateChange', (state: string): void => {
    send({ type: 'state', state });
    if (state === 'poweredOn') {
        startScanning();
    }
});

if (noble.state === 'poweredOn') {
    startScanning();
}
