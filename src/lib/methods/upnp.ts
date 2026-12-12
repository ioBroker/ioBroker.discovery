import type { RemoteInfo } from 'node:dgram';
import * as tools from '../tools';
import type { MethodInstance, ProtocolData } from '../types';

//const dns = require('node:dns');
let UPnPClient: any;

function discoverUpnp(self: MethodInstance): void {
    self.timeout = ~~self.timeout || 15000; // 15 seconds because of HUE

    try {
        UPnPClient ||= require('node-ssdp').Client;
    } catch (e) {
        return self.done(`Cannot init discoverUpnp: ${e.message}`);
    }

    // Since node-ssdp 5 one client does both: it sends the M-SEARCH and listens on UDP 1900 for
    // the NOTIFY messages (advertise-alive). The second client with sourcePort 1900 that version 4
    // needed for that would now deliver every NOTIFY twice.
    let client = new UPnPClient();

    self.close = (): void => {
        // cleared first: a stop() during the start calls the start callback with an error at once
        const closing = client;
        client = null;
        closing?.stop();
    };
    self.setTimeout(self.timeout);

    client.on('advertise-alive', (headers: ProtocolData, rinfo: RemoteInfo): any =>
        self.parseMessage(headers, 0, rinfo),
    );
    client.on('response', (headers: ProtocolData, statusCode: unknown, rinfo: RemoteInfo): any =>
        self.parseMessage(headers, statusCode, rinfo),
    );

    self.parseMessage = async function (headers: ProtocolData, statusCode: unknown, rinfo: RemoteInfo): Promise<void> {
        if (!rinfo?.address) {
            return;
        }

        if (headers.LOCATION) {
            await new Promise(resolve => setTimeout(resolve, 3000));
            try {
                headers._location = await tools.httpGet(headers.LOCATION);
            } catch {
                // ignore
            }
        }
        const obj = {
            // _data: rinfo,
            _addr: rinfo.address,
            _name: '',
            _upnp: headers,
        };

        self.adapter.log.debug(`UPNP Answer from ${rinfo.address}: ${JSON.stringify(obj)}`);

        if (self.halt === true || self.halt[self.source] === true) {
            return self.done();
        }

        self.addDevice(obj);
    };

    client.on('error', self.done.bind(self));
    self.adapter.log.info('Discovering UPnP devices...');
    // Since node-ssdp 6 a failed start() whose error nobody takes ends the process, so it always
    // gets a callback. It fails when UDP 1900 cannot be bound, e.g. because another program holds
    // it without address reuse; node-ssdp has closed its sockets again by then.
    client.start((err?: Error | null): void => {
        if (!client) {
            return; // closed before the start was done
        }
        if (err) {
            client = null;
            return self.done(`Cannot start UPnP discovery: ${err.message}`);
        }
        client.search('ssdp:all');
    });
}

export const browse = discoverUpnp;
export const type = 'upnp';
export const source = 'upnp';
export const timeout = 15000;

export const options = {
    upnpTimeout: {
        min: 1000,
        max: 60000,
        type: 'number',
    },
};
