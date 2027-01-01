import * as tools from '../tools';
import type { DetectCallback, DetectOptions } from '../types';

export function detect(ignore1: unknown, ignore2: unknown, options: DetectOptions, callback: DetectCallback): void {
    // options.newInstances
    // options.existingInstances
    // device - additional info about device
    // options.log - logger
    // options.language - system language
    let instance = tools.findInstance(options, 'cloud');
    if (!instance) {
        // cloud required web instance so check and install it too
        let webInstance = tools.findInstance(options, 'web', obj => obj?.native && !obj.native.secure);

        const id = tools.getNextInstanceID('cloud', options);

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
                name: 'cloud',
                title: tools.translate(options.language, 'Cloud adapter'),
            },
            native: {
                instance: webInstance._id,
            },
            comment: {
                add: [tools.translate(options.language, 'used remote connection and for alexa')],
                advice: true,
                required: [webInstance._id],
                inputs: [
                    {
                        def: 'https://iobroker.pro/www/pricing',
                        type: 'link',
                        title: tools.translate(options.language, 'Get API-KEY here'),
                    },
                    {
                        def: tools.translate(options.language, 'Input generated key below'),
                        type: 'comment',
                        title: '',
                    },
                    {
                        name: 'native.apikey',
                        def: '',
                        required: true,
                        type: 'text', // text, checkbox, number, select, password. Select requires
                        title: 'API-KEY',
                    },
                ],
            },
        };
        options.newInstances.push(instance);
        callback(null, true, instance._id.substring('system.adapter.'.length));
    } else {
        callback(null, false);
    }
}

export const type = 'advice'; // make type=serial for USB sticks
export const timeout = 100;
