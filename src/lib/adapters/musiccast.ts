import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const reyxcControl = /<yamaha:X_yxcControlURL>*.YamahaExtendedControl.*<\/yamaha:X_yxcControlURL>/i;
const reFriendlyName = /<friendlyName>([^<]*)<\/friendlyName>/;
const reModelName = /<modelName>([^<]*)<\/modelName>/i;
const reUniqueID = /<serialNumber>([^<]*)<\/serialNumber>/i; //same as getDeviceInfo:system_id

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    tools.httpGet(`http://${ip}:49154/MediaRenderer/desc.xml`, (error, data): void => {
        if (!error && data && reyxcControl.test(data)) {
            const model = reModelName.exec(data);
            const desc = reFriendlyName.exec(data);
            const uid = reUniqueID.exec(data);
            options.log.debug(`found Yamaha Musiccast ${model![1]}  ${desc![1]}  ${uid![1]} at ${ip}`);

            let instance = tools.findInstance(options, 'musiccast'); //one instance for all devices, no need to check the IP
            if (!instance) {
                instance = {
                    _id: tools.getNextInstanceID('musiccast', options),
                    common: {
                        name: 'musiccast',
                        title: 'MusicCast Adapter one for all devices',
                    },
                    native: {},
                    comment: {
                        add: [tools.translate(options.language, 'used for Yamaha Musiccast devices')],
                        advice: true,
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
export const timeout = 1500;
