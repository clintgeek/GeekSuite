// POST /api/internal/families/live — which of a user's device families are
// still signed in. For the MailGeek inbox's push worker (INBOX_SPEC §4.4),
// which holds no user token and must drop a signed-out device's push
// subscriptions before sending.
//
// Auth: `Authorization: Bearer <inbox service key>`. basegeek keeps only the
// key's SHA-256 (INBOX_SERVICE_KEY_SHA256, hex), so its env holds no secret.
// Unset → 503 (never open). Answers only a list of the given family ids that
// are live: tracked in the user's device list AND not revoked. No labels, no
// other families, no user data.
//
// 200 { live: [family] } · 400 bad body · 401 bad key · 503 not configured / store down

import express from 'express';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import * as defaultStore from '../services/refreshTokenStore.js';

const MAX_FAMILIES = 20;
const ID_RE = /^[A-Za-z0-9_-]{8,128}$/;

function keyMatches(header, expectedHex) {
  const m = /^Bearer (\S{16,256})$/.exec(String(header || ''));
  if (!m) return false;
  const got = crypto.createHash('sha256').update(m[1]).digest();
  let want;
  try { want = Buffer.from(expectedHex, 'hex'); } catch { return false; }
  return want.length === got.length && crypto.timingSafeEqual(got, want);
}

/**
 * @param {{ store?: { listFamilies: Function, isFamilyRevoked: Function }, env?: NodeJS.ProcessEnv }} [deps]
 */
export function createInternalFamiliesRouter(deps = {}) {
  const store = deps.store || defaultStore;
  const env = deps.env || process.env;
  const router = express.Router();

  router.use(rateLimit({ windowMs: 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false }));

  router.post('/live', express.json({ limit: '8kb' }), async (req, res) => {
    const expected = String(env.INBOX_SERVICE_KEY_SHA256 || '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(expected)) return res.status(503).json({ error: 'not_configured' });
    if (!keyMatches(req.headers.authorization, expected)) return res.status(401).json({ error: 'unauthorized' });

    const { userId, families } = req.body || {};
    if (typeof userId !== 'string' || !/^[A-Za-z0-9]{1,64}$/.test(userId)
      || !Array.isArray(families) || families.length > MAX_FAMILIES || !families.every((f) => typeof f === 'string' && ID_RE.test(f))) {
      return res.status(400).json({ error: 'bad_request' });
    }

    try {
      const tracked = new Set((await store.listFamilies(userId)).map((f) => f.family));
      const live = [];
      for (const f of new Set(families)) {
        if (tracked.has(f) && !(await store.isFamilyRevoked(f))) live.push(f);
      }
      return res.json({ live });
    } catch (err) {
      req.log?.warn?.({ err: { message: err?.message } }, 'internal families: store unavailable');
      res.set('Retry-After', '5');
      return res.status(503).json({ error: 'unavailable' });
    }
  });

  return router;
}

export default createInternalFamiliesRouter();
