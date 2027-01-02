import type { DiscoveryDevice, MethodInstance } from '../types';
import { openMdns } from './mdns/client';
import { SERVICES } from './mdns/services';

const methodName = 'mdns';

export function browse(this: MethodInstance, self: MethodInstance): void {
    self.setTimeout(self.timeout, { timeout: false });

    this.log.info('Discovering mDNS devices...');

    const closeSockets = openMdns({
        names: SERVICES,
        onEntry: entry => {
            const device: DiscoveryDevice = {
                _addr: entry.ip,
                _name: entry.name,
                _mdns: { ...entry },
            };

            if (self.addDevice(device) === 'halt') {
                self.done();
            }
        },
        onError: (address, error) => self.log.debug(`mdns: cannot use ${address}: ${error.message}`),
    });

    const timer = setTimeout(() => this.close(), parseInt(self.timeout as unknown as string, 10) || 10000);

    this.close = (): void => {
        clearTimeout(timer);
        closeSockets();
        self.done();
    };
}

export const foundCount = 0; // if needed, do only read
export const progress = 0;
// end
////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

export const type = 'mdns';
//exports.subType = 'mdns';
export const source = methodName;
export const timeout = 15000;

export const options = {};

// exports.options = {
//     mdnsTimeout: {
//         min: 15000,
//         max: 60000,
//         type: 'number'
//     }
// };
