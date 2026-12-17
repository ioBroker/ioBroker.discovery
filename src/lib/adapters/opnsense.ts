import * as tools from '../tools';
import { DETECT_TIMEOUT, GUI_PORT, guiPage, rememberFingerprint, sameFirewall } from '../firewall-gui';
import type { DetectCallback, DetectOptions, DiscoveryDevice, DiscoveryInstance } from '../types';

const adapterName = 'opnsense';

// The login page comes from firewall-gui.ts, which fetches it once per address and scan for this
// module and the pfsense one.

// Captured from OPNsense 26.7.10 (unauthenticated GET /): the title is "Login | OPNsense" (the
// product name, not translated) and every asset comes from /ui/themes/<theme>/. pfSense, which
// OPNsense was forked from, uses the same login form fields, so neither the form nor a generic
// "Login" title is enough on its own.
const TITLE = /<title>[^<]*\bOPNsense\b[^<]*<\/title>/i;
const THEME_PATH = '/ui/themes/';

// shown in the discovery dialog; translations in words.ts
const SETUP_HINT = 'OPNsense: create an API key on the firewall, then enter it in the instance settings';

/**
 * Is this the login page of an OPNsense web GUI?
 *
 * @param body the raw answer of GET https://<ip>/
 */
export function isOpnsenseLogin(body: string | null): boolean {
    return !!body && TITLE.test(body) && body.includes(THEME_PATH);
}

function addInstance(ip: string, port: number, fingerprint: string, options: DetectOptions): boolean {
    if (tools.findInstance(options, adapterName, obj => obj.native?.host === ip)) {
        options.log.debug(`OPNsense adapter already present for ${ip}`);
        return false;
    }

    if (fingerprint && tools.findInstance(options, adapterName, sameFirewall(fingerprint))) {
        options.log.debug(`OPNsense at ${ip} already has an instance or a proposal under another address`);
        return false;
    }

    const proposal: DiscoveryInstance = {
        _id: tools.getNextInstanceID(adapterName, options),
        common: {
            name: adapterName,
            title: `OPNsense (${ip})`,
            // Nothing works without an API key, and the dialog stores its inputs unencrypted,
            // while the adapter keeps key and secret in encryptedNative. So the instance is
            // created switched off and set up in its own settings page.
            enabled: false,
        },
        native: {
            host: ip,
            port,
            protocol: 'https',
        },
        comment: {
            add: ['OPNsense', ip],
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
        if (!isOpnsenseLogin(page)) {
            return finish(false);
        }
        options.log.debug(`OPNsense detected at ${ip}`);
        finish(addInstance(ip, port, fingerprint, options));
    });
}

export function detect(ip: string, _device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    detectOnPort(ip, GUI_PORT, options, callback);
}

export const type = ['ip'];
export const timeout = DETECT_TIMEOUT;
