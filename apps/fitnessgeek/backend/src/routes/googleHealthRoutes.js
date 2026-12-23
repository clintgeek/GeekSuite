import express from 'express';
import { authenticateToken } from '../middleware/auth.js';
import logger from '../config/logger.js';
import gh, { GoogleHealthError } from '../services/googleHealthService.js';
import healthSource from '../services/healthSourceService.js';

const router = express.Router();

const settingsUrl = (result) => `/settings?googleHealth=${result}`;

// The consent page redirects the BROWSER here, so this one route has no auth
// middleware: it is verified by the signed, expiring `state` that /connect
// issued for a specific user. Anything else is refused.
router.get('/callback', async (req, res) => {
  const { code, state, error } = req.query;
  const userId = gh.verifyState(state);
  if (!userId) return res.status(400).send('This link is invalid or has expired. Start again from Settings.');
  if (error) return res.redirect(settingsUrl('denied'));
  if (!code) return res.redirect(settingsUrl('error'));
  try {
    const tokens = await gh.exchangeCode(String(code));
    const { missingScopes } = await gh.saveConnection(userId, tokens);
    // First pull, in the background; the redirect must not wait on Google.
    if (!missingScopes.length) {
      gh.syncUser(userId, { days: 14 }).catch((err) => logger.warn({ err: err.message }, 'google-health: first sync failed'));
    }
    return res.redirect(settingsUrl(missingScopes.length ? 'scopes' : 'connected'));
  } catch (err) {
    logger.warn({ err: err.message, code: err.code }, 'google-health: callback failed');
    return res.redirect(settingsUrl('error'));
  }
});

router.use(authenticateToken);

router.get('/status', async (req, res) => {
  try {
    res.json({ success: true, data: await gh.getStatus(req.user.id) });
  } catch (err) {
    logger.error({ err }, 'google-health: status failed');
    res.status(500).json({ success: false, error: 'Could not read Google Health status' });
  }
});

router.get('/connect', (req, res) => {
  if (!gh.isConfigured()) {
    return res.status(503).json({ success: false, error: 'Google Health is not configured on this server' });
  }
  res.json({ success: true, data: { url: gh.buildAuthUrl(req.user.id) } });
});

router.post('/sync', async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.body?.days, 10) || 3, 1), 14);
  try {
    res.json({ success: true, data: await gh.syncUser(req.user.id, { days }) });
  } catch (err) {
    if (err instanceof GoogleHealthError && ['not_connected', 'needs_reconnect', 'invalid_grant'].includes(err.code)) {
      return res.status(409).json({ success: false, error: err.message, code: err.code });
    }
    logger.warn({ err: err.message }, 'google-health: manual sync failed');
    res.status(502).json({ success: false, error: 'Google Health sync failed' });
  }
});

// Google vs Garmin for the same days (the phase-2 gate). ?end=YYYY-MM-DD&days=14 (max 31).
router.get('/compare', async (req, res) => {
  const days = req.query.days === undefined ? 14 : Number(req.query.days);
  if (!Number.isInteger(days) || days < 1) {
    return res.status(400).json({ success: false, error: 'days must be a whole number of at least 1' });
  }
  try {
    res.json({ success: true, data: await healthSource.compare(req.user.id, { end: req.query.end, days }) });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ success: false, error: err.message });
    logger.error({ err }, 'google-health: compare failed');
    res.status(500).json({ success: false, error: 'Could not build the comparison' });
  }
});

// Which source the daily screens read. Switching back to garmin always works.
router.put('/source', async (req, res) => {
  try {
    res.json({ success: true, data: await healthSource.setSource(req.user.id, req.body?.source) });
  } catch (err) {
    if (err.status === 400 || err.status === 409) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    logger.error({ err }, 'google-health: set source failed');
    res.status(500).json({ success: false, error: 'Could not change the health source' });
  }
});

router.delete('/disconnect', async (req, res) => {
  try {
    res.json({ success: true, data: await gh.disconnect(req.user.id) });
  } catch (err) {
    logger.error({ err }, 'google-health: disconnect failed');
    res.status(500).json({ success: false, error: 'Could not disconnect' });
  }
});

export default router;
