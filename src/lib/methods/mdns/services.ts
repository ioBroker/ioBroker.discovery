/** What the mdns method asks for. A detection module of type `mdns` needs its service type here */
export const SERVICES = [
    '_services._dns-sd._udp.local',
    '_raop._tcp.local',
    '_sleep-proxy.-udp',
    '_homekit._tcp',
    '_amzn-wplay._tcp.local',
    '_http._tcp.local',
    '_mieleathome._tcp',
    '_services._dns-sd._udp.local',
    '_touch-able._udp',
    '_coap._udp.local', // used to discover tradfri devices
    '_dhnap._tcp.local', // used to discover mydlink devices (HNAP)
    '_dcp._tcp.local', // used to discover mydlink devices (websocket, e.g. DSP-W115)
    '_beaver._tcp.local', // MHI WF-RAC WLAN modules
    'venus.local', // For Victron devices
    // Service types below were read out of the respective adapter's own discovery code
    '_shelly._tcp.local', // Shelly generation 2 and newer; generation 1 answers on _http._tcp
    '_elg._tcp.local', // Elgato Key Light
    '_hwenergy._tcp.local', // HomeWizard Energy
    '_homewizard._tcp.local', // HomeWizard, older firmware
    '_zapp._tcp.local', // Feller zeptrion / zApp
    '_samsungmsf._tcp.local', // Samsung TV, multiscreen framework
    '_samsungtv._tcp.local',
    '_esphomelib._tcp.local', // ESPHome, from @2colors/esphome-native-api
    '_matterc._udp.local', // Matter node waiting to be commissioned
    '_matter._tcp.local', // Matter node already in a fabric
    '_siegenia._tcp.local', // Siegenia windows and ventilation, the type its own browser matches on
    '_zendure._tcp.local', // Zendure SolarFlow / Hyper / AIO with the local zenSDK API
    '_switcher_ctrl._udp.local', // Blackmagic ATEM switchers, control port 9910
    '_ipp._tcp.local', // IPP printers, the types ioBroker.ipp browses in printerDiscovery.ts
    '_ipps._tcp.local', // IPP over TLS, same source
    '_opendtu._tcp.local', // OpenDTU, announced next to _http._tcp in its NetworkSettings.cpp (mDNS off by default)
    '_snapmaker._tcp.local', // Snapmaker U1; TXT machine_type identifies the model, SRV is MQTT
    '_androidtvremote2._tcp.local', // Android TV Remote Service (SHIELD, Google TV), ioBroker.androidtv
    '_ihsp._tcp.local', // IKEA DIRIGERA hub, the type ioBroker.dirigera and lpgera/dirigera query
    '_maro._tcp.local', // MARO Model 1 espresso machine, local REST API (firmware 2.2.1 answers with a PTR record only)
    '_miio._udp.local', // miIO devices (Xiaomi, Roborock, Dreame, Viomi); the instance name carries the model
];
