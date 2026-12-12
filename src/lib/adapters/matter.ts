import * as ble from '../ble';
import * as tools from '../tools';
import type { DetectCallback, DetectOptions, DiscoveryDevice } from '../types';

const adapterName = 'matter';

// Service types taken from the Matter reference implementation (@matter/protocol):
//   _matterc._udp  a node waiting to be commissioned
//   _matter._tcp   a node that is already part of a fabric
//   _matterd._udp  a commissioner, i.e. another controller - deliberately not matched here,
//                  otherwise every Apple TV or Google hub would propose the matter adapter
const COMMISSIONABLE = '_matterc._udp';
const OPERATIONAL = '_matter._tcp';

/**
 * A device waiting to be commissioned over Bluetooth advertises service data of the Matter service
 * `fff6`, 8 bytes long, and takes connections - the test of matter.js itself
 * (packages/nodejs-ble/src/NobleBleClient.ts:185-195, MatterBle.SERVICE_UUID_SHORT in
 * packages/protocol/src/ble/BleConsts.ts). `connectable` is missing in the packets of an older
 * ble-gateway, so only an explicit `false` rules a device out.
 */
const MATTER_BLE_SERVICE = 'fff6';

export const gatewayFilters: ble.GatewayFilter[] = [{ serviceUuids: [MATTER_BLE_SERVICE] }];

function isCommissionableOverBle(device: DiscoveryDevice): boolean {
    const data = ble.serviceData(device, MATTER_BLE_SERVICE);
    return data?.length === 8 && device._ble?.connectable !== false;
}

/**
 * Build the label from the TXT record the device announced.
 *
 * `DN` is the device name, `VP` the vendor and product id as `vendor+product`. Both are
 * optional, so the announced host name stays the fallback.
 */
function describe(device: DiscoveryDevice, ip: string): string {
    const txt = tools.mdnsTxt(device);
    const name = txt.DN || tools.mdnsName(device);
    const vendorProduct = txt.VP ? ` [${txt.VP}]` : '';
    return `${name || ip}${vendorProduct} (${ip})`;
}

export function detect(ip: string, device: DiscoveryDevice, options: DetectOptions, callback: DetectCallback): void {
    if (device._type === 'ble') {
        if (!isCommissionableOverBle(device)) {
            return callback(null, false, ip);
        }
        options.log.debug(`Matter device waiting to be commissioned over Bluetooth at ${ip}`);
        // waits to be commissioned, which the controller does not do by itself - offered next to an instance too
        tools.proposeSharedInstance(
            adapterName,
            ble.deviceLabel(device, 'Matter device (Bluetooth)'),
            options,
            undefined,
            true,
        );
        const proposal = tools.pendingProposal(options, adapterName);
        // The controller commissions over Bluetooth only when that is switched on in its settings and
        // it knows the WiFi or Thread network to hand over (src/matter/ControllerNode.ts:231-243 of
        // ioBroker.matter) - the switch lives in the object matter.N.controller, not in native.
        if (proposal?.comment && !proposal.comment.text) {
            proposal.comment.text =
                'Switch on Bluetooth in the controller settings and enter the WiFi or Thread network, then pair the device';
        }
        return callback(null, true, ip);
    }

    const commissionable = tools.hasMdnsService(device, COMMISSIONABLE);
    const operational = tools.hasMdnsService(device, OPERATIONAL);

    if (!commissionable && !operational) {
        return callback(null, false, ip);
    }

    // A node that is already in a fabric is most likely paired to the very instance we would
    // be proposing - only offer it while no matter instance exists at all.
    if (!commissionable && tools.findInstance(options, adapterName)?._existing) {
        options.log.debug(`Matter node at ${ip} is already commissioned, skipping`);
        return callback(null, false, ip);
    }

    options.log.debug(`Matter device detected at ${ip} (${commissionable ? 'commissionable' : 'operational'})`);

    // The matter adapter is the controller for the whole fabric and keeps no device list in
    // `native` - one instance covers every node, pairing happens inside the adapter.
    // A commissionable node waits for the user to pair it - offered next to a configured instance
    // too, unlike the devices of the other shared adapters, which find their devices themselves.
    tools.proposeSharedInstance(adapterName, describe(device, ip), options, undefined, commissionable);
    callback(null, true, ip);
}

export const type = ['mdns', 'ble'];
export const timeout = 1500;
