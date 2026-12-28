// Signed /img/ tokens (INBOX_SPEC §4.2 items 3, 6).
//
// A token names one image of one message: its kind ('remote', 'cid', or
// 'att' for an attached picture, READING_SPEC R5), the URL, Content-ID or
// attachment index, the folder and UID, and an expiry ten minutes out. The
// HMAC-SHA256 covers all of that plus the mailbox account, so a token can't
// be stretched to another URL, another message or another mailbox. The key is
// 32 random bytes made at process start (no env var: Watchtower never applies
// new ones); a restart invalidates every token, which only means the open
// message has to be opened again.
//
// The iframe that loads these images has an opaque origin and sends no
// cookie: the token alone authorizes the fetch.
//
// Format: base64url(JSON payload) "." base64url(HMAC). The account is in the
// MAC input but not in the payload, so it never appears in a URL or a log.

import crypto from 'node:crypto';

export const TOKEN_TTL_MS = 10 * 60 * 1000;
/** Longer URLs are left blocked rather than minted into enormous paths. */
export const MAX_REF_LENGTH = 2048;
const KINDS = new Set(['remote', 'cid', 'att']);
const TOKEN_RE = /^[A-Za-z0-9_-]{1,4096}\.[A-Za-z0-9_-]{43}$/;

/**
 * @param {object} [opts]
 * @param {Buffer} [opts.key]          32 bytes; random when absent
 * @param {string} [opts.account]      the mailbox (bound into every MAC)
 * @param {() => number} [opts.now]
 * @param {number} [opts.ttlMs]
 */
export function createImageSigner(opts = {}) {
  const key = opts.key || crypto.randomBytes(32);
  if (!Buffer.isBuffer(key) || key.length < 32) throw new TypeError('image token key must be at least 32 bytes');
  const account = String(opts.account || '');
  const now = opts.now || Date.now;
  const ttlMs = opts.ttlMs || TOKEN_TTL_MS;

  const mac = (payloadB64) => crypto.createHmac('sha256', key)
    .update('mailgeek-img-v1\0').update(account).update('\0').update(payloadB64)
    .digest();

  return {
    /**
     * @param {{ kind: 'remote'|'cid'|'att', ref: string, folder: string, uid: number }} p
     * @returns {string|null} null when the input can't be signed (bad kind, too long)
     */
    sign({ kind, ref, folder, uid }) {
      if (!KINDS.has(kind) || typeof ref !== 'string' || !ref || ref.length > MAX_REF_LENGTH) return null;
      if (typeof folder !== 'string' || !Number.isInteger(uid) || uid <= 0) return null;
      const payload = Buffer.from(JSON.stringify({ k: kind, r: ref, f: folder, u: uid, e: now() + ttlMs })).toString('base64url');
      return `${payload}.${mac(payload).toString('base64url')}`;
    },

    /**
     * @param {string} token
     * @returns {{ kind: 'remote'|'cid', ref: string, folder: string, uid: number } | null}
     */
    verify(token) {
      if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
      const [payload, sig] = token.split('.');
      const want = mac(payload);
      const got = Buffer.from(sig, 'base64url');
      if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
      let p;
      try { p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return null; }
      if (!p || !KINDS.has(p.k) || typeof p.r !== 'string' || typeof p.f !== 'string') return null;
      if (!Number.isInteger(p.u) || p.u <= 0 || !Number.isFinite(p.e)) return null;
      const t = now();
      if (p.e <= t || p.e > t + ttlMs) return null;
      return { kind: p.k, ref: p.r, folder: p.f, uid: p.u };
    },
  };
}
