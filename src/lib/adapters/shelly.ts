import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const adapterName = 'shelly';

// Generation 1 announces itself on _http._tcp with a host name like `shelly1-A4CF12`,
// generation 2 and newer bring their own service type. Both start with `shelly`.
const SHELLY_SERVICE = '_shelly._tcp';
const SHELLY_NAME = /^shelly/i;

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    // Every name counts, not only the first: a Shelly the user renamed announces that name next to
    // its original one, in whichever order its packets came - seen on a Plug S Gen3 that answered
    // as `Boiler._http._tcp` and `shellyplugsg3-<id>._http._tcp` and with nothing else.
    const names = tools.mdnsNames(device);
    if (!tools.hasMdnsService(device, SHELLY_SERVICE) && !names.some(name => SHELLY_NAME.test(name))) {
        return callback(null, false, ip);
    }
    // the name the user gave it, if it has one - that is the first
    const name = names[0] || '';

    options.log.debug(`Shelly device detected at ${ip}`);
    // The shelly adapter reaches every device through one MQTT or CoAP instance and keeps no
    // per-device address, so one instance covers the whole network.
    tools.proposeSharedInstance(adapterName, name ? `${name} (${ip})` : ip, options);
    callback(null, true, ip);
}

export const type = ['mdns'];
export const timeout = 1500;
