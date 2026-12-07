// SSRF guard for server-side job imports. We resolve DNS ourselves and refuse private ranges, then pin the
// connection to that checked address so a second lookup (DNS rebinding) cannot swap in an internal IP.
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
// IPv4: this-network, private, CGNAT, loopback, link-local (cloud metadata), IETF, TEST-NETs, benchmarking, multicast, reserved.
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4');
// IPv6: unspecified, loopback, unique-local, link-local, site-local, multicast, documentation, NAT64, 6to4/Teredo (embed v4).
blocked.addAddress('::', 'ipv6');
blocked.addAddress('::1', 'ipv6');
for (const [net, bits] of [
  ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['2001:db8::', 32], ['64:ff9b::', 96], ['2002::', 16], ['2001::', 32],
] as const) blocked.addSubnet(net, bits, 'ipv6');

export function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return blocked.check(ip, 'ipv4');
  if (v !== 6) return true; // not an IP at all: refuse rather than guess
  const lower = ip.toLowerCase().replace(/^\[|\]$/g, '');
  // IPv4-mapped/compatible (::ffff:127.0.0.1, ::127.0.0.1) would reach the v4 address: judge by that.
  const mapped = lower.match(/^::(?:ffff:(?:0:)?)?(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIp(mapped[1]);
  const hexMapped = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const n = (parseInt(hexMapped[1], 16) << 16) | parseInt(hexMapped[2], 16);
    return isPrivateIp([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
  }
  return blocked.check(lower, 'ipv6');
}

export class UnsafeUrlError extends Error {}

export type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;
const systemResolver: Resolver = (host) => lookup(host, { all: true, verbatim: true });

/** Parses and vets a URL. Returns it with the single address every resolution must be public for. */
export async function assertPublicUrl(raw: string, resolve: Resolver = systemResolver): Promise<{ url: URL; address: string; family: number }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError('Enter a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UnsafeUrlError('Only http and https links can be imported');
  if (url.username || url.password) throw new UnsafeUrlError('Links with credentials are not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host || /^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw new UnsafeUrlError('That address is not reachable from CareerOS');

  let addrs: { address: string; family: number }[];
  if (isIP(host)) addrs = [{ address: host, family: isIP(host) }];
  else {
    try {
      addrs = await resolve(host);
    } catch {
      throw new UnsafeUrlError('Could not resolve that host');
    }
  }
  // Every record must be public: otherwise the connection could pick the private one.
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new UnsafeUrlError('That address is not reachable from CareerOS');
  return { url, address: addrs[0].address, family: addrs[0].family };
}
