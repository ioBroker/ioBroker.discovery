/**
 * The DNS packets of the mdns method: one question out, the answer section in.
 *
 * Hand-built like the other frames of this adapter. Until 5.11 `mdns-discovery` did this with
 * dns-packet 1.x; both are unmaintained, and `ip` and `debug` came with them as known
 * vulnerabilities. What a record looks like here is what that library delivered, because the
 * detection modules read it that way - above all TXT, which stays one raw buffer of
 * length-prefixed strings (see `tools.mdnsTxt()`).
 *
 * Everything that is decoded comes from the network, so nothing in a packet is trusted: a read
 * past the end throws, and a compression pointer may only point backwards, which is what ends a
 * loop. The caller drops such a packet.
 */

const HEADER_LENGTH = 12;
const TYPE_PTR = 12;
/** Class IN with the top bit set: the answer may come as unicast (RFC 6762, 5.4) */
const CLASS_IN_UNICAST = 0x8001;
/** Longest name on the wire, RFC 1035, 2.3.4 */
const MAX_NAME_LENGTH = 255;

const TYPE_NAMES: Record<number, string> = {
    1: 'A',
    2: 'NS',
    5: 'CNAME',
    12: 'PTR',
    13: 'HINFO',
    16: 'TXT',
    28: 'AAAA',
    33: 'SRV',
    41: 'OPT',
    47: 'NSEC',
};

/** The payload of an SRV record */
export interface SrvData {
    priority: number;
    weight: number;
    port: number;
    target: string;
}

export interface DnsAnswer {
    name: string;
    /** `PTR`, `SRV`, `TXT`, `A`, ... or `UNKNOWN_<number>` */
    type: string;
    /** Text for names and addresses, an object for SRV, and the raw bytes for everything else */
    data: string | SrvData | Buffer;
}

/**
 * Build a query with a single PTR question.
 *
 * @param name what to ask for, e.g. `_http._tcp.local`
 */
export function encodeQuery(name: string): Buffer {
    const labels = name
        .split('.')
        .filter(Boolean)
        .map(label => Buffer.from(label));
    const header = Buffer.alloc(HEADER_LENGTH);
    header.writeUInt16BE(1, 4); // one question
    const tail = Buffer.alloc(5); // the empty label that ends the name, type and class
    tail.writeUInt16BE(TYPE_PTR, 1);
    tail.writeUInt16BE(CLASS_IN_UNICAST, 3);
    return Buffer.concat([header, ...labels.flatMap(label => [Buffer.from([label.length]), label]), tail]);
}

/** Read a name and tell where the data after it starts. The root is `.` */
function readName(packet: Buffer, start: number): { name: string; end: number } {
    const labels: string[] = [];
    let length = 0;
    let pos = start;
    let segment = start;
    let end = -1;

    for (;;) {
        const size = packet.readUInt8(pos);
        if (size >= 0xc0) {
            const target = packet.readUInt16BE(pos) & 0x3fff;
            if (end === -1) {
                end = pos + 2;
            }
            if (target >= segment) {
                throw new RangeError('Compression pointer does not point backwards');
            }
            pos = segment = target;
            continue;
        }
        pos++;
        if (!size) {
            break;
        }
        length += size + 1;
        if (size > 63 || length > MAX_NAME_LENGTH || pos + size > packet.length) {
            throw new RangeError('Invalid name');
        }
        labels.push(packet.toString('utf8', pos, pos + size));
        pos += size;
    }
    return { name: labels.join('.') || '.', end: end === -1 ? pos : end };
}

function readIpv6(data: Buffer): string {
    const groups: string[] = [];
    for (let i = 0; i < 16; i += 2) {
        groups.push(data.readUInt16BE(i).toString(16));
    }
    return groups
        .join(':')
        .replace(/(^|:)0(:0)*:0(:|$)/, '$1::$3')
        .replace(/:{3,4}/, '::');
}

function readData(packet: Buffer, type: string, start: number, end: number): DnsAnswer['data'] {
    const data = packet.subarray(start, end);
    switch (type) {
        case 'A':
            return [0, 1, 2, 3].map(i => data.readUInt8(i)).join('.');
        case 'AAAA':
            return readIpv6(data);
        case 'PTR':
        case 'CNAME':
        case 'NS':
            return readName(packet, start).name;
        case 'SRV':
            return {
                priority: data.readUInt16BE(0),
                weight: data.readUInt16BE(2),
                port: data.readUInt16BE(4),
                target: readName(packet, start + 6).name,
            };
        default:
            return data;
    }
}

/**
 * The records of the answer section. The authority and the additional section are not read.
 *
 * @param packet the payload of the datagram
 * @throws {RangeError} when the packet is malformed or cut off
 */
export function decodeAnswers(packet: Buffer): DnsAnswer[] {
    const questions = packet.readUInt16BE(4);
    const count = packet.readUInt16BE(6);
    let pos = HEADER_LENGTH;

    for (let i = 0; i < questions; i++) {
        pos = readName(packet, pos).end + 4; // type and class
    }

    const answers: DnsAnswer[] = [];
    for (let i = 0; i < count; i++) {
        const { name, end } = readName(packet, pos);
        const typeNumber = packet.readUInt16BE(end);
        const type = TYPE_NAMES[typeNumber] || `UNKNOWN_${typeNumber}`;
        // class (2 bytes) and time to live (4 bytes) are skipped
        const start = end + 10;
        pos = start + packet.readUInt16BE(end + 8);
        if (pos > packet.length) {
            throw new RangeError('Record is cut off');
        }
        answers.push({ name, type, data: readData(packet, type, start, pos) });
    }
    return answers;
}
