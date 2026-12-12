import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const adapterName = 'dirigera';

// The IKEA DIRIGERA hub announces `_ihsp._tcp`. ioBroker.dirigera ("Find hub") and the library it
// uses (lpgera/dirigera, mdnsDiscovery.ts) look for exactly this type. The old TRÅDFRI gateway
// announces `_coap._udp` instead, so the two are not mixed up.
const DIRIGERA_SERVICE = '_ihsp._tcp';

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    if (!tools.hasMdnsService(device, DIRIGERA_SERVICE)) {
        return callback(null, false, ip);
    }

    // One instance per hub, addressed by `native.host`. The access token is not known here: the user
    // pairs in the instance settings by pressing the action button on the hub.
    if (tools.findInstance(options, adapterName, obj => obj.native?.host === ip)) {
        return callback(null, false, ip);
    }

    options.log.debug(`IKEA DIRIGERA hub detected at ${ip}`);
    options.newInstances.push({
        _id: tools.getNextInstanceID(adapterName, options),
        common: { name: adapterName },
        native: { host: ip },
        comment: { add: ['IKEA DIRIGERA', ip] },
    });
    callback(null, true, ip);
}

export const type = ['mdns'];
export const timeout = 1500;
