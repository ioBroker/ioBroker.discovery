import * as tools from '../tools';
import type { DetectCallback, DetectOptions } from '../types';

export function detect(ignore1: unknown, ignore2: unknown, options: DetectOptions, callback: DetectCallback): void {
    // options.newInstances
    // options.existingInstances
    // device - additional info about device
    // options.log - logger
    // options.language - system language

    let instance = tools.findInstance(options, 'sql', obj => obj.native.dbtype !== 'sqlite');
    if (!instance) {
        instance = tools.findInstance(options, 'influxdb');
        if (!instance) {
            instance = tools.findInstance(options, 'history');
            if (!instance) {
                instance = tools.findInstance(options, 'sql', obj => obj.native.dbtype === 'sqlite');
                if (!instance) {
                    instance = {
                        _id: tools.getNextInstanceID('sql', options),
                        common: {
                            name: 'sql',
                            title: tools.translate(options.language, 'SQlite adapter'),
                        },
                        native: {
                            dbtype: 'sqlite',
                        },
                        comment: {
                            add: [tools.translate(options.language, 'SQlite: used for historian')],
                            advice: true,
                        },
                    };
                    options.newInstances.push(instance);
                    callback(null, true, instance._id.substring('system.adapter.'.length));
                    return;
                }
            }
        }
    }
    callback(null, false);
}

export const type = 'advice'; // make type=serial for USB sticks
