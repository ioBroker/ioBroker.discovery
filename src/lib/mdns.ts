import { isIPv4 } from 'node:net';
import type { DiscoveryDevice, ProtocolData } from './types';

const normalize = (name: string): string => name.replace(/\.$/, '').toLowerCase();

/** Resolve DNS-SD instances to their advertised addresses, including reflected and split packets. */
export function createMdnsResolver(addDevice: (device: DiscoveryDevice) => void): (packet: ProtocolData) => void {
    const ptrs = new Map<string, ProtocolData>();
    const services = new Map<string, ProtocolData>();
    const texts = new Map<string, ProtocolData>();
    const addresses = new Map<string, Map<string, ProtocolData>>();
    const emitted = new Map<string, string>();

    return packet => {
        for (const record of [...(packet.answers || []), ...(packet.additionals || [])]) {
            if (typeof record.name !== 'string' || record.ttl === 0) {
                continue;
            }
            const name = normalize(record.name);
            const value = { name: record.name, data: record.data };
            if (record.type === 'PTR' && typeof record.data === 'string') {
                ptrs.set(normalize(record.data), value);
            } else if (record.type === 'SRV' && typeof record.data?.target === 'string') {
                services.set(name, value);
            } else if (record.type === 'TXT') {
                texts.set(name, value);
            } else if (record.type === 'A' && typeof record.data === 'string' && isIPv4(record.data)) {
                if (!addresses.has(name)) {
                    addresses.set(name, new Map());
                }
                addresses.get(name)!.set(record.data, value);
            }
        }

        for (const [name, ptr] of ptrs) {
            const srv = services.get(name);
            if (!srv) {
                continue;
            }
            for (const [ip, address] of addresses.get(normalize(srv.data.target)) || []) {
                const mdns = {
                    ip,
                    PTR: ptr,
                    SRV: srv,
                    A: address,
                    ...(texts.has(name) ? { TXT: texts.get(name) } : {}),
                };
                const key = `${name}/${ip}`;
                const signature = JSON.stringify(mdns);
                if (emitted.get(key) !== signature) {
                    emitted.set(key, signature);
                    addDevice({ _addr: ip, _name: srv.data.target, _mdns: mdns });
                }
            }
        }
    };
}
