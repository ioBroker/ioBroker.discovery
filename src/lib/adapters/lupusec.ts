import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

function addDevice(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    // `alarm_hostname` is what the adapter reads, and it may carry a port. Proposals of this module used to
    // write `alarm_host`, which the adapter does not know.
    let instance = tools.findInstance(options, 'lupusec', obj => {
        const host = String(obj.native.alarm_hostname || obj.native.alarm_host || '').split(':')[0];
        return !!host && (host === ip || host === device._name);
    });

    if (!instance) {
        const id = tools.getNextInstanceID('lupusec', options);
        const name = device._name ? device._name : '';

        instance = {
            _id: id,
            common: {
                name: 'lupusec',
                title: `Lupusec (${ip}${name ? ` - ${name}` : ''})`,
            },
            native: {
                alarm_hostname: ip,
                alarm_https: false,
            },
            comment: {
                add: [`Lupusec (${[name, ip].join(',')})`],
                inputs: [
                    {
                        name: 'native.alarm_user',
                        def: '',
                        type: 'text', // text, checkbox, number, select, password. Select requires
                        title: tools.translate(options.language, 'Lupusec username'),
                    },
                    {
                        // alarm_password is in encryptedNative of lupusec, and admin up to 8.5.4 writes the inputs
                        // to native unencrypted. So this is a line of text only, without a `name`.
                        def: tools.translate(options.language, 'Enter the password in the instance settings'),
                        type: 'comment',
                        title: '',
                    },
                ],
            },
        };
        options.newInstances.push(instance);
        return callback(true);
    }
    callback(null, false, ip);
}

// just check if IP exists
export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    tools.httpGet(`http://${ip}/action/logout`, (err, data): void => {
        if (err || !data) {
            callback?.(null, false, ip);
        } else if (data) {
            let testData;
            try {
                testData = JSON.parse(data);
            } catch {
                testData = null;
                callback?.(null, false, ip);
            }
            if (testData && parseInt(testData.result, 10) === 1 && testData.message === '{WEB_MSG_SUBMIT_SUCCESS}') {
                addDevice(ip, device, options, callback);
            } else {
                callback?.(null, false, ip);
            }
        } else {
            callback?.(null, false, ip);
        }
    });
}

export const type = ['ip']; // make type=serial for USB sticks
