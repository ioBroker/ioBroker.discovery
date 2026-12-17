import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice, DiscoveryInstance } from '../types';

const adapterName = 'mhi-wfrac';
// Confirmed with avahi-browse -rt _beaver._tcp on three WF-RAC units, 2026-12-13:
// <mac>._beaver._tcp.local, target <mac>.local, port 51443, empty TXT.
const deviceRegExp = /^([a-f0-9]{12})\._beaver\._tcp\.local\.?$/i;
const normalizeName = (name: unknown): string =>
    typeof name === 'string' ? name.replace(/\.$/, '').toLowerCase() : '';

function hasDevice(instance: DiscoveryInstance, ip: string): boolean {
    return (
        instance.common?.name === adapterName &&
        Array.isArray(instance.native?.devices) &&
        instance.native.devices.some((device: { ip?: string }) => device.ip === ip)
    );
}

function addInstance(ip: string, mac: string, options: DetectOptions): boolean {
    // Check every instance, including disabled devices, before proposing any changes.
    if ([...options.existingInstances, ...options.newInstances].some(instance => hasDevice(instance, ip))) {
        return false;
    }

    // Reuse this scan's proposal before findInstance hands out another copy of an existing instance.
    let instance = tools.pendingProposal(options, adapterName);
    if (!instance) {
        instance = tools.findInstance(options, adapterName);
        if (instance) {
            instance.comment ||= {};
            instance.comment.extended = [];
        } else {
            instance = {
                _id: tools.getNextInstanceID(adapterName, options),
                common: { name: adapterName },
                native: { devices: [] },
                comment: { add: [] },
            };
        }
        options.newInstances.push(instance);
    }

    instance.native ||= {};
    instance.native.devices ||= [];
    const name = `WF-RAC ${mac}`;
    instance.native.devices.push({ name, ip, enabled: true });
    instance.comment ||= {};
    const descriptions: string[] = instance._existing
        ? (instance.comment.extended ||= [])
        : (instance.comment.add ||= []);
    descriptions.push(`${name} (${ip})`);
    return true;
}

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    const mdns = device?._mdns;
    const instanceName = mdns?.PTR?.data;
    const match = typeof instanceName === 'string' && deviceRegExp.exec(instanceName);
    if (!ip || !match) {
        return callback(null, false, ip);
    }

    // Reflectors can repeat a unit's announcement from their own address. The core
    // merges records before detection; check all advertised IPv4 addresses, including datax.
    if (tools.mdnsValues(device, 'A', 'data').some(address => address !== ip)) {
        return callback(null, false, ip);
    }

    // Records can arrive separately. Validate the matching SRV when it is present;
    // a specific WF-RAC PTR announcement alone is enough to propose the adapter.
    if (
        mdns.SRV &&
        (normalizeName(mdns.SRV.name) !== normalizeName(instanceName) ||
            !mdns.SRV.data ||
            Number(mdns.SRV.data.port) !== 51443)
    ) {
        return callback(null, false, ip);
    }

    const found = addInstance(ip, match[1].toLowerCase(), options);
    if (found) {
        options.log.debug(`MHI WF-RAC device detected at ${ip}`);
    }
    callback(null, found, ip);
}

export const type = ['mdns'];
export const timeout = 1500;
