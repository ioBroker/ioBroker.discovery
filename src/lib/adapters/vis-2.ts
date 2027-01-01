import * as tools from '../tools';
import type { DetectCallback, DetectOptions } from '../types';

export function detect(ignore1: unknown, ignore2: unknown, options: DetectOptions, callback: DetectCallback): void {
    // options.newInstances
    // options.existingInstances
    // device - additional info about device
    // options.log - logger
    // options.language - system language
    let instance = tools.findInstance(options, 'vis-2');
    if (!instance) {
        // sonos required web instance so check and install it too
        let webInstance = tools.findInstance(options, 'web');

        const id = tools.getNextInstanceID('vis-2', options);

        if (!webInstance) {
            webInstance = {
                _id: tools.getNextInstanceID('web', options),
                common: {
                    name: 'web',
                    title: 'ioBroker web Adapter',
                },
                native: {},
                comment: {
                    add: [tools.translate(options.language, 'Required for %s', id.substring('system.adapter.'.length))],
                },
            };
            options.newInstances.push(webInstance);
        }

        instance = {
            _id: id,
            common: {
                name: 'vis-2',
                title: tools.translate(options.language, 'web interface'),
                licenseUrl: 'https://raw.githubusercontent.com/ioBroker/ioBroker.vis-2/master/LICENSE',
            },
            native: {},
            comment: {
                add: [tools.translate(options.language, 'vis-2: used for visualisations')],
                advice: true,
                license: 'CC BY-NC 4.0',
                required: [webInstance._id],
            },
        };
        options.newInstances.push(instance);
        callback(null, true, instance._id.substring('system.adapter.'.length));
    } else {
        callback(null, false);
    }
}

export const type = 'advice'; // make type=serial for USB sticks
