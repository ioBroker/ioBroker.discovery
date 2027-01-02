import * as tools from '../tools';
import type { DetectCallback, DetectOptions } from '../types';

export function detect(ignore1: unknown, ignore2: unknown, options: DetectOptions, callback: DetectCallback): void {
    // options.newInstances
    // options.existingInstances
    // device - additional info about device
    // options.log - logger
    // options.language - system language
    let instance = tools.findInstance(options, 'iot');
    if (!instance) {
        const id = tools.getNextInstanceID('iot', options);

        instance = {
            _id: id,
            common: {
                name: 'iot',
                title: tools.translate(options.language, 'IoT adapter'),
            },
            native: {},
            comment: {
                add: [tools.translate(options.language, 'assistants and services')],
                advice: true,
                inputs: [
                    {
                        def: 'https://iobroker.pro/www/pricing',
                        type: 'link',
                        title: tools.translate(options.language, 'Sign up'),
                    },
                    {
                        name: 'native.login',
                        def: '',
                        required: true,
                        type: 'text', // text, checkbox, number, select, password. Select requires
                        title: tools.translate(options.language, 'Email'),
                    },
                    {
                        name: 'native.pass',
                        def: '',
                        required: true,
                        type: 'password', // text, checkbox, number, select, password. Select requires
                        title: tools.translate(options.language, 'password'),
                    },
                    {
                        name: 'native.amazonAlexa',
                        def: '',
                        required: true,
                        type: 'checkbox', // text, checkbox, number, select, password. Select requires
                        title: 'Amazon Alexa',
                    },
                    {
                        name: 'native.googleHome',
                        def: '',
                        required: true,
                        type: 'checkbox', // text, checkbox, number, select, password. Select requires
                        title: 'Google Home',
                    },
                    {
                        name: 'native.yandexAlisa',
                        def: '',
                        required: true,
                        type: 'checkbox', // text, checkbox, number, select, password. Select requires
                        title: 'Yandex Alisa',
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
