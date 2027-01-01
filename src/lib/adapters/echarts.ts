import * as tools from '../tools';
import type { DetectCallback, DetectOptions } from '../types';

export function detect(ignore1: unknown, ignore2: unknown, options: DetectOptions, callback: DetectCallback): void {
    // options.newInstances
    // options.existingInstances
    // device - additional info about device
    // options.log - logger
    // options.language - system language

    let instance =
        tools.findInstance(options, 'history') ||
        tools.findInstance(options, 'sql') ||
        tools.findInstance(options, 'influxdb');
    if (instance) {
        instance = tools.findInstance(options, 'echarts');
        if (!instance) {
            // cloud required web instance so check and install it too
            let webInstance = tools.findInstance(options, 'web');

            const id = tools.getNextInstanceID('echarts', options);

            if (!webInstance) {
                webInstance = {
                    _id: tools.getNextInstanceID('web', options),
                    common: {
                        name: 'web',
                        title: 'ioBroker web Adapter',
                    },
                    native: {},
                    comment: {
                        add: [
                            tools.translate(
                                options.language,
                                'Required for %s',
                                id.substring('system.adapter.'.length),
                            ),
                        ],
                    },
                };
                options.newInstances.push(webInstance);
            }

            instance = {
                _id: tools.getNextInstanceID('echarts', options),
                common: {
                    name: 'echarts',
                    title: tools.translate(options.language, 'echarts adapter'),
                },
                native: {},
                comment: {
                    add: [tools.translate(options.language, 'used for charts')],
                    required: [webInstance._id],
                    advice: true,
                },
            };
            options.newInstances.push(instance);
            callback(null, true, instance._id.substring('system.adapter.'.length));
            return;
        }
    }
    callback(null, false);
}

export const type = 'advice'; // make type=serial for USB sticks
