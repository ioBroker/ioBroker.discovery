import * as nodeFs from 'node:fs';
import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const adapterName = 'rpi2';

// The device tree of a Raspberry Pi names the board, e.g. "Raspberry Pi 4 Model B Rev 1.2",
// "Raspberry Pi 500 Rev 1.0" or "Raspberry Pi Compute Module 5 Rev 1.0", ended by a NUL byte.
// The rpi2 adapter reads the same file to tell the board generations apart. Other ARM boards
// (Orange Pi, Banana Pi, ...) have their own names there, and x86 systems have no device tree.
const MODEL_FILE = '/proc/device-tree/model';
const RASPBERRY = /^Raspberry Pi\b/;

/**
 * Read the board model, if this host is a Raspberry Pi.
 *
 * @param file the device tree model file
 * @param fs injected for the test - the real call uses node:fs
 * @returns the model without the trailing NUL, or null if this is not a Raspberry Pi
 */
export function raspberryModel(
    file: string = MODEL_FILE,
    fs: Pick<typeof nodeFs, 'readFileSync'> = nodeFs,
): string | null {
    let model: string;
    try {
        model = fs.readFileSync(file, 'utf8').replace(/\0/g, '').trim();
    } catch {
        // no device tree (x86, Windows, macOS, a container without /proc/device-tree)
        return null;
    }
    return RASPBERRY.test(model) ? model : null;
}

/**
 * Propose an rpi2 instance for this host.
 *
 * @param model the board model, as raspberryModel() read it
 * @param options the options of the scan
 * @returns true if an instance was proposed
 */
export function propose(model: string, options: DetectOptions): boolean {
    // existingInstances holds the instances of this host only, so a Raspberry Pi without
    // rpi2 is proposed even if another host of a multihost system already has an instance
    if (tools.findInstance(options, adapterName)) {
        options.log.debug(`${model}: rpi2 adapter already present`);
        return false;
    }

    options.log.debug(`This host is a ${model}`);
    options.newInstances.push({
        _id: tools.getNextInstanceID(adapterName, options),
        common: {
            name: adapterName,
            title: model,
        },
        // the defaults of the adapter fit: it monitors the system, GPIOs are configured by the user
        native: {},
        comment: {
            add: [model],
        },
    });
    return true;
}

export function detect(ip: string, _device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    // Runs once per scan against the host itself, not against a device on the network
    const model = raspberryModel();
    callback(null, model ? propose(model, options) : false, ip);
}

export const type = ['once'];
export const timeout = 1000;
