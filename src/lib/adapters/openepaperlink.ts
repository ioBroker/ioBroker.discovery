import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice, ProtocolData } from '../types';

const adapterName = 'openepaperlink';

// OpenEPaperLink access points do not announce themselves via mDNS or SSDP. The adapter reads
// GET /sysinfo on port 80 of every access point (src/lib/ap/firmware.ts of ioBroker.openepaperlink).
// The AP firmware has answered it with these keys since version 2.0 (2023, handleSysinfoRequest in
// ESP32_AP-Flasher/src/ota.cpp of OpenEPaperLink/OpenEPaperLink, checked for 2.01b, 2.5, 2.82, 2.92
// and 3.01); later versions add more (ap_version, ap_typename, ...). All of them have to be there.
const SYSINFO_KEYS = ['alias', 'env', 'buildtime', 'buildversion', 'sha', 'psramsize', 'flashsize', 'rollback'];
const AP_PORT = 80;
const PROBE_TIMEOUT = 1400;
// main.js arms its watchdog with this value before it calls detect(), so it has to be larger than the probe
const DETECT_TIMEOUT = PROBE_TIMEOUT + 300;

/**
 * Does this /sysinfo answer come from an OpenEPaperLink access point?
 *
 * @param info the parsed body of /sysinfo
 */
export function isOeplSysinfo(info: ProtocolData): boolean {
    if (!info || typeof info !== 'object' || Array.isArray(info)) {
        return false;
    }
    return SYSINFO_KEYS.every(key => info[key] !== undefined) && typeof info.env === 'string';
}

function hasAp(instance: { native?: ProtocolData } | null, ip: string): boolean {
    const aps = instance?.native?.aps;
    return Array.isArray(aps) && aps.some(ap => ap?.host === ip);
}

function addAp(ip: string, info: ProtocolData, options: DetectOptions): boolean {
    if (tools.findInstance(options, adapterName, obj => hasAp(obj, ip))) {
        options.log.debug(`OpenEPaperLink AP ${ip} is already in an instance`);
        return false;
    }
    const alias = typeof info.alias === 'string' ? info.alias.trim() : '';
    const version = typeof info.buildversion === 'string' ? ` ${info.buildversion}` : '';
    const label = `OpenEPaperLink AP${version} ${alias ? `${alias} (${ip})` : ip}`;
    // One instance serves all access points: they are listed in native.aps (host, key optional).
    // The proposal may be a new instance, the copy of a configured one (_existing) or one this scan
    // already made; the adapter searches for access points only on request, so each of them gets the address -
    // and a configured instance is offered the access point as well (offerToConfigured), unlike the adapters
    // that find their devices themselves.
    tools.proposeSharedInstance(adapterName, label, options, { aps: [{ host: ip }] }, true);
    const proposal = tools.pendingProposal(options, adapterName);
    if (proposal && !hasAp(proposal, ip)) {
        proposal.native ||= {};
        if (!Array.isArray(proposal.native.aps)) {
            proposal.native.aps = [];
        }
        proposal.native.aps.push({ host: ip });
    }
    // every access point of the proposal counts as found, not only the first one
    return true;
}

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    let done = false;
    // tools.httpGet reports twice when a non-200 answer carries a body
    const finish = (found: boolean): void => {
        if (!done) {
            done = true;
            callback(null, found, ip);
        }
    };

    tools.httpGet(`http://${ip}:${AP_PORT}/sysinfo`, PROBE_TIMEOUT, (err, data): void => {
        if (err || !data) {
            return finish(false);
        }
        let info: ProtocolData;
        try {
            info = JSON.parse(data);
        } catch {
            return finish(false);
        }
        if (!isOeplSysinfo(info)) {
            return finish(false);
        }
        options.log.debug(`OpenEPaperLink AP detected at ${ip}`);
        finish(addAp(ip, info, options));
    });
}

export const type = ['ip'];
export const timeout = DETECT_TIMEOUT;
