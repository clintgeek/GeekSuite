/**
 * /api/calendar — the owner's calendar, pushed in from outside
 * (DOCS/CALENDAR_PUSH_SPEC.md).
 *
 *   POST /api/calendar/push   replace a window of the calendar
 *   GET  /api/calendar/feed   when each source last spoke (no event content)
 *
 * Both take a basegeek API key that carries `calendar:push`, and nothing
 * else: a session cookie is not accepted, and a key minted for AI calls is
 * refused (403). The calendar belongs to whoever minted the key.
 *
 * Logging is counts only. A meeting's title and the people in it never reach
 * a log line.
 */
import express from 'express';
import { authenticateAPIKey } from '../middleware/apiKeyAuth.js';
import { applyPush, feedStatus, readPush } from '../services/calendarPush.js';

export const CALENDAR_PUSH_PERMISSION = 'calendar:push';

const router = express.Router();

router.use(authenticateAPIKey(CALENDAR_PUSH_PERMISSION));

router.post('/push', async (req, res) => {
  const read = readPush(req.body);
  if (!read.ok) {
    return res.status(400).json({ ok: false, error: { code: 'INVALID_PUSH', message: read.error } });
  }
  try {
    const result = await applyPush(req.apiKey.owner, read.push);
    req.log?.info(
      { source: read.push.source, received: result.received, removed: result.removed, applied: result.applied },
      '[calendar] push',
    );
    return res.json({
      ok: true,
      received: result.received,
      removed: result.removed,
      // A push older than the one already held changes nothing.
      ...(result.applied ? {} : { ignored: 'older_than_stored' }),
    });
  } catch (err) {
    req.log?.error({ err: err?.message }, '[calendar] push failed');
    return res.status(500).json({ ok: false, error: { code: 'CALENDAR_PUSH_FAILED', message: 'The push could not be stored' } });
  }
});

router.get('/feed', async (req, res) => {
  try {
    return res.json({ ok: true, feeds: await feedStatus(req.apiKey.owner) });
  } catch (err) {
    req.log?.error({ err: err?.message }, '[calendar] feed status failed');
    return res.status(500).json({ ok: false, error: { code: 'CALENDAR_FEED_FAILED', message: 'The feed status could not be read' } });
  }
});

export default router;
