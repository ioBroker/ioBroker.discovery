import { fork, type ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import * as ble from '../ble';
import type { BleAdvertisement, MethodInstance, ProtocolData } from '../types';

/**
 * Listens to Bluetooth LE advertisements for the duration of the scan and hands every address it
 * heard to the detection modules of type `ble`.
 *
 * The advertisements come from ble-gateway when an instance of it runs: it owns a controller and
 * shares it. Otherwise from an own controller, opened by `@stoprocent/noble` in a process of its own
 * (`ble/scan.ts`) - but only when no other adapter holds that controller, because noble resets it
 * when it starts and the other adapter would lose it.
 *
 * Not one of the methods of the scheduled scan by default (`DEFAULT_AUTO_DETECT_METHODS`): on
 * Linux it needs `cap_net_raw` for node, which the ioBroker installer grants, and it keeps the
 * controller for half a minute.
 */
function discoverBle(self: MethodInstance): void {
    self.timeout = ~~self.timeout || 30000;

    const heard = new Map<string, BleAdvertisement>();
    /** Ends whichever source is in use; null when none is */
    let stopSource: (() => void) | null = null;
    /** Set by the first end of the scan - by its timer or by its source - so that it ends once */
    let ended = false;

    const hear = (raw: ProtocolData): void => {
        const advertisement = ble.toAdvertisement(raw);
        if (!advertisement) {
            return;
        }
        const known = heard.get(advertisement.address);
        if (known) {
            ble.mergeAdvertisement(known, advertisement);
        } else {
            heard.set(advertisement.address, advertisement);
        }
    };

    // Called by the scan timeout, and below when a source ends early. The devices are handed over
    // only now: every one of them is complete then, merged over all its packets.
    self.close = (): void => {
        if (ended) {
            return;
        }
        ended = true;
        const stop = stopSource;
        stopSource = null;
        stop?.();
        for (const advertisement of heard.values()) {
            self.addDevice(ble.bleDevice(advertisement));
        }
        heard.clear();
    };

    const endEarly = (reason?: string): void => {
        if (ended) {
            // the scan is over already, e.g. the scan process reports after it was stopped
            return;
        }
        if (reason) {
            self.adapter.log.info(`BLE: ${reason}`);
        }
        self.close();
        self.done();
    };

    const listenToGateway = (instance: string): void => {
        self.adapter.log.info(`BLE: listening through ${instance} for ${Math.round(self.timeout / 1000)} s`);
        ble.onGatewayPacket(hear);
        ble.GATEWAY_FILTERS.forEach((filter, index) => {
            self.adapter.sendTo(
                instance,
                'subscribe',
                { subscriptionId: `discovery-${index}`, filter, minIntervalMs: ble.GATEWAY_MIN_INTERVAL_MS },
                result => {
                    // every command answers { ok: true } or { error } (README of ble-gateway)
                    const error = result?.error;
                    if (error) {
                        self.adapter.log.warn(`BLE: ${instance} refused a subscription: ${error}`);
                    }
                },
            );
        });
        stopSource = (): void => {
            ble.onGatewayPacket(null);
            // without an id: every subscription of this instance
            self.adapter.sendTo(instance, 'unsubscribe', {});
        };
    };

    const listenWithOwnController = (): void => {
        let child: ChildProcess | null = null;
        try {
            child = fork(path.join(__dirname, 'ble', 'scan.js'), [String(self.timeout + 10000)], {
                stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
            });
        } catch (error) {
            return endEarly(`cannot start the scan process: ${(error as Error).message}`);
        }
        const scan = child;
        stopSource = (): void => {
            scan.removeAllListeners('exit');
            scan.kill();
        };

        scan.stderr?.on('data', (data: Buffer) =>
            self.adapter.log.debug(`BLE scan process: ${data.toString().trim()}`),
        );
        scan.on('message', (message: ProtocolData): void => {
            switch (message?.type) {
                case 'advertisement':
                    hear(message.advertisement);
                    break;
                case 'error':
                    self.adapter.log.warn(`BLE: ${message.message}`);
                    break;
                case 'state':
                    self.adapter.log.debug(`BLE: controller is ${message.state}`);
                    if (message.state === 'poweredOn') {
                        self.adapter.log.info(`BLE: listening for ${Math.round(self.timeout / 1000)} s`);
                    } else if (message.state === 'unauthorized') {
                        self.adapter.log.warn(
                            'BLE: no permission to use the Bluetooth controller. The ioBroker installer grants ' +
                                'node the capability cap_net_raw; after an update of Node.js that did not go ' +
                                'through "iob nodejs-update", "iob fix" grants it again.',
                        );
                        endEarly();
                    } else if (message.state === 'unsupported') {
                        endEarly('this host has no Bluetooth LE controller');
                    } else if (message.state === 'poweredOff') {
                        endEarly('the Bluetooth controller is switched off');
                    }
                    break;
            }
        });
        scan.on('error', error => endEarly(`scan process failed: ${error.message}`));
        scan.on('exit', code => endEarly(code ? `scan process ended with code ${code}` : undefined));
    };

    self.setTimeout(self.timeout);

    void (async (): Promise<void> => {
        try {
            const gateway = await ble.runningGateway(self.adapter);
            if (gateway) {
                return listenToGateway(gateway);
            }

            const users = await ble.controllerUsers(self.adapter);
            if (users.length) {
                return endEarly(
                    `the Bluetooth controller is in use by ${users.join(', ')}. ` +
                        'Install ble-gateway to share it with the scan.',
                );
            }

            try {
                require.resolve('@stoprocent/noble');
            } catch {
                return endEarly('the optional package @stoprocent/noble is not installed');
            }
            listenWithOwnController();
        } catch (error) {
            endEarly(`cannot start: ${(error as Error).message}`);
        }
    })();
}

export const browse = discoverBle;
export const type = 'ble';
export const source = 'ble';
export const timeout = 30000;
