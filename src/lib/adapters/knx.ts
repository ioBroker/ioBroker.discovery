import * as dgram from 'node:dgram';
import * as os from 'node:os';
import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice, DiscoveryLogger } from '../types';

const adapterName = 'knx';

// KNXnet/IP search, as KNXUltimate sends it (KNXClient.sendSearchRequestMessage(), the library of openknx) and as
// openknx.ts of this adapter does: one SEARCH_REQUEST per own interface to the KNX multicast group, naming the
// endpoint to answer to; every KNXnet/IP server answers with a SEARCH_RESPONSE. Nothing is opened on the gateway.
// Up to 5.8 this module sent a CONNECT_REQUEST to 255.255.255.255 instead - without SO_BROADCAST, so Linux refused
// it with EACCES on every scan (#504); allowed, it would have opened a tunnel on every gateway of the network.
const KNX_MULTICAST = '224.0.23.12';
const KNX_PORT = 3671;
const SEARCH_REQUEST = 0x0201;
const SEARCH_RESPONSE = 0x0202;
// DIB types and the service family a tunnelling client like the knx adapter needs (KNXConstants.ts of KNXUltimate)
const DEVICE_INFO = 0x01;
const SUPP_SVC_FAMILIES = 0x02;
const TUNNELLING = 0x04;
const HEADER_LENGTH = 6;
const HPAI_LENGTH = 8;
// DIB device info: length, type, medium, status, individual address (2), project id (2), serial number (6),
// multicast address (4), MAC address (6), friendly name (30) - DeviceInfo.createFromBuffer() of KNXUltimate
const DEVICE_INFO_LENGTH = 0x36;
const NAME_OFFSET = 24;
const NAME_LENGTH = 30;

const SEARCH_TIME = 1000;

/** A KNXnet/IP server, as its SEARCH_RESPONSE describes it */
export interface KnxGateway {
    /** address of its control endpoint */
    ip: string;
    port: number;
    /** its friendly name, may be empty */
    name: string;
    /** its own individual address, e.g. `1.1.0` */
    address: string;
    /** whether it offers tunnelling - a SEARCH_RESPONSE without service families is taken to */
    tunnelling: boolean;
}

/** Where a search goes; the tests use a unicast address and a port of their own */
export interface SearchTarget {
    address: string;
    port: number;
}

/**
 * The SEARCH_REQUEST: header and the HPAI of the endpoint the answers go to.
 *
 * @param ip own address the answers go to
 * @param port own UDP port the answers go to
 */
export function searchRequest(ip: string, port: number): Buffer {
    const request = Buffer.alloc(HEADER_LENGTH + HPAI_LENGTH);
    request.writeUInt8(HEADER_LENGTH, 0);
    request.writeUInt8(0x10, 1); // KNXnet/IP 1.0
    request.writeUInt16BE(SEARCH_REQUEST, 2);
    request.writeUInt16BE(request.length, 4);
    request.writeUInt8(HPAI_LENGTH, 6);
    request.writeUInt8(0x01, 7); // IPv4 UDP
    ip.split('.').forEach((part, i) => request.writeUInt8(parseInt(part, 10) & 0xff, 8 + i));
    request.writeUInt16BE(port, 12);
    return request;
}

/**
 * Reads a SEARCH_RESPONSE; null for anything else.
 *
 * @param message the datagram
 * @param sender address it came from, used when the server names no address of its own (behind NAT)
 */
export function parseSearchResponse(message: Buffer, sender: string): KnxGateway | null {
    const dib = HEADER_LENGTH + HPAI_LENGTH;
    if (
        message.length < dib + DEVICE_INFO_LENGTH ||
        message[0] !== HEADER_LENGTH ||
        message[1] !== 0x10 ||
        message.readUInt16BE(2) !== SEARCH_RESPONSE ||
        message[6] !== HPAI_LENGTH ||
        message[dib] !== DEVICE_INFO_LENGTH ||
        message[dib + 1] !== DEVICE_INFO
    ) {
        return null;
    }

    let ip = `${message[8]}.${message[9]}.${message[10]}.${message[11]}`;
    if (ip === '0.0.0.0') {
        ip = sender;
    }
    const individual = message.readUInt16BE(dib + 4);
    let name = message.subarray(dib + NAME_OFFSET, dib + NAME_OFFSET + NAME_LENGTH).toString('latin1');
    if (name.includes('\0')) {
        name = name.substring(0, name.indexOf('\0'));
    }

    // DIB supported service families: pairs of family id and version
    let tunnelling = true;
    let offset = dib + DEVICE_INFO_LENGTH;
    while (offset + 2 <= message.length) {
        const length = message[offset];
        if (length < 2 || offset + length > message.length) {
            break;
        }
        if (message[offset + 1] === SUPP_SVC_FAMILIES) {
            tunnelling = false;
            for (let i = offset + 2; i + 1 < offset + length; i += 2) {
                if (message[i] === TUNNELLING) {
                    tunnelling = true;
                }
            }
            break;
        }
        offset += length;
    }

    return {
        ip,
        port: message.readUInt16BE(12) || KNX_PORT,
        name: name.trim(),
        address: `${individual >> 12}.${(individual >> 8) & 0x0f}.${individual & 0xff}`,
        tunnelling,
    };
}

/**
 * Sends a SEARCH_REQUEST from every given own address and collects the answers for `time` ms. A failure is
 * a debug message only: a host without the route or the right to send it simply finds nothing.
 *
 * @param addresses own IPv4 addresses to search from
 * @param target the KNX multicast group, or another address in the tests
 * @param time how long to listen
 * @param log logger
 * @param callback called once, with every server that answered
 */
export function searchGateways(
    addresses: string[],
    target: SearchTarget,
    time: number,
    log: DiscoveryLogger,
    callback: (gateways: KnxGateway[]) => void,
): void {
    const gateways: KnxGateway[] = [];
    const sockets: dgram.Socket[] = [];
    const close = (socket: dgram.Socket): void => {
        try {
            socket.close();
        } catch {
            // already closed
        }
    };

    for (const address of addresses) {
        const socket = dgram.createSocket('udp4');
        sockets.push(socket);
        socket.on('error', err => {
            log.debug(`KNX search from ${address}: ${err.message}`);
            close(socket);
        });
        socket.on('message', (message, remote): void => {
            const gateway = parseSearchResponse(message, remote.address);
            if (gateway && !gateways.some(known => known.ip === gateway.ip && known.port === gateway.port)) {
                gateways.push(gateway);
            }
        });
        socket.bind(0, address, (): void => {
            try {
                if (target.address === KNX_MULTICAST) {
                    socket.setMulticastInterface(address);
                }
                socket.send(searchRequest(address, socket.address().port), target.port, target.address, err => {
                    if (err) {
                        log.debug(`KNX search from ${address}: ${err.message}`);
                    }
                });
            } catch (err) {
                log.debug(`KNX search from ${address}: ${(err as Error).message}`);
            }
        });
    }

    setTimeout((): void => {
        sockets.forEach(close);
        callback(gateways);
    }, time);
}

/**
 * Proposes a knx instance for a gateway that offers tunnelling and has none yet.
 *
 * @param gateway the server as its SEARCH_RESPONSE describes it
 * @param options detection options
 */
export function proposeGateway(gateway: KnxGateway, options: DetectOptions): boolean {
    if (!gateway.tunnelling) {
        options.log.debug(`KNX server ${gateway.ip} offers no tunnelling`);
        return false;
    }
    // also matches a proposal of this scan, so a gateway answering on two interfaces is proposed once
    if (tools.findInstance(options, adapterName, obj => obj.native?.gwip === gateway.ip)) {
        return false;
    }

    const title = `KNX-LAN GW (${gateway.ip}:${gateway.port})`;
    options.newInstances.push({
        _id: tools.getNextInstanceID(adapterName, options),
        common: {
            name: adapterName,
            title,
            licenseUrl: 'https://raw.githubusercontent.com/ioBroker/ioBroker.knx/master/LICENSE',
        },
        native: {
            gwip: gateway.ip,
            gwipport: gateway.port,
            eibadr: '1.1.1',
        },
        comment: {
            add: [gateway.name ? `${title} - ${gateway.name}` : title],
            showConfig: true,
            license: 'CC-BY-NC-4.0',
        },
    });
    return true;
}

/** The IPv4 addresses of this host, loopback excluded */
function ownAddresses(): string[] {
    const addresses: string[] = [];
    for (const list of Object.values(os.networkInterfaces())) {
        for (const address of list || []) {
            if (address.family === 'IPv4' && !address.internal) {
                addresses.push(address.address);
            }
        }
    }
    return addresses;
}

export function detect(ip: string, _device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    // ip is the 255.255.255.255 of the udp method: the search covers every own interface itself
    searchGateways(ownAddresses(), { address: KNX_MULTICAST, port: KNX_PORT }, SEARCH_TIME, options.log, gateways => {
        let found = false;
        for (const gateway of gateways) {
            if (proposeGateway(gateway, options)) {
                found = true;
            }
        }
        callback(null, found, ip);
    });
}

export const type = ['udp'];
// main.js arms its watchdog with this value *before* it calls detect(), so it has to be larger than the search
export const timeout = SEARCH_TIME + 300;
