import http from 'node:http';
import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice, ProtocolData } from '../types';

const adapterName = 'samsung_tizen';

// ioBroker.samsung_tizen (src/lib/discover.ts) finds its TVs by an SSDP search for
// `urn:samsung.com:device:RemoteControlReceiver:1` and confirms every answer with GET :8001/api/v2/.
// The upnp method searches `ssdp:all`, so here the cheap test is "any Samsung UPnP device"
// (a `urn:samsung.com:` type in ST, NT or USN, or Samsung in SERVER) and only those get the request.
const SAMSUNG_URN = 'urn:samsung.com:';
const SAMSUNG_SERVER = /samsung/i;

/** Port of the REST API that a Tizen TV answers without a token - also in standby */
const REST_PORT = 8001;
const PROBE_TIMEOUT = 1500;
const MAC_PATTERN = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/;

/** What `GET /api/v2/` of a Tizen TV answers - only the fields used here */
interface DeviceInfo {
    OS?: string;
    type?: string;
    name?: string;
    modelName?: string;
    wifiMac?: string;
    TokenAuthSupport?: string;
}

function isSamsung(upnp: ProtocolData): boolean {
    return (
        [upnp.ST, upnp.NT, upnp.USN].some(value => typeof value === 'string' && value.includes(SAMSUNG_URN)) ||
        (typeof upnp.SERVER === 'string' && SAMSUNG_SERVER.test(upnp.SERVER))
    );
}

function isTizenTv(device: DeviceInfo | undefined): device is DeviceInfo {
    return !!device && (device.OS === 'Tizen' || /samsung/i.test(device.type ?? ''));
}

/**
 * Read the device info of the TV. Resolves with null if nothing answers or it is not a Tizen TV - the same
 * test as `readDeviceInfo()` of the adapter, so discovery proposes exactly the TVs its setup wizard finds.
 */
function readDeviceInfo(ip: string): Promise<DeviceInfo | null> {
    return new Promise<DeviceInfo | null>(resolve => {
        // `agent: false`: the TV closes the connection after every answer, a kept-alive socket would fail
        const req = http.get(
            { host: ip, port: REST_PORT, path: '/api/v2/', timeout: PROBE_TIMEOUT, agent: false },
            res => {
                if (res.statusCode !== 200) {
                    res.resume();
                    return resolve(null);
                }
                let body = '';
                res.setEncoding('utf8');
                res.on('data', chunk => {
                    body += chunk;
                    if (body.length > 64 * 1024) {
                        req.destroy(); // not the small JSON of a TV
                    }
                });
                res.on('end', () => {
                    try {
                        const device = (JSON.parse(body) as { device?: DeviceInfo }).device;
                        resolve(isTizenTv(device) ? device : null);
                    } catch {
                        resolve(null);
                    }
                });
                res.on('error', () => resolve(null));
            },
        );
        // the whole probe ends after PROBE_TIMEOUT, not only an idle socket - the watchdog comes 500 ms later
        const timer = setTimeout(() => req.destroy(), PROBE_TIMEOUT);
        req.on('timeout', () => req.destroy());
        req.on('error', () => resolve(null));
        // comes after the 'end' of a complete answer; settles a request that was cut off in any other way
        req.on('close', () => {
            clearTimeout(timer);
            resolve(null);
        });
    });
}

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    if (!device._upnp?.some(isSamsung)) {
        return callback(null, false, ip);
    }

    // One instance per TV, addressed by `native.ipAddress`. The adapter talks to it already - leave it alone.
    const configured = (): boolean => !!tools.findInstance(options, adapterName, obj => obj.native?.ipAddress === ip);
    if (configured()) {
        return callback(null, false, ip);
    }

    void readDeviceInfo(ip).then(tv => {
        if (!tv || configured()) {
            return callback(null, false, ip);
        }
        // Same choice as the setup wizard of the adapter: TVs that hand out a token are reached with wss on
        // 8002, the others without TLS on 8001 (the adapter's option for that is `http`). The token itself
        // needs the user at the TV - pairing is done in the instance settings (tab "Setup"). Every native
        // value of this adapter is a string.
        const secure = tv.TokenAuthSupport === 'true';
        const mac = (tv.wifiMac ?? '').toLowerCase();
        const name = tv.name || 'Samsung TV';
        options.log.debug(`Samsung Tizen TV ${name} detected at ${ip}`);
        options.newInstances.push({
            _id: tools.getNextInstanceID(adapterName, options),
            common: { name: adapterName },
            native: {
                ipAddress: ip,
                protocol: secure ? 'wss' : 'http',
                port: secure ? '8002' : '8001',
                // the MAC address lets the adapter wake the TV via Wake-on-LAN; '0' switches that off
                macAddress: MAC_PATTERN.test(mac) ? mac : '0',
            },
            comment: { add: [tv.modelName ? `${name} (${tv.modelName})` : name, ip] },
        });
        callback(null, true, ip);
    });
}

export const type = ['upnp'];
export const timeout = PROBE_TIMEOUT + 500;
