import express from 'express';
import paywallsModule from '@geeksuite/schemas/newsgeek/paywalls';
import { probeArticle, ProbeInputError } from '../probe/probeArticle.js';
import { UnsafeUrlError, UNSAFE_URL_MESSAGE } from '../lib/safeFetch.js';
import { createRateLimiter } from '../lib/rateLimit.js';

const { PAYWALLED_DOMAINS } = paywallsModule;
export const PROBES_PER_HOUR = 240;
const HOUR_MS = 60 * 60 * 1000;

/**
 * "Try in order" (Chef, 2026-12-17).
 *   POST /api/probe          { url } → { verdict, reason, status }   (step 1)
 *   GET  /api/probe/domains  → { domains }  the one paywalled-publisher list,
 *                              so the app knows which stories to route here.
 * Any signed-in user. The fetch is fixed at app construction: the request body
 * cannot reach or loosen the SSRF guard. The rate limit is in memory.
 */
export function createProbeRouter({ sessionGate, fetchImpl, clock = () => Date.now(), log, timeoutMs }) {
  const router = express.Router();
  const limiter = createRateLimiter({ limit: PROBES_PER_HOUR, windowMs: HOUR_MS, now: clock });

  router.get('/domains', ...sessionGate, (req, res) => res.json({ domains: [...PAYWALLED_DOMAINS] }));

  router.post('/', ...sessionGate, async (req, res, next) => {
    const userId = String(req.user?.id || req.user?._id || '');
    if (!userId) return res.status(401).json({ ok: false, code: 'UNAUTHENTICATED', message: 'Sign in first.' });
    const gate = limiter.take(userId);
    if (!gate.ok) {
      const retryAfterSec = Math.ceil(gate.retryAfterMs / 1000);
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({ ok: false, code: 'RATE_LIMITED', retryAfterSec, message: 'Too many checks this hour.' });
    }
    try {
      return res.json(await probeArticle({ url: req.body?.url, fetchImpl, timeoutMs }));
    } catch (err) {
      if (err instanceof ProbeInputError) return res.status(400).json({ ok: false, code: 'BAD_URL', message: err.message });
      if (err instanceof UnsafeUrlError) {
        (req.log || log)?.info({ event: 'probe_refused', reason: err.reason }, 'probe refused an unsafe url');
        return res.status(400).json({ ok: false, code: 'UNSAFE_URL', message: UNSAFE_URL_MESSAGE });
      }
      return next(err);
    }
  });

  return router;
}

export default createProbeRouter;
