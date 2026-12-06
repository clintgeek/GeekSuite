/**
 * mailgeek.js — basegeek's admin front for the MailGeek relay.
 *
 * MailGeek is the suite's single outgoing mail relay; its admin API is
 * authenticated with a shared Bearer key that must never reach a browser. This
 * router is the only door: every route sits behind `requireAdmin`, and the
 * eight routes MailGeek's admin API has are listed out one by one. It is NOT a
 * generic proxy: no wildcard path, `:name` is validated before it is forwarded,
 * and the log query is rebuilt from a whitelist.
 *
 * MAILGEEK_URL / MAILGEEK_ADMIN_KEY are read per request, never at import, and
 * the key is never logged or returned.
 */
import express from 'express';
import { requireAdmin } from '../middleware/auth.js';

const router = express.Router();

const CLIENT_NAME = /^[a-z0-9][a-z0-9-]{1,30}$/;
const LOG_STATUSES = new Set(['sent', 'failed', 'rejected']);
const TIMEOUT_MS = 15000;

const fail = (res, status, message, code) =>
  res.status(status).json({ error: { message, code } });

// requireAdmin authenticates with the JWT only (authenticateToken), so an API
// key is already a 401 here: no key-specific guard like aiRoutes.js needs,
// whose router authenticates with JWT-or-API-key first.
router.use(requireAdmin);

async function forward(req, res, method, path, body) {
  const base = process.env.MAILGEEK_URL;
  const key = process.env.MAILGEEK_ADMIN_KEY;
  if (!base || !key) {
    return fail(res, 503, 'MailGeek is not configured on basegeek', 'MAILGEEK_NOT_CONFIGURED');
  }

  const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' };
  const init = { method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let upstream;
  let payload;
  try {
    upstream = await fetch(`${base.replace(/\/+$/, '')}/api/admin${path}`, init);
    const text = await upstream.text();
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = null;
    }
  } catch {
    return fail(res, 502, 'MailGeek did not answer', 'MAILGEEK_UNREACHABLE');
  }

  if (payload === null) {
    return fail(res, 502, 'MailGeek did not answer', 'MAILGEEK_UNREACHABLE');
  }
  return res.status(upstream.status).json(payload);
}

// Validates :name; on failure answers 400 and the handler never forwards.
const withName = (handler) => (req, res) => {
  const { name } = req.params;
  if (!CLIENT_NAME.test(name)) {
    return fail(res, 400, 'Invalid client name', 'INVALID_CLIENT_NAME');
  }
  return handler(req, res, encodeURIComponent(name));
};

router.get('/status', (req, res) => forward(req, res, 'GET', '/status'));
router.get('/clients', (req, res) => forward(req, res, 'GET', '/clients'));
router.post('/clients', (req, res) => forward(req, res, 'POST', '/clients', req.body ?? {}));
router.post('/clients/:name/rotate', withName((req, res, name) =>
  forward(req, res, 'POST', `/clients/${name}/rotate`, {})));
router.patch('/clients/:name', withName((req, res, name) =>
  forward(req, res, 'PATCH', `/clients/${name}`, req.body ?? {})));
router.delete('/clients/:name', withName((req, res, name) =>
  forward(req, res, 'DELETE', `/clients/${name}`)));

router.get('/log', (req, res) => {
  const qs = new URLSearchParams();
  const limit = Number.parseInt(req.query.limit, 10);
  qs.set('limit', String(Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 200) : 50));
  const client = typeof req.query.client === 'string' ? req.query.client : '';
  if (client) {
    if (!CLIENT_NAME.test(client)) return fail(res, 400, 'Invalid client name', 'INVALID_CLIENT_NAME');
    qs.set('client', client);
  }
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  if (status) {
    if (!LOG_STATUSES.has(status)) return fail(res, 400, 'Invalid status', 'INVALID_STATUS');
    qs.set('status', status);
  }
  return forward(req, res, 'GET', `/log?${qs}`);
});

router.post('/test', (req, res) => forward(req, res, 'POST', '/test', req.body ?? {}));

export default router;
