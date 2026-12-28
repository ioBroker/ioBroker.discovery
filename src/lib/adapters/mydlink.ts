import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const adapterName = 'mydlink';

// Read out of the adapter's own auto detection (src/lib/autoDetect.ts of ioBroker.mydlink):
// newer devices (e.g. DSP-W115, DSP-W245) are controlled via websocket and announce `_dcp._tcp`,
// older devices (e.g. DSP-W215, DCH-S150) are HNAP devices on `_dhnap._tcp`.
const WEBSOCKET_SERVICE = '_dcp._tcp';
const HNAP_SERVICE = '_dhnap._tcp';

// Smart home devices of mydlink. D-Link routers and access points (DIR-, DAP-, COVR-) also speak HNAP.
const MYDLINK_MODEL = /^(DSP|DCH)-/i;

/**
 * Decide whether an HNAP device is a mydlink device.
 *
 * The TXT record says `mydlink=true`, but the mdns method only keeps the records of the answer
 * section, and the devices send TXT as additional record. So it is used only if it is there.
 * Otherwise the model is read from `/HNAP1/`, which some devices (e.g. DSP-W215) answer without
 * login. Others (e.g. DCH-S150) answer with an error, then the device is taken as well.
 */
async function isMydlinkHnapDevice(ip: string, device: DiscoveryDevice): Promise<boolean> {
    const txt = tools.mdnsTxt(device);
    if (Object.keys(txt).length) {
        return txt.mydlink === 'true';
    }
    let body: string | null = null;
    try {
        body = await tools.httpGet(`http://${ip}/HNAP1/`, 2000);
    } catch {
        // no answer without login
    }
    const model = body?.match(/<ModelName>([^<]*)<\/ModelName>/)?.[1];
    return !model || MYDLINK_MODEL.test(model);
}

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    const propose = (model?: string): void => {
        options.log.debug(`mydlink device ${model || ''} detected at ${ip}`);
        // The adapter detects the devices itself and offers them in its device manager, which also
        // asks for the PIN and stores it encrypted. So only the instance is proposed, without devices.
        tools.proposeSharedInstance(adapterName, model ? `${model} (${ip})` : ip, options);
        callback(null, true, ip);
    };

    if (tools.hasMdnsService(device, WEBSOCKET_SERVICE)) {
        return propose(tools.mdnsTxt(device).model);
    }
    if (!tools.hasMdnsService(device, HNAP_SERVICE)) {
        return callback(null, false, ip);
    }
    isMydlinkHnapDevice(ip, device)
        .then(isMydlink => (isMydlink ? propose(tools.mdnsTxt(device).model_number) : callback(null, false, ip)))
        .catch(() => callback(null, false, ip));
}

export const type = ['mdns'];
export const timeout = 3000;
