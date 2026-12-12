import * as tools from '../tools';
import * as dgram from 'node:dgram';
import * as net from 'node:net';
import type { DetectCallback, DetectOptions, DiscoveryDevice, ProtocolData } from '../types';

const adapterName = 'goodwe';
const GOODWE_UDP_PORT = 8899;
const GOODWE_TIMEOUT = 700;
// connect and answer together; a closed port refuses at once
const GOODWE_TCP_TIMEOUT = 1000;
// main.js arms its own watchdog with exports.timeout before it calls detect(), so the
// exported value has to be larger than both internal ones together. With the watchdog at
// the same value it always wins the race and an answer close to the limit is thrown away.
const GOODWE_DETECT_TIMEOUT = GOODWE_TIMEOUT + GOODWE_TCP_TIMEOUT + 300;

/** Modbus TCP port of the WiFi/LAN dongle 2.0; an object so that tests can use a free port */
export const ports = { tcp: 502 };

// GoodWe API v1.7, 4.1: AP -> inverter "query ID info" packet.
// Header 0xAA 0x55, from AP 0xC0 to inverter 0x7F, control 0x01, function 0x02,
// no payload, followed by the 16 bit sum of all preceding bytes.
const ID_INFO_REQUEST = buildIdInfoRequest();

// The WiFi/LAN dongle 2.0 connected by LAN does not answer on UDP 8899, only on Modbus TCP.
// One read of the serial number (35003, 8 registers) and the model name (35011, 5 registers)
// from unit 0xF7, as the goodwe adapter reads them.
const MODBUS_UNIT = 0xf7;
const MODBUS_READ_HOLDING = 0x03;
const SERIAL_REGISTER = 35003;
const SERIAL_AND_MODEL_REGISTERS = 13;
const MODBUS_TRANSACTION = 0x4757; // "GW" - any value works, the answer has to repeat it
// MBAP header (6) + unit, function code and byte count (3) + register data
const MODBUS_ANSWER_LENGTH = 9 + SERIAL_AND_MODEL_REGISTERS * 2;
const MODBUS_EXCEPTION_LENGTH = 9;

interface IdInfo {
    modelName: string;
    serialNumber: string;
}

function checksum16(data: ProtocolData, start: number, length: number): number {
    let checksum = 0;

    for (let index = start; index < start + length; index++) {
        checksum += data[index];
    }

    return checksum & 0xffff;
}

export function buildIdInfoRequest(): Buffer<ArrayBuffer> {
    const request = Buffer.from([0xaa, 0x55, 0xc0, 0x7f, 0x01, 0x02, 0x00, 0x00, 0x00]);
    const checksum = checksum16(request, 0, request.length - 2);

    request[request.length - 2] = checksum >> 8;
    request[request.length - 1] = checksum & 0xff;

    return request;
}

export function isIdInfoResponse(data: ProtocolData): boolean {
    if (!Buffer.isBuffer(data) || data.length < 73) {
        return false;
    }

    const expected = checksum16(data, 0, data.length - 2);
    const actual = (data[data.length - 2] << 8) + data[data.length - 1];

    return (
        actual === expected &&
        data[0] === 0xaa &&
        data[1] === 0x55 &&
        data[2] === 0x7f &&
        data[3] === 0xc0 &&
        data[4] === 0x01 &&
        data[5] === 0x82
    );
}

function readAscii(data: ProtocolData, start: number, length: number): string {
    return data
        .slice(start, start + length)
        .toString('ascii')
        .replace(/\0/g, '')
        .trim();
}

export function buildModbusRequest(): Buffer<ArrayBuffer> {
    const request = Buffer.alloc(12);

    request.writeUInt16BE(MODBUS_TRANSACTION, 0);
    request.writeUInt16BE(0, 2); // protocol id
    request.writeUInt16BE(6, 4); // length of unit id and PDU
    request[6] = MODBUS_UNIT;
    request[7] = MODBUS_READ_HOLDING;
    request.writeUInt16BE(SERIAL_REGISTER, 8);
    request.writeUInt16BE(SERIAL_AND_MODEL_REGISTERS, 10);

    return request;
}

/**
 * Serial number and model name from the answer to {@link buildModbusRequest}, or null when the
 * answer does not fit it. Another Modbus device on port 502 that answers unit 0xF7 at all still
 * has to return a printable serial number - the same check the goodwe adapter makes.
 *
 * @param data the complete answer, MBAP header included
 */
export function parseModbusAnswer(data: ProtocolData): IdInfo | null {
    if (
        !Buffer.isBuffer(data) ||
        data.length !== MODBUS_ANSWER_LENGTH ||
        data.readUInt16BE(0) !== MODBUS_TRANSACTION ||
        data.readUInt16BE(2) !== 0 ||
        data.readUInt16BE(4) !== MODBUS_ANSWER_LENGTH - 6 ||
        data[6] !== MODBUS_UNIT ||
        data[7] !== MODBUS_READ_HOLDING ||
        data[8] !== SERIAL_AND_MODEL_REGISTERS * 2
    ) {
        return null;
    }

    const serialNumber = readAscii(data, 9, 16);

    if (!/^[\x21-\x7e]+$/.test(serialNumber)) {
        return null;
    }

    return { serialNumber, modelName: readAscii(data, 25, 10) };
}

function addInstance(ip: string, idInfo: IdInfo, transport: 'udp' | 'tcp', options: DetectOptions): boolean {
    const details = [idInfo.modelName, idInfo.serialNumber].filter(part => part).join(' ');

    options.newInstances.push({
        _id: tools.getNextInstanceID(adapterName, options),
        common: {
            name: adapterName,
            title: details ? `GoodWe ${details} (${ip})` : `GoodWe inverter (${ip})`,
        },
        native: {
            ipAddr: ip,
            transport,
        },
        comment: {
            add: ['read your GoodWe ET/EH/BH/BT inverter over the local network'],
        },
    });

    return true;
}

/** Sends the ID info request to UDP 8899; answers with model and serial, or null after the timeout */
function probeUdp(ip: string, options: DetectOptions, callback: (idInfo: IdInfo | null) => void): void {
    const socket = dgram.createSocket('udp4');
    let timeout: NodeJS.Timeout | null = null;
    let done = false;

    function finish(idInfo: IdInfo | null): void {
        if (done) {
            return;
        }

        done = true;

        if (timeout) {
            clearTimeout(timeout);
            timeout = null;
        }

        try {
            socket.close((): void => callback(idInfo));
        } catch (e) {
            options.log.debug(`GoodWe socket close failed for ${ip}: ${e}`);
            callback(idInfo);
        }
    }

    timeout = setTimeout((): void => {
        options.log.debug(`GoodWe UDP timeout reached for ${ip}`);
        finish(null);
    }, GOODWE_TIMEOUT);

    socket.on('error', err => {
        options.log.debug(`GoodWe socket error for ${ip}: ${err}`);
        finish(null);
    });

    socket.on('message', (message, remote): void => {
        // the socket is not bound to a peer, so answers of other hosts can arrive here as well
        if (remote.address !== ip) {
            options.log.debug(`GoodWe ignored a UDP answer of ${remote.address} while probing ${ip}`);
            return;
        }

        if (!isIdInfoResponse(message)) {
            options.log.debug(`GoodWe ignored a non matching UDP answer from ${ip}`);
            return;
        }

        finish({ modelName: readAscii(message, 12, 10), serialNumber: readAscii(message, 38, 16) });
    });

    socket.send(ID_INFO_REQUEST, GOODWE_UDP_PORT, ip, err => {
        if (err) {
            options.log.debug(`GoodWe request to ${ip} failed: ${err}`);
            finish(null);
        }
    });
}

/**
 * Opens one connection to the Modbus TCP port, sends one register read and closes it again.
 * A device that serves a single Modbus client loses its own client for that moment, which is
 * why this only runs when UDP stayed silent.
 */
function probeModbusTcp(ip: string, options: DetectOptions, callback: (idInfo: IdInfo | null) => void): void {
    const socket = net.connect({ host: ip, port: ports.tcp });
    let received = Buffer.alloc(0);
    let timeout: NodeJS.Timeout | null = null;
    let done = false;

    function finish(idInfo: IdInfo | null): void {
        if (done) {
            return;
        }

        done = true;

        if (timeout) {
            clearTimeout(timeout);
            timeout = null;
        }

        socket.destroy();
        callback(idInfo);
    }

    timeout = setTimeout((): void => {
        options.log.debug(`GoodWe Modbus TCP timeout reached for ${ip}`);
        finish(null);
    }, GOODWE_TCP_TIMEOUT);

    socket.on('connect', (): void => {
        socket.write(buildModbusRequest());
    });

    socket.on('data', (chunk: Buffer): void => {
        received = Buffer.concat([received, chunk]);

        const exception = received.length >= MODBUS_EXCEPTION_LENGTH && (received[7] & 0x80) !== 0;

        if (received.length < MODBUS_ANSWER_LENGTH && !exception) {
            return;
        }

        const idInfo = exception ? null : parseModbusAnswer(received);

        if (!idInfo) {
            options.log.debug(`GoodWe ignored a non matching Modbus TCP answer from ${ip}`);
        }

        finish(idInfo);
    });

    socket.on('error', err => {
        options.log.debug(`GoodWe Modbus TCP error for ${ip}: ${err}`);
        finish(null);
    });

    socket.on('close', (): void => finish(null));
}

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    // An inverter that already has an instance is not asked at all: over Modbus TCP that
    // would be one more client next to the running adapter.
    if (tools.findInstance(options, adapterName, obj => obj.native.ipAddr === ip)) {
        options.log.info(`GoodWe adapter already present for IP ${ip}`);
        return callback(null, false, ip);
    }

    options.log.debug(`Detecting GoodWe inverter on ${ip}...`);

    probeUdp(ip, options, (udpInfo): void => {
        if (udpInfo) {
            return callback(null, addInstance(ip, udpInfo, 'udp', options), ip);
        }

        probeModbusTcp(ip, options, (tcpInfo): void => {
            callback(null, tcpInfo ? addInstance(ip, tcpInfo, 'tcp', options) : false, ip);
        });
    });
}

// The inverter answers on UDP 8899, or with the WiFi/LAN dongle 2.0 on Modbus TCP 502 only,
// so every reachable IP is probed.
export const type = ['ip'];
export const timeout = GOODWE_DETECT_TIMEOUT;
