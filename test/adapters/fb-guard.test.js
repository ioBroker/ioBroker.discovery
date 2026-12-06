'use strict';

const assert = require('node:assert');
const path = require('node:path');

const mod = require(path.join('..', '..', 'build', 'lib', 'adapters', 'fb-guard.js'));

function freshOptions(existingInstances = []) {
    return {
        newInstances: [],
        existingInstances,
        enums: null,
        language: 'en',
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    };
}

function detect(device, options, ip = '192.168.178.1') {
    return new Promise(resolve => mod.detect(ip, device, options, (err, found) => resolve({ err, found })));
}

// http://<ip>:49000/igddesc.xml of a FRITZ!Box 7590 (FRITZ!OS 8.51), shortened; the UDN is replaced
const FRITZBOX_IGD = `<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
<specVersion><major>1</major><minor>0</minor></specVersion>
<device>
<deviceType>urn:schemas-upnp-org:device:InternetGatewayDevice:1</deviceType>
<friendlyName>FRITZ!Box 7590</friendlyName>
<manufacturer>FRITZ! GmbH</manufacturer>
<manufacturerURL>https://fritz.com</manufacturerURL>
<modelDescription>FRITZ!Box 7590</modelDescription>
<modelName>FRITZ!Box 7590</modelName>
<modelNumber>7590avm</modelNumber>
<UDN>uuid:00000000-0000-0000-0000-000000000000</UDN>
</device>
</root>`;

// http://<ip>:49000/tr64desc.xml of a FRITZ!Powerline 1260E in repeater/bridge use, shortened; name and UDN
// replaced. It calls itself InternetGatewayDevice in the TR-064 namespace, but has no igddesc.xml (404).
const POWERLINE_TR64 = `<?xml version="1.0"?>
<root xmlns="urn:dslforum-org:device-1-0">
<device>
<deviceType>urn:dslforum-org:device:InternetGatewayDevice:1</deviceType>
<friendlyName>fritz.powerline</friendlyName>
<manufacturer>FRITZ! GmbH</manufacturer>
<manufacturerURL>https://fritz.com</manufacturerURL>
<modelDescription>FRITZ!Powerline 1260E</modelDescription>
<modelName>FRITZ!Powerline 1260E</modelName>
<modelNumber>1260 - avm</modelNumber>
<UDN>uuid:00000000-0000-0000-0000-000000000001</UDN>
</device>
</root>`;

// not from a device: a router of another make, and the media server description a FRITZ!Box also announces
const OTHER_ROUTER_IGD = FRITZBOX_IGD.replace(/FRITZ!Box 7590/g, 'Archer C7').replace('FRITZ! GmbH', 'TP-Link');
const MEDIA_SERVER = FRITZBOX_IGD.replace('InternetGatewayDevice:1', 'MediaServer:1');

const igd = { LOCATION: 'http://192.168.178.1:49000/igddesc.xml', _location: FRITZBOX_IGD };

describe('fb-guard detection', () => {
    it('proposes one instance per FRITZ!Box', async () => {
        const options = freshOptions();
        const { err, found } = await detect({ _upnp: [igd] }, options);
        assert.strictEqual(err, null);
        assert.strictEqual(found, true);
        assert.strictEqual(options.newInstances.length, 1);
        assert.strictEqual(options.newInstances[0]._id, 'system.adapter.fb-guard.0');
        assert.deepStrictEqual(options.newInstances[0].native, { host: '192.168.178.1' });
        assert.deepStrictEqual(options.newInstances[0].comment.add, ['FRITZ!Box 7590', '192.168.178.1']);
    });

    it('finds the router among several answers of the same box', async () => {
        const options = freshOptions();
        const other = { LOCATION: 'http://192.168.178.1:49000/MediaServerDevDesc.xml', _location: MEDIA_SERVER };
        const { found } = await detect({ _upnp: [other, igd] }, options);
        assert.strictEqual(found, true);
    });

    it('skips a box that already has an instance', async () => {
        const options = freshOptions([
            { _id: 'system.adapter.fb-guard.0', common: { name: 'fb-guard' }, native: { host: '192.168.178.1' } },
        ]);
        const { found } = await detect({ _upnp: [igd] }, options);
        assert.strictEqual(found, false);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('does not take a router of another make', async () => {
        const options = freshOptions();
        const { found } = await detect({ _upnp: [{ _location: OTHER_ROUTER_IGD }] }, options);
        assert.strictEqual(found, false);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('does not take a FRITZ!Powerline', async () => {
        const options = freshOptions();
        const powerline = { LOCATION: 'http://192.168.178.25:49000/tr64desc.xml', _location: POWERLINE_TR64 };
        const { found } = await detect({ _upnp: [powerline] }, options, '192.168.178.25');
        assert.strictEqual(found, false);
        assert.strictEqual(options.newInstances.length, 0);
    });

    it('does not take a description that is not a router', async () => {
        const { found } = await detect({ _upnp: [{ _location: MEDIA_SERVER }] }, freshOptions());
        assert.strictEqual(found, false);
    });

    it('copes with devices without a description', async () => {
        assert.strictEqual((await detect({}, freshOptions())).found, false);
        assert.strictEqual((await detect({ _upnp: [{ USN: 'uuid:x' }] }, freshOptions())).found, false);
    });
});
