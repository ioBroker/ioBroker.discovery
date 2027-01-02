import * as https from 'node:https';
import * as tls from 'node:tls';
import * as net from 'node:net';
import type { ClientRequest } from 'node:http';
import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const adapterName = 'conexa';
const probeTimeout = 1500;
const detectTimeout = probeTimeout + 300;
const gatewayPath = '/smgw/m2m/';

function getSerialNumber(header: string | string[] | undefined): string | undefined {
    const challenges = Array.isArray(header) ? header : header ? [header] : [];
    for (const challenge of challenges) {
        if (!/^\s*Digest\b/i.test(challenge)) {
            continue;
        }
        const realm = challenge.match(/\brealm\s*=\s*"([^"]+)"/i)?.[1];
        const serialNumber = realm?.match(/^conexa-(\S+)$/i)?.[1];
        if (serialNumber) {
            return serialNumber;
        }
    }
    return undefined;
}

function hasExpectedCertificate(subject: tls.PeerCertificate['subject'] | undefined): boolean {
    const organization = subject?.O;
    const organizationalUnit = subject?.OU;
    const hasValue = (value: string | string[] | undefined, expected: string): boolean =>
        Array.isArray(value)
            ? value.some(entry => entry.toUpperCase() === expected)
            : typeof value === 'string' && value.toUpperCase() === expected;

    return hasValue(organization, 'SMGW') && hasValue(organizationalUnit, 'THE');
}

function addInstance(ip: string, serialNumber: string, options: DetectOptions): boolean {
    if (
        tools.findInstance(options, adapterName, instance => instance.native.ipV4 === ip || instance.native.ipV6 === ip)
    ) {
        return false;
    }

    const isIpv6 = net.isIPv6(ip);
    options.newInstances.push({
        _id: tools.getNextInstanceID(adapterName, options),
        common: {
            name: adapterName,
            title: `Theben CONEXA 3.0 (${serialNumber})`,
        },
        native: isIpv6 ? { useIpv6: true, ipV6: ip } : { useIpv6: false, ipV4: ip },
        comment: {
            add: [`Theben CONEXA 3.0 (${serialNumber})`, ip],
            inputs: [
                {
                    name: 'native.username',
                    def: '',
                    type: 'text',
                    title: tools.translate(options.language, 'M2M username'),
                },
                {
                    name: 'native.password',
                    def: '',
                    type: 'password',
                    title: tools.translate(options.language, 'M2M password'),
                },
            ],
        },
    });

    return true;
}

export function detect(ip: string, _device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    let completed = false;
    let request: ClientRequest | undefined;
    let timer: NodeJS.Timeout | undefined = undefined;
    const finish = (found: boolean): void => {
        if (completed) {
            return;
        }
        completed = true;
        clearTimeout(timer);
        callback(null, found, ip);
    };

    timer = setTimeout(() => {
        request?.destroy();
        finish(false);
    }, probeTimeout);

    try {
        request = https.get(
            {
                hostname: ip,
                port: 443,
                path: gatewayPath,
                method: 'GET',
                rejectUnauthorized: false,
            },
            response => {
                const serialNumber = getSerialNumber(response.headers['www-authenticate']);
                const certificate =
                    response.socket instanceof tls.TLSSocket ? response.socket.getPeerCertificate() : undefined;
                response.resume();

                if (response.statusCode !== 401 || !serialNumber || !hasExpectedCertificate(certificate?.subject)) {
                    return finish(false);
                }

                options.log.debug(`Theben CONEXA 3.0 detected at ${ip}`);
                finish(addInstance(ip, serialNumber, options));
            },
        );
        request.on('error', () => finish(false));
    } catch {
        finish(false);
    }
}

export const type = ['ip'];
export const timeout = detectTimeout;
