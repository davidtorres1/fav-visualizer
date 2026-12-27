import { BlockList, isIP } from 'node:net';

const refusedIpv4 = new BlockList();

const REFUSED_IPV4_RANGES: [network: string, prefix: number][] = [
  ['0.0.0.0', 8], // this host
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT, and some clouds' metadata
  ['127.0.0.0', 8], // loopback
  ['168.63.129.16', 32], // Azure's own services
  ['169.254.0.0', 16], // link-local, with the metadata of most clouds
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relays
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarks
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and broadcast
];

for (const [network, prefix] of REFUSED_IPV4_RANGES) {
  refusedIpv4.addSubnet(network, prefix, 'ipv4');
}

/** All public IPv6 addresses are in here. Loopback, private, link-local and IPv4-mapped ones aren't. */
const globalIpv6 = new BlockList();

globalIpv6.addSubnet('2000::', 3, 'ipv6');

const refusedIpv6 = new BlockList();

const REFUSED_IPV6_RANGES: [network: string, prefix: number][] = [
  ['2001::', 23], // protocol assignments, with Teredo, which wraps an IPv4 address
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4, which wraps an IPv4 address
  ['3fff::', 20], // documentation
];

for (const [network, prefix] of REFUSED_IPV6_RANGES) {
  refusedIpv6.addSubnet(network, prefix, 'ipv6');
}

const MAPPED_IPV4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i;

/** Whether an IP address is one on the internet, not in this machine or its network. */
export function isPublicAddress(ipAddress: string): boolean {
  const ipv4Address = MAPPED_IPV4.exec(ipAddress)?.[1] ?? ipAddress;

  switch (isIP(ipv4Address)) {
    case 4:
      return !refusedIpv4.check(ipv4Address, 'ipv4');
    case 6:
      return globalIpv6.check(ipv4Address, 'ipv6') && !refusedIpv6.check(ipv4Address, 'ipv6');
    default:
      return false;
  }
}
