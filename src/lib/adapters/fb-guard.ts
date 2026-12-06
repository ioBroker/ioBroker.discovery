import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice, ProtocolData } from '../types';

const adapterName = 'fb-guard';

// A FRITZ!Box answers the SSDP search with several descriptions. The one that identifies the router is
// the InternetGatewayDevice at http://<ip>:49000/igddesc.xml (seen on a FRITZ!Box 7590, FRITZ!OS 8.51):
//   <deviceType>urn:schemas-upnp-org:device:InternetGatewayDevice:1</deviceType>
//   <friendlyName>FRITZ!Box 7590</friendlyName>
//   <modelName>FRITZ!Box 7590</modelName>
// Repeaters, powerline adapters and the like announce no InternetGatewayDevice and do not match.
// The root device comes first in the description, so the first modelName is the one of the box.
const DEVICE_TYPE = 'urn:schemas-upnp-org:device:InternetGatewayDevice';
const MODEL = /<modelName>\s*(FRITZ!Box[^<]*?)\s*<\/modelName>/;

function findModel(upnp: ProtocolData): string | null {
    for (const entry of ([] as ProtocolData[]).concat(upnp || [])) {
        const description: unknown = entry?._location;
        if (typeof description === 'string' && description.includes(DEVICE_TYPE)) {
            const model = MODEL.exec(description);
            if (model) {
                return model[1];
            }
        }
    }
    return null;
}

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    const model = findModel(device._upnp);
    if (!model) {
        return callback(null, false, ip);
    }

    // one instance per box, addressed by `native.host`; the user name and password are entered in the adapter
    if (tools.findInstance(options, adapterName, obj => obj.native?.host === ip)) {
        return callback(null, false, ip);
    }

    options.log.debug(`${model} detected at ${ip}`);
    options.newInstances.push({
        _id: tools.getNextInstanceID(adapterName, options),
        common: { name: adapterName },
        native: { host: ip },
        comment: { add: [model, ip] },
    });
    callback(null, true, ip);
}

export const type = ['upnp'];
export const timeout = 500;
