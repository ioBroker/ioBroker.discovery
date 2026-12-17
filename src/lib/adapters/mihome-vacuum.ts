import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const adapterName = 'mihome-vacuum';

// miIO devices announce `_miio._udp` with an instance name made of their model, dots replaced by dashes, and
// `_miio` plus the device id: `roborock-vacuum-s5_miio123456789._miio._udp.local`. python-miio reads the model
// the same way (miio/discovery.py: the part before the first `_`, dashes back to dots).
const MIIO_SERVICE = '_miio._udp';

// mihome-vacuum chooses its device library by the first part of the model (getManager() in its main.ts):
// robots of other makers (xtl, ijai, ...) are not supported, so they get no proposal.
const SUPPORTED_MAKERS = ['roborock', 'rockrobo', 'viomi', 'dreame', 'xiaomi'];

const VACUUM_NAME = /^([a-z0-9]+)-vacuum-([a-z0-9-]+)_miio/;

/**
 * The model of a vacuum robot mihome-vacuum supports, e.g. `xiaomi.vacuum.c102gl`, read out of the names it
 * announced over mDNS; an empty string for every other device.
 *
 * @param device the device as delivered by the mdns method
 */
export function vacuumModel(device: DiscoveryDevice): string {
    for (const name of tools.mdnsNames(device)) {
        const match = VACUUM_NAME.exec(name.toLowerCase());
        if (match && SUPPORTED_MAKERS.includes(match[1])) {
            return `${match[1]}.vacuum.${match[2].replace(/-/g, '.')}`;
        }
    }
    return '';
}

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    if (!tools.hasMdnsService(device, MIIO_SERVICE)) {
        return callback(null, false, ip);
    }
    const model = vacuumModel(device);
    if (!model) {
        return callback(null, false, ip);
    }

    // One instance per robot, addressed by `native.ip`
    if (tools.findInstance(options, adapterName, obj => obj.native?.ip === ip)) {
        return callback(null, false, ip);
    }

    options.log.debug(`Vacuum robot ${model} detected at ${ip}`);
    options.newInstances.push({
        _id: tools.getNextInstanceID(adapterName, options),
        common: { name: adapterName },
        native: { ip, model },
        comment: {
            add: [`${model} (${ip})`],
            // the local token is not announced
            text: 'Log in to the Xiaomi Cloud in the instance settings to fill in the token, or enter it there',
        },
    });
    callback(null, true, ip);
}

export const type = ['mdns'];
export const timeout = 1500;
