import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const reModelName = /FRITZ!Box/i;

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    tools.httpGet(`http://${ip}:49000/MediaServerDevDesc.xml`, (error, data): void => {
        if (!error && data && reModelName.test(data)) {
            let instance = tools.findInstance(options, 'fritzdect');
            if (!instance) {
                instance = {
                    _id: tools.getNextInstanceID('fritzdect', options),
                    common: {
                        name: 'fritzdect',
                        title: 'FritzDect adapter for FritzBox with DECT devices',
                    },
                    native: {},
                    comment: {
                        add: [tools.translate(options.language, 'used for DECT devices on FRITZ!Box')],
                        advice: false,
                    },
                };
                options.newInstances.push(instance);
                return callback(null, true, ip);
            }
        }
        callback(null, false);
    });
}

export const type = ['ip'];
