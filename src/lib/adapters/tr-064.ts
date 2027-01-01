import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    // options.newInstances
    // options.existingInstances
    // device - additional info about device
    // options.log - logger
    // options.enums - {
    //      enum.rooms: {
    //          enum.rooms.ROOM1: {
    //              common: name
    //          }
    //      },
    //      enum.functions: {}
    // }
    const name = ip + (device._name ? ` - ${device._name}` : '');

    tools.httpGet(`http://${ip}:49000/tr64desc.xml`, (err, data): void => {
        if (data?.includes('InternetGatewayDevice')) {
            let instance = tools.findInstance(
                options,
                'tr-064',
                obj => obj.native.ip === ip || obj.native.ip === device._name,
            );

            if (!instance) {
                instance = {
                    _id: tools.getNextInstanceID('tr-064', options),
                    common: {
                        name: 'tr-064',
                        title: `TR 064 (${ip}${device._name ? ` - ${device._name}` : ''})`,
                    },
                    native: {
                        ip: ip,
                        devices: [],
                    },
                    comment: {
                        add: [name],
                        inputs: [
                            {
                                name: 'native.user',
                                def: '',
                                type: 'text', // text, checkbox, number, select, password. Select requires
                                title: tools.translate(options.language, 'user'),
                                options: {
                                    // example for select
                                    name1: 'value1',
                                    name2: 'value2',
                                    name3: 'value3',
                                },
                            },
                            {
                                name: 'native.password',
                                def: '',
                                type: 'password',
                                title: tools.translate(options.language, 'password'),
                            },
                        ],
                    },
                };
                options.newInstances.push(instance);
                callback(null, true, ip);
            } else {
                callback(null, false, ip);
            }
        } else {
            callback(null, false, ip);
        }
    });
}

export const type = ['ip']; // make type=serial for USB sticks
