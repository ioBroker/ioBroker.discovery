import * as tools from '../tools';
import type { DetectCallback, DetectOptions } from '../types';

export function detect(ignore1: unknown, ignore2: unknown, options: DetectOptions, callback: DetectCallback): void {
    // options.newInstances
    // options.existingInstances
    // device - additional info about device
    // options.log - logger
    // options.language - system language
    let instance = tools.findInstance(options, 'web');
    if (!instance) {
        instance = {
            _id: tools.getNextInstanceID('web', options),
            common: {
                name: 'web',
                title: tools.translate(options.language, 'Simple WEB Server'),
            },
            native: {},
            comment: {
                add: [tools.translate(options.language, 'web: used for visualisations')],
                advice: true,
            },
        };
        options.newInstances.push(instance);
        callback(null, true, instance._id.substring('system.adapter.'.length));
    } else {
        callback(null, false);
    }
}

export const type = 'advice'; // make type=serial for USB sticks
