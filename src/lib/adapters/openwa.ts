import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice, ProtocolData } from '../types';

const adapterName = 'openwa';

// OpenWA (https://github.com/rmyndharis/OpenWA) is a self-hosted WhatsApp REST server. It has no mDNS
// or UPnP announcement. Its default port is 2785 (`PORT=2785` in OpenWA's .env.example, also the
// port of its Docker image and the default `serverIp` of the openwa adapter).
const OPENWA_PORT = 2785;
const PROBE_TIMEOUT = 1500;
// main.js arms its watchdog with this value *before* it calls detect(), so it must be larger than the probe
const DETECT_TIMEOUT = PROBE_TIMEOUT + 500;

// GET /api/health/ready is @Public() in OpenWA (src/modules/health/health.controller.ts): no API key,
// read only. It answers { status: 'ok', details: { mainDatabase: { status }, dataDatabase: { status } } }.
// The two database keys are specific to OpenWA; the plain /api/health only answers { status, timestamp }.
const READY_PATH = '/api/health/ready';

/**
 * Does this /api/health/ready answer come from an OpenWA server?
 *
 * @param ready the parsed body of /api/health/ready
 */
export function isOpenWaReady(ready: ProtocolData): boolean {
    if (!ready || typeof ready !== 'object' || ready.status !== 'ok') {
        return false;
    }
    const details: ProtocolData = ready.details;
    return !!(details && typeof details === 'object' && details.mainDatabase && details.dataDatabase);
}

export function detect(ip: string, _device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    let done = false;
    // tools.httpGet reports twice when a non-200 answer carries a body
    const finish = (found: boolean): void => {
        if (!done) {
            done = true;
            callback(null, found, ip);
        }
    };

    // The adapter keeps the server as URL in native.serverIp, e.g. "http://192.168.1.10:2785"
    if (
        tools.findInstance(options, adapterName, obj => {
            const url = typeof obj.native?.serverIp === 'string' ? obj.native.serverIp : '';
            try {
                return new URL(url).hostname === ip;
            } catch {
                return false;
            }
        })
    ) {
        return finish(false);
    }

    tools.httpGet(`http://${ip}:${OPENWA_PORT}${READY_PATH}`, PROBE_TIMEOUT, (err, data): void => {
        if (err || !data) {
            return finish(false);
        }
        let ready: ProtocolData;
        try {
            ready = JSON.parse(data);
        } catch {
            return finish(false);
        }
        if (!isOpenWaReady(ready)) {
            return finish(false);
        }

        options.log.debug(`OpenWA server detected at ${ip}:${OPENWA_PORT}`);
        options.newInstances.push({
            _id: tools.getNextInstanceID(adapterName, options),
            common: {
                name: adapterName,
                title: `OpenWA (${ip})`,
            },
            native: {
                serverIp: `http://${ip}:${OPENWA_PORT}`,
            },
            comment: {
                add: ['OpenWA', ip],
                // apiToken is in encryptedNative of openwa, and the dialog writes inputs to native unencrypted -
                // so the key is entered in the instance settings, never here. sessionID is not encrypted.
                text: 'Enter the API key from the OpenWA dashboard in the instance settings',
                inputs: [
                    {
                        name: 'native.sessionID',
                        def: '',
                        type: 'text',
                        title: tools.translate(options.language, 'OpenWA session (ID or name)'),
                    },
                ],
            },
        });
        finish(true);
    });
}

export const type = ['ip'];
export const timeout = DETECT_TIMEOUT;
