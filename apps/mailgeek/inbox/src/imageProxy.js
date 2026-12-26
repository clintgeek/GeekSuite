// The /img/ proxy's two halves (INBOX_SPEC §4.2 items 5, 6): fetching a
// remote image without letting the mail steer us into the house, and deciding
// whether some bytes are a raster image at all.
//
// Remote fetch rules:
//   - http(s) only, no userinfo; redirects are refused, never followed.
//   - The hostname is resolved ONCE (every address); if any address is not
//     public (netcheck.js isPublicAddress: private, loopback, link-local,
//     CGNAT, unspecified, multicast, broadcast, ULA, IPv4-mapped forms...) the
//     fetch is refused. The socket then goes to that vetted IP, with the
//     hostname only as TLS servername and Host header, so a second DNS answer
//     (rebinding) can't change where we connect.
//   - 5 MB and 10 s caps (total, not idle). No cookie, no Referer, a generic
//     User-Agent, no compression.
//   - The answer is served only if its first bytes are png, jpeg, gif, webp or
//     avif. The sender's Content-Type is ignored. Never SVG, never HTML.

import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns/promises';
import { isPublicAddress } from './netcheck.js';

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_TIMEOUT_MS = 10_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; image-proxy)';

export class ImageError extends Error {
  constructor(code) { super(code); this.code = code; }
}

const ascii = (buf, start, end) => buf.subarray(start, end).toString('latin1');

/**
 * The image type from magic bytes, or null. Only these five, on purpose.
 * @param {Buffer} buf
 * @returns {'image/png'|'image/jpeg'|'image/gif'|'image/webp'|'image/avif'|null}
 */
export function sniffRasterType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  const six = ascii(buf, 0, 6);
  if (six === 'GIF87a' || six === 'GIF89a') return 'image/gif';
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(buf, 4, 8) === 'ftyp') {
    // ISO-BMFF: major brand at 8, minor version at 12, compatible brands after.
    const boxEnd = Math.min(buf.readUInt32BE(0), buf.length);
    const brands = [ascii(buf, 8, 12)];
    for (let i = 16; i + 4 <= boxEnd; i += 4) brands.push(ascii(buf, i, i + 4));
    if (brands.includes('avif') || brands.includes('avis')) return 'image/avif';
  }
  return null;
}

const defaultLookup = (host) => dns.lookup(host, { all: true, verbatim: true });

/**
 * Fetch one remote image under the rules above.
 *
 * @param {string} rawUrl
 * @param {object} [deps]
 * @param {(host: string) => Promise<{ address: string }[]>} [deps.lookup]
 * @param {(ip: string) => boolean} [deps.isAllowedAddress]  tests widen this to reach 127.0.0.1
 * @param {number} [deps.maxBytes]
 * @param {number} [deps.timeoutMs]
 * @returns {Promise<{ type: string, body: Buffer }>}
 */
export async function fetchRemoteImage(rawUrl, deps = {}) {
  const lookup = deps.lookup || defaultLookup;
  const isAllowed = deps.isAllowedAddress || isPublicAddress;
  const maxBytes = deps.maxBytes || IMAGE_MAX_BYTES;
  const timeoutMs = deps.timeoutMs || IMAGE_TIMEOUT_MS;

  let url;
  try { url = new URL(rawUrl); } catch { throw new ImageError('bad_url'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ImageError('bad_scheme');
  if (url.username || url.password) throw new ImageError('bad_url');

  const host = url.hostname.replace(/^\[|\]$/g, '');
  // One deadline for the whole fetch: DNS, connect, headers and body all come
  // out of the same timeoutMs, so a hung resolver can't outlast it.
  const deadline = Date.now() + timeoutMs;
  let addrs;
  if (net.isIP(host)) addrs = [{ address: host }];
  else {
    let dnsTimer;
    const dnsTimeout = new Promise((_, reject) => {
      dnsTimer = setTimeout(() => reject(new ImageError('timeout')), timeoutMs);
    });
    try {
      addrs = await Promise.race([
        Promise.resolve().then(() => lookup(host)).catch(() => { throw new ImageError('unresolvable'); }),
        dnsTimeout,
      ]);
    } finally { clearTimeout(dnsTimer); }
  }
  if (!Array.isArray(addrs) || !addrs.length) throw new ImageError('unresolvable');
  if (!addrs.every((a) => isAllowed(String(a?.address || '')))) throw new ImageError('not_public');
  const ip = addrs[0].address;

  const isHttps = url.protocol === 'https:';
  const mod = isHttps ? https : http;
  const options = {
    method: 'GET',
    host: ip,
    port: url.port || (isHttps ? 443 : 80),
    path: `${url.pathname}${url.search}`,
    agent: false,
    headers: {
      Host: url.host,
      'User-Agent': USER_AGENT,
      Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9',
      'Accept-Encoding': 'identity',
      Connection: 'close',
    },
  };
  if (isHttps && !net.isIP(host)) options.servername = host;

  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) { req.destroy(); reject(err); } else resolve(value);
    };
    const req = mod.request(options, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400) { res.resume(); return done(new ImageError('redirect_refused')); }
      if (status !== 200) { res.resume(); return done(new ImageError('upstream_status')); }
      res.on('error', () => done(new ImageError('upstream_error')));
      const declared = Number(res.headers['content-length']);
      if (Number.isFinite(declared) && declared > maxBytes) return done(new ImageError('too_large'));
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > maxBytes) return done(new ImageError('too_large'));
        chunks.push(c);
        return undefined;
      });
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        const type = sniffRasterType(body);
        if (!type) return done(new ImageError('not_raster'));
        return done(null, { type, body });
      });
      return undefined;
    });
    const timer = setTimeout(() => done(new ImageError('timeout')), Math.max(0, deadline - Date.now()));
    req.on('error', () => done(new ImageError('upstream_error')));
    req.end();
  });
}
