import * as tools from '../tools';
import { DETECT_TIMEOUT, GUI_PORT, guiPage, rememberFingerprint, sameFirewall } from '../firewall-gui';
import type { DetectCallback, DetectOptions, DiscoveryDevice, DiscoveryInstance } from '../types';

const adapterName = 'pfsense';

// The login page comes from firewall-gui.ts, which fetches it once per address and scan for this
// module and the opnsense one.

// Captured from pfSense CE 2.8.1 (unauthenticated GET /), built by src/etc/inc/authgui.inc of
// pfsense/pfsense. The title is no help: it is translated, and with "Show hostname on login
// banner" switched on it is "<hostname> - Login". The page always loads /js/pfSense.js and has the
// login form fields usernamefld/passwordfld. OPNsense, a pfSense fork, has the same form fields
// but not pfSense.js, so both together are needed.
const SCRIPT = '/js/pfSense.js';
const LOGIN_FIELD = /name=["']usernamefld["']/;

// shown in the discovery dialog; translations in words.ts
const SETUP_HINT = 'pfSense: install the REST API package, create an API key, then enter it in the instance settings';

/**
 * Is this the login page of a pfSense web GUI?
 *
 * @param body the raw answer of GET https://<ip>/
 */
export function isPfsenseLogin(body: string | null): boolean {
    return !!body && body.includes(SCRIPT) && LOGIN_FIELD.test(body);
}

function addInstance(ip: string, port: number, fingerprint: string, options: DetectOptions): boolean {
    if (tools.findInstance(options, adapterName, obj => obj.native?.host === ip)) {
        options.log.debug(`pfSense adapter already present for ${ip}`);
        return false;
    }

    if (fingerprint && tools.findInstance(options, adapterName, sameFirewall(fingerprint))) {
        options.log.debug(`pfSense at ${ip} already has an instance or a proposal under another address`);
        return false;
    }

    const proposal: DiscoveryInstance = {
        _id: tools.getNextInstanceID(adapterName, options),
        common: {
            name: adapterName,
            title: `pfSense (${ip})`,
            // Nothing works without the REST API package and an API key, and the dialog stores its
            // inputs unencrypted, while the adapter keeps the key in encryptedNative. So the
            // instance is created switched off and set up in its own settings page.
            enabled: false,
        },
        native: {
            host: ip,
            port,
            protocol: 'https',
        },
        comment: {
            add: ['pfSense', ip],
            // a line of text only (no `name`, so nothing is written into the instance)
            inputs: [
                {
                    def: tools.translate(options.language, SETUP_HINT),
                    type: 'comment',
                    title: '',
                },
            ],
        },
    };
    options.newInstances.push(proposal);
    rememberFingerprint(proposal, fingerprint);
    return true;
}

/**
 * The detection itself, on any port. detect() uses the GUI's default port; the tests use a free one.
 *
 * @param ip address to probe
 * @param port https port of the web GUI
 * @param options detection options
 * @param callback called exactly once
 */
export function detectOnPort(ip: string, port: number, options: DetectOptions, callback: DetectCallback): void {
    let done = false;
    const finish = (found: boolean): void => {
        if (!done) {
            done = true;
            callback(null, found, ip);
        }
    };

    // Leave firewalls alone that already have an instance: the adapter talks to them.
    if (tools.findInstance(options, adapterName, obj => obj.native?.host === ip)) {
        return finish(false);
    }

    guiPage(ip, port, options, ({ page, fingerprint }): void => {
        if (!isPfsenseLogin(page)) {
            return finish(false);
        }
        options.log.debug(`pfSense detected at ${ip}`);
        finish(addInstance(ip, port, fingerprint, options));
    });
}

export function detect(ip: string, _device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    detectOnPort(ip, GUI_PORT, options, callback);
}

export const type = ['ip'];
export const timeout = DETECT_TIMEOUT;
