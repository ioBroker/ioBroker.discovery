import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const adapterName = 'epson-esc-vp21';

/**
 * Epson projectors with ESC/VP.net (ESC/VP21 over TCP), e.g. EH-TW and EH-LS series.
 *
 * The probe is the handshake the adapter itself sends first (main.js, HANDSHAKE_REQUEST):
 * the 16 byte header "ESC/VP.net", version 0x10, type 0x03 (connect), two reserved bytes,
 * status 0 and no further headers. The projector answers with the same 12 byte prefix and a
 * status byte (0x20 = OK, 0x41 = password required, 0x53 = busy, ...). Any of these answers
 * identifies an ESC/VP.net projector, so only the prefix is checked. Nothing else is sent:
 * the handshake does not change anything on the projector, the connection is closed right after.
 *
 * Source: Epson "ESC/VP.net Protocol" specification, and the adapter's own connection code.
 */
const ESCVP_PORT = 3629;
const HANDSHAKE_REQUEST = Buffer.from([
    0x45, 0x53, 0x43, 0x2f, 0x56, 0x50, 0x2e, 0x6e, 0x65, 0x74, 0x10, 0x03, 0x00, 0x00, 0x00, 0x00,
]);
const HANDSHAKE_PREFIX = Buffer.from('ESC/VP.net\x10\x03', 'latin1');
const HANDSHAKE_LENGTH = 16;
const PROBE_TIMEOUT = 1400;
// main.ts arms its watchdog with this before it calls detect(), so leave the probe room
const DETECT_TIMEOUT = PROBE_TIMEOUT + 300;

/** The connect request of ESC/VP.net */
export function handshakeRequest(): Buffer {
    return Buffer.from(HANDSHAKE_REQUEST);
}

/**
 * True if this is the answer of an ESC/VP.net projector to the connect request.
 *
 * @param answer the bytes received so far
 */
export function isHandshakeAnswer(answer: Buffer): boolean {
    return (
        !!answer &&
        answer.length >= HANDSHAKE_LENGTH &&
        answer.subarray(0, HANDSHAKE_PREFIX.length).equals(HANDSHAKE_PREFIX)
    );
}

function addInstance(ip: string, options: DetectOptions): boolean {
    if (tools.findInstance(options, adapterName, obj => obj.native?.net_address === ip)) {
        options.log.debug(`epson-esc-vp21 adapter already present for ${ip}`);
        return false;
    }

    options.newInstances.push({
        _id: tools.getNextInstanceID(adapterName, options),
        common: {
            name: adapterName,
            title: `Epson projector (${ip})`,
        },
        native: {
            net_address: ip,
            port_number: ESCVP_PORT,
        },
        comment: {
            add: [`Epson projector (${ip})`],
            // the handshake does not tell the model
            text: 'Select the projector model in the instance settings',
        },
    });

    return true;
}

export function detect(ip: string, _device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    // the adapter talks to this projector already, leave it alone
    if (tools.findInstance(options, adapterName, obj => obj.native?.net_address === ip)) {
        return callback(null, false, ip);
    }

    let answer = Buffer.alloc(0);

    tools.testPort(
        ip,
        ESCVP_PORT,
        PROBE_TIMEOUT,
        {
            onConnect: (_ip, _port, client): void => {
                client.write(handshakeRequest());
            },
            onReceive: (data): tools.PortReceiveResult => {
                answer = Buffer.concat([answer, data]);
                if (answer.length < HANDSHAKE_LENGTH) {
                    return null; // header still arriving
                }
                return isHandshakeAnswer(answer);
            },
        },
        (err, found): void => {
            if (err || !found) {
                return callback(null, false, ip);
            }

            options.log.debug(`Epson ESC/VP.net projector detected at ${ip}`);
            callback(null, addInstance(ip, options), ip);
        },
    );
}

export const type = ['ip'];
export const timeout = DETECT_TIMEOUT;
