import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

function addDevice(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    let instance = tools.findInstance(
        options,
        'lupusec',
        obj => obj.native.alarm_host === ip || obj.native.alarm_host === device._name,
    );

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
                alarm_host: ip,
                alarm_port: 80,
                alarm_https: false,
            },
            comment: {
                add: `Lupusec (${[name, ip].join(',')})`,
                inputs: [
                    {
                        name: 'native.alarm_user',
                        def: '',
                        type: 'text', // text, checkbox, number, select, password. Select requires
                        title: 'Lupusec Username',
                    },
                    {
                        name: 'native.alarm_password',
                        def: '',
                        type: 'password', // text, checkbox, number, select, password. Select requires
                        title: 'Lupusec Password',
                    },
                    /*,
                     {
                     name: 'native.alarm_password_confirm',
                     def: '',
                     type: 'password', // text, checkbox, number, select, password. Select requires
                     title: 'Confirm Lupusec Password'
                     }
                     */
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
