import type { RemoteInfo } from 'node:dgram';
import * as tools from '../tools';
import * as events from 'node:events';
import type { DetectCallback, DetectOptions, DiscoveryDevice, ProtocolData } from '../types';

function addInstance(device: DiscoveryDevice, options: DetectOptions, cb: (...args: any[]) => void): void {
    // options.newInstances
    // options.existingInstances
    // device - additional info about device
    // options.log - logger
    // options.language - system language

    let instance = tools.findInstance(options, 'onvif', obj => {
        options.log.debug(`Onvif. obj = ${JSON.stringify(obj)}`);
        return obj.common.name === 'onvif';
    });

    if (!instance) {
        const comment = `Cameras/NVT - ${device.count} (${tools.translate(options.language, 'ONVIF: all cameras on the network need the same user')})`;
        const id = tools.getNextInstanceID('onvif', options);

        instance = {
            _id: id,
            common: {
                name: 'onvif',
                enabled: true,
                title: 'Onvif Support',
            },
            comment: {
                add: [comment],
                inputs: [
                    {
                        name: 'native.user',
                        def: 'admin',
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
                        def: 'admin',
                        type: 'password',
                        title: tools.translate(options.language, 'password'),
                    },
                ],
            },
            native: {
                start_range: device.start_range,
                end_range: device.end_range,
                ip_list: device.ip_list,
                ports: device.ports,
                autostartDiscovery: true,
            },
        };
        options.newInstances.push(instance);

        cb?.(true);
    } else {
        options.log.debug('Onvif. The adapter instance is already installed.');
        cb?.(false);
    }
}

function s4(): string {
    return (((1 + Math.random()) * 0x10000) | 0).toString(16).substring(1);
}

function guid(): string {
    return `${s4() + s4()}-${s4()}-${s4()}-${s4()}-${s4()}${s4()}${s4()}`;
}

const Discovery = Object.create(new events.EventEmitter());

type ProbeCallback = (error: unknown, cams: ProtocolData[] | null) => void;

function discoveryProbe(options: DetectOptions, callback: ProbeCallback | null): void {
    const cams: ProtocolData[] = [];
    const messageID = `urn:uuid:${guid()}`;
    const request = Buffer.from(
            `<Envelope xmlns="http://www.w3.org/2003/05/soap-envelope" xmlns:dn="http://www.onvif.org/ver10/network/wsdl">` +
                `<Header>` +
                `<wsa:MessageID xmlns:wsa="http://schemas.xmlsoap.org/ws/2004/08/addressing">${
                    messageID
                }</wsa:MessageID>` +
                `<wsa:To xmlns:wsa="http://schemas.xmlsoap.org/ws/2004/08/addressing">urn:schemas-xmlsoap-org:ws:2005:04:discovery</wsa:To>` +
                `<wsa:Action xmlns:wsa="http://schemas.xmlsoap.org/ws/2004/08/addressing">http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</wsa:Action>` +
                `</Header>` +
                `<Body>` +
                `<Probe xmlns="http://schemas.xmlsoap.org/ws/2005/04/discovery" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
                `<Types>dn:NetworkVideoTransmitter</Types>` +
                `<Scopes />` +
                `</Probe>` +
                `</Body>` +
                `</Envelope>`,
        ),
        socket = require('node:dgram').createSocket('udp4');

    socket.on('error', (err: unknown): void => {
        Discovery.emit('error', err);
        callback?.(err, null);
    });

    const listener = function (msg: ProtocolData, rinfo: RemoteInfo): void {
        let message = msg.toString();
        options.log.debug(`Onvif. listener: msg = ${JSON.stringify(message)}`);
        options.log.debug(`Onvif. listener: rinfo = ${JSON.stringify(rinfo)}`);
        let start = message.indexOf('<d:XAddrs>') + 10;
        if (start > 10) {
            let end = message.indexOf('</d:XAddrs>');
            message = message.substring(start, end);
            options.log.debug(`Onvif. listener: msg = ${JSON.stringify(message)}`);
            start = message.indexOf('://') + 3;
            end = message.indexOf('/onvif/');
            message = message.substring(start, end);
            message = message.split(':');
            options.log.debug(`Onvif. listener ip: ${message[0]}:${message[1]}`);
            cams.push({
                ip: message[0],
                port: message[1],
            });
        }
    };

    socket.on('message', listener);
    socket.send(request, 0, request.length, 3702, '239.255.255.250');

    setTimeout(
        function (this: unknown): void {
            socket.removeListener('message', listener);
            socket.close();
            callback?.(null, cams);
        }.bind(null),
        5000,
    );
}

export function detect(
    ip: string,
    device: DiscoveryDevice,
    options: DetectOptions,
    callback: DetectCallback | null,
): void {
    function cb(err: unknown, is: boolean, ip: string): void {
        if (callback) {
            callback(err, is, ip);
            callback = null;
        }
    }

    discoveryProbe(options, (err, cams): void => {
        if (err) {
            cb?.(err, false, ip);
        } else {
            let ports = '';
            const ip_list: string[] = [];
            let splits;
            let start_range;
            let end_range;
            let count = 0;
            cams!.forEach((device: ProtocolData): void => {
                if (!device.port && !device.ip) {
                    return;
                }
                count++;
                if (device.port && ports.indexOf(device.port) < 0) {
                    if (ports.length > 1) {
                        ports = `${ports}, ${device.port}`;
                    } else {
                        ports = device.port;
                    }
                }
                if (device.ip) {
                    if (ip_list.indexOf(device.ip) === -1) {
                        ip_list.push(device.ip);
                    }
                    splits = device.ip.split('.');
                    splits[3] = 1;
                    start_range = splits.join('.');
                    splits[3] = 254;
                    end_range = splits.join('.');
                }
            });

            device = {
                _addr: ip,
                count: count,
                start_range: start_range,
                end_range: end_range,
                ip_list: ip_list,
                ports: ports,
            };
            options.log.debug(`Onvif. device = ${JSON.stringify(device)}`);
            if (count == 0) {
                cb?.(null, false, ip);
            } else {
                addInstance(device, options, (state: boolean): void => {
                    cb?.(null, state, ip);
                });
            }
        }
    });
}

export const type = ['udp'];
export const timeout = 6000;
