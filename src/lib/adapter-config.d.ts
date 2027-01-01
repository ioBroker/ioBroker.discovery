// Augments the globally declared ioBroker types with everything this adapter adds.
// Keep in sync with `native` in io-package.json.
declare global {
    namespace ioBroker {
        interface AdapterConfig {
            /** Time a single ping is allowed to take, in ms */
            pingTimeout: number;
            /** An address of one more network to ping, besides the networks of the interfaces of this host (e.g. the LAN outside a Docker container) */
            pingOwnIP: string;
            /** Netmask of the network of `pingOwnIP`, empty means 255.255.255.0 */
            pingOwnNetmask: string;
            /** How many addresses are pinged at once */
            pingBlock: number;
            /** Sweep the range with a TCP connect when this host may not send ICMP (issue #247) */
            pingFallbackTcp: boolean;
            /** Ports the TCP fallback tries, comma separated */
            pingFallbackPorts: string;
            /** Propose only adapters that are installed on this host */
            onlyLocal: boolean;

            /** Run a scan on a timer, without anyone opening the discovery dialog */
            autoDetect: boolean;
            /** Minutes between two scheduled scans; below five it is not accepted */
            autoDetectInterval: number;
            /** Methods a scheduled scan runs - an empty list means all of them */
            autoDetectMethods: string[];

            /**
             * Not part of `native`: the core sets this before a scan so that the ping method
             * stops as soon as TR-064 has delivered the router's device list.
             */
            stopPingOnTR064Ready?: boolean;
        }
    }
}

export {}; // needed so that this file is treated as a module
