import { createHash } from 'node:crypto';
import type { ClientRequest } from 'node:http';
import * as https from 'node:https';
import * as tls from 'node:tls';
import type { DetectOptions, InstanceFilter } from './types';

// OPNsense and pfSense announce nothing over mDNS or SSDP, so the web GUI is the only way to
// recognise them. Out of the box both serve it over https on 443 with a self-signed certificate.
export const GUI_PORT = 443;
export const PROBE_TIMEOUT = 1400;
// main.js arms its watchdog with this value *before* it calls detect(), so it has to be larger
// than the probe - otherwise the watchdog wins the race and a late answer is thrown away.
export const DETECT_TIMEOUT = PROBE_TIMEOUT + 300;
// the login pages are about 5 kB (OPNsense) and 9 kB (pfSense); anything far larger is neither
const MAX_PAGE = 256 * 1024;

/** The page of a 200 answer to GET / (or null), and the fingerprint of the certificate ('' when there was none) */
export interface GuiAnswer {
    page: string | null;
    fingerprint: string;
}

type GuiCallback = (answer: GuiAnswer) => void;

/**
 * A certificate fingerprint as the opnsense and pfsense adapters store it in `native.certFingerprint`:
 * SHA-256, upper-case hex pairs joined by colons. The adapters accept other spellings, so do we.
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

/**
 * GET https://<ip>:<port>/ without checking the certificate (self-signed by default; a read-only
 * probe on the local network). Ends after PROBE_TIMEOUT whatever happens.
 */
function probe(ip: string, port: number, callback: GuiCallback): void {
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
        callback({ page, fingerprint });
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

/** The GUI probes of one scan, by address; `waiting` while the answer is not in */
interface Probe {
    answer: GuiAnswer | null;
    waiting: GuiCallback[] | null;
}

const scans = new WeakMap<DetectOptions, Map<string, Probe>>();

/**
 * The answer of https://<ip>:<port>/, asked once per scan.
 *
 * `options` is the scan: the opnsense and pfsense modules both need the page of the same address,
 * and whichever asks first sends the request - the other one gets the same answer, also while the
 * request is still on its way. Nothing depends on the order the two are run in.
 *
 * @param ip address to probe
 * @param port https port of the web GUI
 * @param options the running scan
 * @param callback called exactly once
 */
export function guiPage(ip: string, port: number, options: DetectOptions, callback: GuiCallback): void {
    let scan = scans.get(options);
    if (!scan) {
        scan = new Map();
        scans.set(options, scan);
    }
    const key = `${ip}:${port}`;
    const known = scan.get(key);
    if (known) {
        if (known.waiting) {
            known.waiting.push(callback);
        } else {
            callback(known.answer!);
        }
        return;
    }
    const entry: Probe = { answer: null, waiting: [callback] };
    scan.set(key, entry);
    probe(ip, port, (answer): void => {
        const waiting = entry.waiting || [];
        entry.answer = answer;
        entry.waiting = null;
        waiting.forEach(cb => cb(answer));
    });
}

// A firewall serves the same GUI certificate on every address, CARP VIPs included. The fingerprint
// of each proposal of the running scan, so the same firewall is proposed once.
const proposedFingerprints = new WeakMap<object, string>();

/**
 * Notes the certificate of a proposal, for sameFirewall().
 *
 * @param proposal the proposed instance, as pushed to `options.newInstances`
 * @param fingerprint its certificate fingerprint, normalized
 */
export function rememberFingerprint(proposal: object, fingerprint: string): void {
    if (fingerprint) {
        proposedFingerprints.set(proposal, fingerprint);
    }
}

/**
 * Matches an instance or proposal of the firewall with this certificate.
 *
 * @param fingerprint the certificate fingerprint, normalized
 */
export function sameFirewall(fingerprint: string): InstanceFilter {
    return obj =>
        normalizeFingerprint(obj.native?.certFingerprint) === fingerprint ||
        proposedFingerprints.get(obj) === fingerprint;
}
