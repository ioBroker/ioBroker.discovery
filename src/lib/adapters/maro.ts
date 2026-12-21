import * as tls from 'node:tls';
import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const adapterName = 'maro';

// The MARO Model 1 espresso machine announces `_maro._tcp` for its local REST API. Seen on a machine
// with firmware 2.2.1 (ID MM1-EG-3-0627): the answer to a PTR query is a single PTR record
// `MM1-EG-3-0627._maro._tcp.local`, without SRV, TXT or A record, sent from the machine's own address.
// So the address the answer came from is all there is; the port of the API is fixed (443).
const MARO_SERVICE = '_maro._tcp';
const PORT = 443;

// The API is HTTPS only (TLS 1.3), with a certificate for the name `maro-api` issued by the non-public
// "MARO Root CA" that MARO publishes for the local API (SHA-256 fingerprint
// 51:0F:C8:5E:B6:AB:CD:26:D7:13:EA:D3:83:91:06:65:BA:75:8B:8C:43:C5:C1:28:BC:6F:A8:D5:2E:2A:58:C6).
// The maro adapter checks the machine against the same CA.
const SERVERNAME = 'maro-api';
const MARO_ROOT_CA = `-----BEGIN CERTIFICATE-----
MIICDTCCAZKgAwIBAgIUSkubkV+uXfPPi83G6ZoebHIF6zEwCgYIKoZIzj0EAwMw
FzEVMBMGA1UEAwwMTUFSTyBSb290IENBMCAXDTI2MTIwNDE4NTQyOVoYDzIxMjYx
MjA1MTg1NDI5WjAXMRUwEwYDVQQDDAxNQVJPIFJvb3QgQ0EwdjAQBgcqhkjOPQIB
BgUrgQQAIgNiAARyIoCBlw3S8e+EHg0oy2WAu8OUdx5ZwqcPLz1JhDZdWD/It+l1
6x8vEu0K6lshBde9w1ymtvQ1Y2Do9kA2X51e97b/D7HtPpa4zbUffcOJQsY/GgB7
BNgod7ystx3FNnujgZwwgZkwHwYDVR0jBBgwFoAU4jvVXYGWUjgoJnpbTUfXQ8DX
ogswEgYDVR0TAQH/BAgwBgEB/wIBADAOBgNVHQ8BAf8EBAMCAQYwMwYDVR0eAQH/
BCkwJ6AlMAqCCG1hcm8tYXBpMAuCCWxvY2FsaG9zdDAKhwh/AAAB/////zAdBgNV
HQ4EFgQU4jvVXYGWUjgoJnpbTUfXQ8DXogswCgYIKoZIzj0EAwMDaQAwZgIxAJ6F
m3+GnHw6u/ICMRdJzY884Lzdb5mgaB8L/qHrG+nmmHSqckW6X3KXiWO+sNJYjAIx
AP+5BUnVZp0L5nxkuQVZjztRYIW2t2WBObY9VWVK/byUbtueD5afvvZFfVH4CZ3s
og==
-----END CERTIFICATE-----
`;

// The address an answer came from is not always the machine's: an mDNS reflector repeats it from its
// own address. So the address is confirmed with a TLS handshake against the MARO Root CA before it is
// proposed. Nothing is requested from the API and no token is sent - the connection is closed as soon
// as the certificate is checked.
const PROBE_TIMEOUT = 2000;

const SETUP_HINT = 'MARO: enter the API token of the machine in the instance settings';

/**
 * Does the address present a certificate for `maro-api` that the given CA has issued?
 *
 * Calls back exactly once, with `true` only for a completed handshake whose chain and name check out.
 *
 * @param ip address to probe
 * @param port port of the API
 * @param ca the CA to check the certificate against
 * @param callback called with the result and, when it is false, the reason
 */
export function probeCertificate(
    ip: string,
    port: number,
    ca: string,
    callback: (trusted: boolean, reason: string) => void,
): void {
    let done = false;
    let timer: NodeJS.Timeout | null = null;
    let socket: tls.TLSSocket | null = null;
    const finish = (trusted: boolean, reason: string): void => {
        if (done) {
            return;
        }
        done = true;
        if (timer) {
            clearTimeout(timer);
        }
        socket?.destroy();
        callback(trusted, reason);
    };

    timer = setTimeout(() => finish(false, `no handshake within ${PROBE_TIMEOUT} ms`), PROBE_TIMEOUT);
    try {
        socket = tls.connect({
            host: ip,
            port,
            servername: SERVERNAME,
            ca,
            minVersion: 'TLSv1.3',
            // rejectUnauthorized stays at its default (true): a certificate that is not from the CA or not
            // for `maro-api` ends the handshake, and the reason arrives as an 'error'
        });
    } catch (err) {
        return finish(false, (err as Error).message);
    }
    // only reached for a verified chain and name; `authorized` is checked all the same
    socket.once('secureConnect', () => finish(!!socket?.authorized, 'certificate not verified'));
    socket.once('error', (err: Error) => finish(false, err.message));
    socket.once('close', () => finish(false, 'connection closed'));
}

/**
 * The detection on any port and against any CA. detect() uses the API port and the MARO Root CA;
 * the tests use a local server and a test CA.
 *
 * @param ip address the mDNS answer came from
 * @param device the device as delivered by the mdns method
 * @param options the detection state of this scan
 * @param callback called once with the result
 * @param port port of the API
 * @param ca the CA the machine's certificate must be issued by
 */
export function detectOnPort(
    ip: string,
    device: DiscoveryDevice,
    options: DetectOptions,
    callback: DetectCallback,
    port: number,
    ca: string,
): void {
    if (!tools.hasMdnsService(device, MARO_SERVICE)) {
        return callback(null, false, ip);
    }

    // One instance per machine, addressed by `native.host`: the machine shows its host name or its
    // IPv4 address, and the user may have entered either. A machine with an instance is not probed.
    const name = tools.mdnsName(device) || 'MARO Model 1';
    const known = [ip, name.toLowerCase(), `${name}.local`.toLowerCase()];
    if (
        tools.findInstance(options, adapterName, obj =>
            known.includes(
                String(obj.native?.host || '')
                    .trim()
                    .toLowerCase(),
            ),
        )
    ) {
        return callback(null, false, ip);
    }

    probeCertificate(ip, port, ca, (trusted, reason) => {
        if (!trusted) {
            // Typical for an mDNS reflector: the machine is in another network and its address is not
            // in the answer. Nothing is proposed rather than a wrong address.
            options.log.debug(`MARO "${name}" announced via ${ip}, but ${ip} is no MARO (${reason}) - not proposed`);
            return callback(null, false, ip);
        }
        options.log.debug(`MARO "${name}" detected at ${ip}`);
        options.newInstances.push({
            _id: tools.getNextInstanceID(adapterName, options),
            common: { name: adapterName },
            // The API token cannot be discovered. It is stored encrypted by the adapter, so it is entered
            // in the instance settings and not asked in the dialog, which stores its inputs unencrypted.
            native: { host: ip, port },
            comment: {
                add: [name, ip],
                // a line of text only (no `name`, so nothing is written into the instance)
                inputs: [{ def: tools.translate(options.language, SETUP_HINT), type: 'comment', title: '' }],
            },
        });
        callback(null, true, ip);
    });
}

/**
 * Propose one maro instance per MARO Model 1 that announces itself via mDNS.
 *
 * @param ip address the mDNS answer came from
 * @param device the device as delivered by the mdns method
 * @param options the detection state of this scan
 * @param callback called once with the result
 */
export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    detectOnPort(ip, device, options, callback, PORT, MARO_ROOT_CA);
}

export const type = ['mdns'];
// main.ts arms its watchdog with this value before calling detect(), so it must outlast the probe
export const timeout = PROBE_TIMEOUT + 500;
