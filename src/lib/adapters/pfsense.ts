import { createHash } from 'node:crypto';
import type { ClientRequest } from 'node:http';
import * as https from 'node:https';
import * as tls from 'node:tls';
import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice, DiscoveryInstance, InstanceFilter } from '../types';

const adapterName = 'pfsense';

// pfSense announces nothing over mDNS or SSDP, so the web GUI is the only way to recognise it.
// Out of the box it serves the GUI over https on 443 with a self-signed certificate; the REST API
// package the adapter uses answers on the same port.
const GUI_PORT = 443;
const PROBE_TIMEOUT = 1400;
// main.js arms its watchdog with this value *before* it calls detect(), so it has to be larger
// than the probe - otherwise the watchdog wins the race and a late answer is thrown away.
const DETECT_TIMEOUT = PROBE_TIMEOUT + 300;
// the login page is about 9 kB; anything far larger is not it
const MAX_PAGE = 256 * 1024;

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

/**
 * A certificate fingerprint as the pfsense adapter stores it in `native.certFingerprint`:
 * SHA-256, upper-case hex pairs joined by colons. The adapter accepts other spellings, so do we.
 *
 * @param fp the fingerprint in any spelling
 */
export function normalizeFingerprint(fp: unknown): string {
    if (typeof fp !== 'string') {
        return '';
    }
    const hex = fp.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
    return hex.match(/.{1,2}/g)?.join(':') ?? '';
}

// A firewall serves the same GUI certificate on every address, CARP VIPs included. The fingerprint
// of each proposal of the running scan, so the same firewall is proposed once.
const proposedFingerprints = new WeakMap<object, string>();

/** Matches an instance or proposal of the firewall with this certificate. */
function sameFirewall(fingerprint: string): InstanceFilter {
    return obj =>
        normalizeFingerprint(obj.native?.certFingerprint) === fingerprint ||
        proposedFingerprints.get(obj) === fingerprint;
}

/**
 * GET https://<ip>:<port>/ without checking the certificate (self-signed by default; a read-only
 * probe on the local network). Answers the page of a 200 answer, or null, and the fingerprint of the
 * certificate ('' when there was none). Ends after PROBE_TIMEOUT whatever happens.
 */
function probe(ip: string, port: number, callback: (page: string | null, fingerprint: string) => void): void {
    let done = false;
    let request: ClientRequest | undefined;
    let timer: NodeJS.Timeout | undefined = undefined;
    const finish = (page: string | null, fingerprint = ''): void => {
        if (done) {
            return;
        }
        done = true;
        clearTimeout(timer);
        request?.destroy();
        callback(page, fingerprint);
    };
    timer = setTimeout(() => finish(null), PROBE_TIMEOUT);

    try {
        request = https.get({ hostname: ip, port, path: '/', rejectUnauthorized: false, agent: false }, response => {
            const raw = response.socket instanceof tls.TLSSocket ? response.socket.getPeerCertificate().raw : null;
            const fingerprint = raw ? normalizeFingerprint(createHash('sha256').update(raw).digest('hex')) : '';
            if (response.statusCode !== 200) {
                response.resume();
                return finish(null);
            }
            let page = '';
            response.setEncoding('utf8');
            response.on('data', (chunk: string) => {
                page += chunk;
                if (page.length > MAX_PAGE) {
                    finish(null);
                }
            });
            response.on('end', () => finish(page, fingerprint));
            response.on('error', () => finish(null));
        });
        request.on('error', () => finish(null));
    } catch {
        finish(null);
    }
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
    if (fingerprint) {
        proposedFingerprints.set(proposal, fingerprint);
    }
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

    probe(ip, port, (page, fingerprint): void => {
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
