import * as dns from 'node:dns';
import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const adapterName = 'victron-cerbo';
const MQTT_PORT = 1883;
const HOSTNAMES = ['venus.local', 'cerbo.local', 'cerbogx.local'];

function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    let resolved = false;
    let pending = HOSTNAMES.length;

    const done = (): void => {
        if (!--pending && !resolved) {
            callback(null, false, ip);
        }
    };

    for (const hostname of HOSTNAMES) {
        dns.lookup(hostname, { family: 4 }, (err, address): void => {
            if (resolved) {
                return;
            }
            if (err || !address) {
                return done();
            }

            options.log.debug(`${adapterName}: ${hostname} resolved to ${address}`);

            // Verify MQTT port is open
            tools.testPort(address, MQTT_PORT, 2000, (err, found): void => {
                if (resolved) {
                    return;
                }
                if (!found) {
                    return done();
                }

                resolved = true;

                // Check if instance already exists for this host. The adapter keeps the address of the
                // GX device in `mqttHost` - it has since 0.0.1 (io-package.json of ioBroker.victron-cerbo)
                const instance = tools.findInstance(options, adapterName, obj => obj.native.mqttHost === address);
                if (instance) {
                    options.log.debug(`${adapterName}: instance already exists for ${address}`);
                    callback(null, false, ip);
                    return;
                }

                options.log.info(`${adapterName}: Victron device found at ${address} (${hostname})`);
                options.newInstances.push({
                    _id: tools.getNextInstanceID(adapterName, options),
                    common: {
                        name: adapterName,
                        title: `Victron Cerbo GX (${address})`,
                    },
                    native: {
                        mqttHost: address,
                    },
                    comment: {
                        add: [`Victron Cerbo GX (${hostname} / ${address})`],
                    },
                });
                callback(null, true, ip);
            });
        });
    }
}

export { detect };
export const type = ['once'];
export const timeout = 5000;
