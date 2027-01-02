import * as dgram from 'node:dgram';
import { networkInterfaces } from 'node:os';

import type { ProtocolData } from '../../types';
import { decodeAnswers, encodeQuery, type DnsAnswer } from './packet';

const MDNS_PORT = 5353;
const MDNS_ADDRESS = '224.0.0.251';
const MDNS_TTL = 64;

/** One record of an answer: `{ ip, type: 'answer', name, PTR: { name, data } }` */
export type MdnsEntry = ProtocolData;

export interface MdnsOptions {
    /** What to ask for, e.g. `_http._tcp.local`. Every name is a query of its own */
    names: string[];
    /** Called for every record, also for those nobody asked for */
    onEntry: (entry: MdnsEntry) => void;
    /** A network interface that cannot be used. The others go on */
    onError?: (address: string, error: Error) => void;
}

/** IPv4 addresses of this host that are worth listening on */
function ownAddresses(): string[] {
    return Object.values(networkInterfaces())
        .flatMap(addresses => addresses || [])
        .filter(({ family, internal }) => family === 'IPv4' && !internal)
        .map(({ address }) => address);
}

/**
 * What the mdns method reports for the answers of one packet: one entry per record.
 *
 * `name` is the one of the first record, so all entries of a packet carry the same.
 *
 * @param answers the answer section of the packet
 * @param ip the address the packet came from
 */
export function toEntries(answers: DnsAnswer[], ip: string): MdnsEntry[] {
    return answers.map(({ name, type, data }) => ({
        ip,
        type: 'answer',
        name: answers[0].name,
        [type]: { name, data },
    }));
}

/**
 * Ask for services over multicast DNS, on every network interface, and listen until closed.
 *
 * @param options what to ask for and whom to tell
 * @returns a function that closes the sockets
 */
export function openMdns(options: MdnsOptions): () => void {
    const queries = options.names.map(encodeQuery);

    const sockets = ownAddresses().map(address => {
        const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

        socket.on('error', error => options.onError?.(address, error));
        socket.on('message', (message, { address: sender }) => {
            let answers: DnsAnswer[];
            try {
                answers = decodeAnswers(message);
            } catch {
                return; // not a DNS packet, or a broken one
            }
            toEntries(answers, sender).forEach(options.onEntry);
        });
        socket.on('listening', () => {
            try {
                socket.setMulticastTTL(MDNS_TTL);
                socket.setMulticastLoopback(true);
                socket.setTTL(MDNS_TTL);
                socket.addMembership(MDNS_ADDRESS, address);
            } catch (e) {
                // The queries allow a unicast answer, so this interface is not lost. Thrown from here, the
                // error would end the adapter
                options.onError?.(address, e as Error);
            }
            for (const query of queries) {
                // without the callback, a failed send would be an `error` event per query
                socket.send(query, MDNS_PORT, MDNS_ADDRESS, () => {});
            }
        });
        socket.bind(MDNS_PORT, address);
        return socket;
    });

    return () => sockets.splice(0).forEach(socket => socket.close());
}
