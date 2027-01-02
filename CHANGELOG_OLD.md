# Older changes
## 5.8.0 (2026-12-12)
* (Flyor) Detect FRITZ!Box routers from their UPnP description and propose the fb-guard adapter, with the address filled in
* (ChristianPeymann) Detect Theben CONEXA 3.0 gateways via their HTTPS/Digest fingerprint and propose a conexa instance with the gateway address prefilled
* (Azador) Detect Epson projectors from their answer to the ESC/VP.net connect request on port 3629 and propose one epson-esc-vp21 instance per projector
* (@slimline33) Detect OpenEPaperLink access points from a read-only `GET /sysinfo` on port 80 (they announce nothing via mDNS or SSDP) and propose one openepaperlink instance with the access points in `native.aps`
* (typhosj) Detect the IKEA DIRIGERA hub from its `_ihsp._tcp` mDNS announcement and propose one dirigera instance per hub, with its address filled in - pairing is done in the instance settings

## 5.7.0 (2026-12-12)
* (typhosj) Detect GoodWe inverters with the WiFi/LAN dongle 2.0 over Modbus TCP (port 502) when they stay silent on UDP 8899 (#527)
* (GermanBluefox) New discovery method "ble": it listens 30 s to Bluetooth LE advertisements - through ble-gateway if one runs, else with the controller of the host when no other adapter holds it - and proposes ble (BTHome, Xiaomi, RuuviTag), wattcycle, homekit-controller, matter, easee, nubert-sub and witmotion for the devices it recognises
* (GermanBluefox) Victron Cerbo GX: the address is proposed in `mqttHost`, where the adapter reads it, and a configured instance is recognised - it was `host`, so an existing instance got a second proposal
* (GermanBluefox) A Shelly the user renamed is recognised whichever name it announces first: it answers with the given name and with its original `shelly...` one side by side, and only the first was looked at
* (GermanBluefox) No more "extension" of a configured shelly, esphome, wled, sonoff, ipp, ... instance with every device the scan found: these adapters find their devices themselves, and applying it changed nothing - it only stood in the list and in the badge of the discovery button. A Matter device waiting to be commissioned is still offered next to a configured matter instance
* (GermanBluefox) The device table names the proposed adapter for every device of a shared proposal (shelly, esphome, wled, sonoff, matter, the Bluetooth devices, ...) - it did only for the first one, the further devices were listed in the proposal but showed none
* (GermanBluefox) The number of devices found is written once more at the end of the search, so that a method that reports its devices only at its end (ble) is not shown with none
* (GermanBluefox) Updated packages, among them node-ssdp 6: the UPnP search runs with one client now, which also receives the announcements on port 1900, and ends with a warning when that port cannot be bound

## 5.6.0 (2026-11-26)
* (GermanBluefox) Fixed crash of sma-em detection (addMembership EADDRINUSE) when several interfaces share the same IPv4 address (#513)
* (@Schimi1983) Detect OpenDTU from its `_opendtu._tcp` mDNS announcement and propose one opendtu instance per OpenDTU, with its address filled in. The address is checked first, so an mDNS reflector never ends up as the OpenDTU's address
* (Negalein) Detect Snapmaker U1 printers from their model-specific mDNS announcement or a read-only Moonraker system-info request, and propose one snapmaker-u1 instance per printer
* (Schimi1983) Detect Android TV / Google TV devices (NVIDIA SHIELD, Google TV, Android TV sets) from their `_androidtvremote2._tcp` mDNS announcement and an open remote port 6466, and propose one androidtv instance with all of them as device type "standard" - pairing is done in the Devices tab of the adapter
* (Schimi1983) Detect Jellyfin media servers by their client discovery on UDP 7359 (`who is JellyfinServer?`) and propose a jellyfin instance with the server address filled in - the API key still has to be entered
* (SmarthomeElektroniker) Detect Sungrow WiNet-S/WiNet-S2 communication modules from their `WiNet-WebServer._http._tcp` mDNS announcement and propose a read-only sungrow-local instance with the module's address

## 5.5.0 (2026-11-23)
* (SmarthomeElektroniker) Detect Faikout (formerly Faikin) air-conditioner modules from their bare `_http._tcp` mDNS announcement and the RevK firmware footer of their start page (one `GET /`), and propose one faikout instance for all of them, with nothing pre-filled
* (@Voodoo2man) Detect IPP and IPPS network printers from their `_ipp._tcp` / `_ipps._tcp` mDNS announcement and propose one ipp instance for all of them, with nothing pre-filled - the printers themselves are added in the Device Manager of the ipp adapter

## 5.4.1 (2026-11-19)
* (@GermanBluefox) The build checks that every adapter discovery can propose exists in the latest repository, and a weekly workflow opens an issue when one leaves it (#508). The detections for hue-extended, landroid and zwave are removed: none of these adapters exists any more
* (@GermanBluefox) A scan runs the detection for an adapter only when the adapter is in the active repository. With several active repositories their adapters now add up (before, every detection ran), a change of the active repository applies from the next scan on, and "Propose only adapters that are installed here" also holds while the repository has not been downloaded yet

## 5.4.0 (2026-11-19)
* (hobbyquaker) Detect openccu-lite from its open version answer and propose hm-rpc instances in openccu-lite mode instead of the classic ones - it has no ReGa and does not forward `init`, so neither hm-rega nor an init-based hm-rpc instance is proposed for it, even when its classic RPC ports are switched on. One instance is proposed per interface the system names in its version answer (on older systems: the interfaces its classic ports show, else HmIP-RF and BidCos-RF); the instance is then paired in its settings
* (SmarthomeElektroniker) Detect Miele@home appliances from their `_mieleathome._tcp` mDNS announcement and propose one miele-local instance for the household, with the appliance addresses in its device list
* (AlanSRU) Detect Blustream presentation switchers, matrices and video-wall processors from their `STATUS` header on telnet port 23 and propose the blustream-mfp adapter with the matching device model
* (djlex83) Detect the Möhlenhoff Alpha 2 floor heating base station from the `<TYPE>EZRCTRL…</TYPE>` of its `/data/static.xml` and propose the alpha2 adapter

## 5.3.0 (2026-11-09)
* (AlanSRU) Detect Sky Q and Sky+HD boxes from the greeting on their remote-control port 49160 and propose the sky-remote adapter
* (AlanSRU) Detect Blackmagic ATEM switchers from their `_switcher_ctrl._udp` mDNS announcement and propose the blackmagic-atem adapter
* (@GermanBluefox) The WLED detection no longer logs an error for every device with a single mDNS PTR record, finds a WLED that announces only its own service, and proposes one instance for all WLEDs, which is how the adapter works
* (@GermanBluefox) The ping on Windows no longer reads `process.env`, which does not go with compact mode
* (@GermanBluefox) `npm run test:integration` now runs every test file on Linux and macOS too - the shell had been expanding the pattern to `test/adapters` only

## 5.2.0 (2026-10-08)
* (nograx) Detect Zendure SolarFlow, Hyper and AIO devices with the local zenSDK API via mDNS and propose the zendure-solarflow adapter
* (@GermanBluefox) The Zendure proposal sets `connectionMode: local` - in the default cloud mode the instance stops at the missing cloud key and never looks for devices

## 5.1.2 (2026-10-02)
* (ChrMaass) Detect SIKU / Oxxify Smart fans with a read-only UDP broadcast and propose one siku instance for all fans
* (@GermanBluefox) The SIKU probe no longer demands both identifying parameters - the siku adapter does not either, and a fan that answers only one was being hidden from it
* (@GermanBluefox) The SIKU probe asks from a free port when UDP 4000 is taken, instead of dropping the whole detection

## 5.1.1 (2026-08-31)
* (bluefox) The ping scan says so when this host may not send ICMP and sweeps the range over TCP instead (#247)
* (bluefox) The scan can now run on a timer, with a selectable set of methods - mdns, ping, udp and upnp by default
* (bluefox) Every finished scan writes the devices it found below `discovery.0.devices`
* (bluefox) The instance has settings again: two tabs with a start button, the live scan state and the device list
* (bluefox) The device tab is a real table now: sortable, filterable, and it fills itself from `system.discovery`
* (bluefox) The device table shows the icon of every proposed adapter that is installed on this host
* (bluefox) A scheduled scan raises a notification when it proposes something that was not proposed before
* (bluefox) The texts of the settings dialog moved into `admin/i18n`, complete in all eleven languages
* (bluefox) `adminUI.config` is repaired at start-up, js-controller does not update that field on an upgrade
* (bluefox) The adapter was refactored to TypeScript: sources moved to `src/`, the build output to `build/`
* (bluefox) Minimum node.js version is 22.19.0 now

## 5.0.1 (2026-07-03)
* (ioBroker-Bot) Adapter requires js-controller >= 6.0.11 now.
* (Eistee82) Fix Hoymiles HMS discovery: correct a require path and align native config with hoymiles 0.3.4 device-array schema
* (iobroker-bot) Adapter requires node.js >= 20 now.
* (UncleSamSwiss) Remove obsolete squeezebox adapter
* (GermanBluefox) Packages were updated
* (GermanBluefox) Added victron-cerbo

## 5.0.0 (2024-07-21)
* (bluefox) Packages updated
* (bluefox) Minimum node.js version is 18.x
* (bluefox) Updated licenses for knx and jarvis

## 4.5.0 (2024-04-21)
* (pr0crstntr) Added Air-Q

## 4.4.0 (2024-02-23)
* (klein0r) Added WLED
* (klein0r) Added LaMetric
* (Jey-Cee) Removed net-tools from proposals

## 4.3.0 (2024-02-21)
* (bluefox) Replaced vis with vis-2

## 4.2.0 (2023-10-09)
* (pdbjjens) Changed detection of myvbus and resol

## 4.1.0 (2023-09-25)
* (pdbjjens) Added detection of myvbus and resol

## 4.0.0 (2023-09-04)
* (pdbjjens) Added: frontier_silicon, sma-em, and speedwire
* (bluefox) Dropped node14 support, refactoring

## 3.2.0 (2023-06-15)
* (sbormann) Added iControl to the suggested adapters

## 3.1.0 (2022-10-10)
* (bluefox) Corrected syntax error in the german translation

## 3.0.6 (2022-10-09)
* (Apollon77) Prepare for future js-controller versions
* (Apollon77) Prevent crash cases

## 3.0.5 (2022-06-16)
* (Apollon77) Fix potential crash cases reported by Sentry

## 3.0.4 (2022-06-09)
* (bluefox) Disable configuration settings for this adapter

## 3.0.3 (2022-04-01)
* (Apollon77) Fix crash cases reported by Sentry

## 3.0.2 (2022-03-21)
* (bluefox) Updated `serialport` package

## 2.8.0 (2022-02-20)
* (boellner) added `openknx`
* (git-kick) added `e3dc-rscp`

## 2.7.5 (2021-11-09)
* (Apollon77) Fix `kecontact` detection (Sentry IOBROKER-DISCOVERY-3P)

## 2.7.4 (2021-11-09)
* (bluefox) Replaced `flot` with `eCharts`
* (bluefox) info Adapter removed

## 2.7.3 (2021-10-05)
* (Sneak-L8) updated `kecontact` detection

## 2.7.2 (2021-08-31)
* (Sneak-L8) support `KeBa KeContact P30`

## 2.7.0 (2021-07-01)
* (hacki11) Added discovery for `BSBLan` and `ValloxMV`
* (Apollon77) Optimize for js-controller 3.3

## 2.6.3 (2021-05-03)
* (bluefox) Added support of Admin5

## 2.6.2 (2021-04-13)
* (Apollon77) Fixed the crash case in mihome discovery (Sentry IOBROKER-DISCOVERY-30)
* (Apollon77) Fixed the crash case in ping logic (Sentry IOBROKER-DISCOVERY-2Y)
* (Apollon77) Fixed the crash case in hf-lpb100 logic (Sentry IOBROKER-DISCOVERY-34)

## 2.6.1 (2021-02-28)
* (JeyCee) added iot and net-tools
* (Apollon77) Adjust and optimize UDP and UPnP discoveries
* (Apollon77) Added an option to specify the "own IP address" and netmask to also allow discovery for e.g. docker cases where an external network should be scanned
* (Apollon77) Fix ping progress counter when scanning multiple ip ranges
* (JeyCee) removed mobile
* (Apollon77) fix sonos and synology
* (JeyCee) UI adjustments
* (Apollon77) Fix crash cases (Sentry IOBROKER-DISCOVERY-2Q)

## 2.5.0 (2021-01-11)
* (Zefau) Replace nuki2 with nuki-extended
* (Zefau) Suggest jarvis for discovery as advice
* (Apollon77) Added checks on broadlink2 discovery to prevent the crash case (Sentry IOBROKER-DISCOVERY-2H)

## 2.4.1 (2020-12-06)
* (Apollon77) Fixed the potential crash case in lightify (Sentry IOBROKER-DISCOVERY-2D)
* (Apollon77) Fixed the potential crash case (Sentry IOBROKER-DISCOVERY-2C)

## 2.4.0 (2020-11-29)
* (withstu) added heos

## 2.3.11 (2020-08-08)
* (Grizzelbee) Added MieleCloudService

## 2.3.10 (2020-07-26)
* (MiSchroe) Discovery Velux KLF-200 updated to new firmware

## 2.3.9 (2020-07-17)
* (Apollon77) Added error handling to onvif discovery (Sentry IOBROKER-DISCOVERY-13)
* (Apollon77) Added error handling to smapee discovery (Sentry IOBROKER-DISCOVERY-14)
* (Apollon77) Added error handling to synology discovery (Sentry IOBROKER-DISCOVERY-1A)
* (Apollon77) Update mndp library to prevent crashes (Sentry IOBROKER-DISCOVERY-15+)

## 2.3.7 (2020-06-11)
* (Apollon77) Added error handling for Synology detection (Sentry IOBROKER-DISCOVERY-E)

## 2.3.6 (2020-05-02)
* (Garfonso) Added mydlink adapter
* (haba1234) New adapter added: Onvif
* (Apollon77) serial device discovery fixed

## 2.3.4 (2020-04-30)
* (Apollon77) make sure to check if initialization was done when ending (Sentry IOBROKER-DISCOVERY-8) 
* (APollon77) fix megad discovery error

## 2.3.3 (2020-04-23)
* (Apollon77) corrected access to a wrong variable (Sentry IOBROKER-DISCOVERY-3)
* (Apollon77) catch http errors better (Sentry IOBROKER-DISCOVERY-2)

## 2.3.2 (2020-04-18)
* (Apollon77) Fix potential crash in knx discovery

## 2.3.1 (2020-04-16)
* (instalator) Added Synology, Onkyo, Mpd, Mikrotik
* (instalator) Fixed eKey, Mihome, Broadlink2, Plex
* (instalator) Several optimizations and fixing of crash causes
* (Apollon77) Added Sentry Crash Reporting for js-controller 3.0
* (bluefox) Refactoring

## 2.2.2 (2020-02-13)
* (dkleber89) Added discovery for Beckhoff PLC
* (forelleblau) Added discovery for Solarlog
* (oweitman) Added discovery for SqueezeboxRPC

## 2.1.0 (2020-01-21)
* (foxriver76) no longer use `adapter.objects`
* __js-controller > 2.0.0 required__

## 2.0.0 (2019-05-15)
* (thewhobox) Code refactoring
* (thewhobox) Added emby detection
* (frankjoke) boradlink => broadlink2
* (bluefox) Small fixes
* (Apollon77) Support for nodejs 12 added, nodejs 4 is no longer supported!

## 1.3.0 (2019-01-04)
* (bluefox) Added support of the compact mode
* (ldittmar) info Adapter added

## 1.2.4 (2018-09-22)
* (bluefox) Small GUI update was made
* (rg-engineering) Added ebus

## 1.2.3 (2018-09-13)
* (bluefox) Proxmox was fixed
* (unltdnetworx) solarwatt
* (Michael Schroeder) klf200
* (bluefox) Use OpenStreetMap
* (MeisterTR) yeelight
* (unltdnetworx) stiebel-isg
* (BuZZy1337) doorbird

## 1.2.1 (2018-07-28)
* (bluefox) New adapter added: DENON

## 1.1.1 (2018-03-27)
* (bluefox) New adapter added: ekey, Home Assistant, FHEM

## 1.1.0 (2018-01-23)
* (Apollon77) Upgrade Serialport Library

## 1.0.2 (2018-01-13)
* (bluefox) ready for admin3

## 1.0.1 (2017-12-28)
* Fix Epson Stylus PX830
* Added Bose Soundtouch

## 1.0.0 (2017-10-18)
* (pix) Added Epson Stylus PX830
* (pix) Added Homepilot
* (Samuel Weibel) Loxone

## 0.4.5 (2017-08-25)
* (Apollon77) Fixes in mihome

## 0.4.4 (2017-06-01)
* (bluefox) Added lgtv
* (bluefox) disable serial by default. It must be explicitly enabled every time
* (bluefox) Added mihome

## 0.4.2 (2017-05-17)
* (bluefox) Added discovery methods selection

## 0.4.0 (2017-05-01)
* (soef) Added SamsungTV, Lightify, Miele and yamaha
* (soef) Added new discovery method mDNS
* (bluefox) Added openhab, Broadlink

## 0.3.3 (2017-04-15)
* (bluefox) Added philips HUE

## 0.3.2 (2017-04-12)
* (bluefox) Added mysensors USB/Serial

## 0.3.1 (2017-04-01)
* (apollon77) Added Daikin climate control

## 0.3.0 (2017-03-27)
* (bluefox) Fixed serial discovery

## 0.2.3 (2017-03-18)
* (bluefox) fix license dialog
* (bluefox) Added zwave
* (bluefox) Added sqllite and flot
* (bluefox) ack => ignore
* (bluefox) Added megad
* (apollon77) Added history
* (apollon77) enhance/fix sql-sqlite
* (apollon77) Added InfluxDB
* (ykuendig) german translation updated

## 0.2.2 (2017-03-18)
* (bluefox) Fix typo

## 0.2.1 (2017-03-15)
* (bluefox) initial commit
