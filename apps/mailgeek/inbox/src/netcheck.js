// Push endpoints must be https: and resolve only to public addresses
// (INBOX_SPEC §4.4). A subscription pointing at the house (the relay, basegeek,
// the router) is refused at subscribe time and re-checked before every send.

import dns from 'node:dns/promises';
import net from 'node:net';

function v4ToInt(ip) {
  return ip.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
}

const V4_BLOCKED = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([base, bits]) => [v4ToInt(base), bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0]);

function isPublicV4(ip) {
  const n = v4ToInt(ip);
  return !V4_BLOCKED.some(([base, mask]) => ((n & mask) >>> 0) === base);
}

/** Expand an IPv6 address to 8 numbers (handles :: and a dotted v4 tail). */
function v6Groups(ip) {
  let s = ip.toLowerCase().split('%')[0];
  const m = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    const n = v4ToInt(m[2]);
    s = `${m[1]}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const parts = s.split('::');
  if (parts.length > 2) return null;
  const h = parts[0] ? parts[0].split(':') : [];
  const r = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  const fill = parts.length === 2 ? 8 - h.length - r.length : 0;
  if (fill < 0) return null;
  const groups = [...h, ...Array(fill).fill('0'), ...r].map((x) => parseInt(x, 16));
  return groups.length === 8 && groups.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffff) ? groups : null;
}

function isPublicV6(ip) {
  const g = v6Groups(ip);
  if (!g) return false;
  const v4 = () => `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  if (g.every((x) => x === 0)) return false;                       // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return false; // ::1
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return isPublicV4(v4()); // ::ffff:a.b.c.d
  if (g.slice(0, 4).every((x) => x === 0) && g[4] === 0xffff && g[5] === 0) return isPublicV4(v4()); // ::ffff:0:a.b.c.d (SIIT)
  if (g.slice(0, 6).every((x) => x === 0)) return false;           // ::a.b.c.d (deprecated compat)
  if (g[0] === 0x64 && g[1] === 0xff9b) return isPublicV4(v4());   // NAT64 64:ff9b::/96
  if ((g[0] & 0xfe00) === 0xfc00) return false;                    // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return false;                    // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return false;                    // fec0::/10 site-local
  if ((g[0] & 0xff00) === 0xff00) return false;                    // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false;            // documentation
  if (g[0] === 0x2002) return isPublicV4(`${g[1] >> 8}.${g[1] & 255}.${g[2] >> 8}.${g[2] & 255}`); // 6to4
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return false; // discard 100::/64
  return true;
}

export function isPublicAddress(ip) {
  const fam = net.isIP(String(ip || ''));
  if (fam === 4) return isPublicV4(ip);
  if (fam === 6) return isPublicV6(ip);
  return false;
}

/**
 * The guard for a request this server makes to an address found in a letter
 * (a picture, an unsubscribe). The hostname is resolved ONCE, every address
 * must be public, and the request goes to the address that was checked, with
 * the hostname only as TLS servername and Host header: a second DNS answer
 * (rebinding) can't change where we connect. DNS counts against the deadline.
 *
 * Throws `makeError(code)`: bad_url, bad_scheme, unresolvable, timeout, not_public.
 *
 * @param {string} rawUrl
 * @param {object} opts
 * @param {string[]} opts.protocols  e.g. ['https:']
 * @param {number} opts.timeoutMs  for the whole request, DNS included
 * @param {(code: string) => Error} opts.makeError
 * @param {(host: string) => Promise<{ address: string }[]>} [opts.lookup]
 * @param {(ip: string) => boolean} [opts.isAllowedAddress]  tests widen this to reach 127.0.0.1
 * @returns {Promise<{ isHttps: boolean, deadline: number, options: object }>} `options` for http(s).request
 */
export async function vetTarget(rawUrl, opts) {
  const { protocols, timeoutMs, makeError } = opts;
  const lookup = opts.lookup || ((host) => dns.lookup(host, { all: true, verbatim: true }));
  const isAllowed = opts.isAllowedAddress || isPublicAddress;

  let url;
  try { url = new URL(rawUrl); } catch { throw makeError('bad_url'); }
  if (!protocols.includes(url.protocol)) throw makeError('bad_scheme');
  if (url.username || url.password) throw makeError('bad_url');

  const host = url.hostname.replace(/^\[|\]$/g, '');
  // One deadline for the whole request: DNS, connect, headers and body all
  // come out of the same timeoutMs, so a hung resolver can't outlast it.
  const deadline = Date.now() + timeoutMs;
  let addrs;
  if (net.isIP(host)) addrs = [{ address: host }];
  else {
    let dnsTimer;
    const dnsTimeout = new Promise((_, reject) => {
      dnsTimer = setTimeout(() => reject(makeError('timeout')), timeoutMs);
    });
    try {
      addrs = await Promise.race([
        Promise.resolve().then(() => lookup(host)).catch(() => { throw makeError('unresolvable'); }),
        dnsTimeout,
      ]);
    } finally { clearTimeout(dnsTimer); }
  }
  if (!Array.isArray(addrs) || !addrs.length) throw makeError('unresolvable');
  if (!addrs.every((a) => isAllowed(String(a?.address || '')))) throw makeError('not_public');

  const isHttps = url.protocol === 'https:';
  const options = {
    host: addrs[0].address,
    port: url.port || (isHttps ? 443 : 80),
    path: `${url.pathname}${url.search}`,
    agent: false,
    headers: { Host: url.host },
  };
  if (isHttps && !net.isIP(host)) options.servername = host;
  return { isHttps, deadline, options };
}

export class EndpointError extends Error {
  constructor(code) { super(code); this.code = code; }
}

/**
 * @param {string} raw
 * @param {{ lookup?: (host: string) => Promise<{ address: string }[]> }} [deps]
 * @returns {Promise<string>} the normalized endpoint URL
 */
export async function checkPushEndpoint(raw, deps = {}) {
  const lookup = deps.lookup || ((host) => dns.lookup(host, { all: true, verbatim: true }));
  if (typeof raw !== 'string' || raw.length > 2048) throw new EndpointError('bad_endpoint');
  let url;
  try { url = new URL(raw); } catch { throw new EndpointError('bad_endpoint'); }
  if (url.protocol !== 'https:') throw new EndpointError('endpoint_not_https');
  if (url.username || url.password) throw new EndpointError('bad_endpoint');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addrs;
  if (net.isIP(host)) addrs = [{ address: host }];
  else {
    try { addrs = await lookup(host); } catch { throw new EndpointError('endpoint_unresolvable'); }
  }
  if (!addrs?.length || !addrs.every((a) => isPublicAddress(a.address))) throw new EndpointError('endpoint_not_public');
  return url.toString();
}
