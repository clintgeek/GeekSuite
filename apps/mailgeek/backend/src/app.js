import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { createHttpLogger } from '@geeksuite/logger';
import defaultLogger from './lib/logger.js';
import { loadConfig } from './config.js';
import { createStore } from './store.js';
import { createClients, CLIENT_NAME } from './clients.js';
import { createCore } from './core.js';
import { MailError } from './errors.js';

// Door A (HTTP) and the admin API. Importable without binding a port or
// touching the disk (tests, tools/boot-smoke.mjs); server.js does the
// listening and adds the SMTP door.
//
//   POST /api/send            a client key      -> send one message
//   GET  /api/health          nobody            -> is the process up
//   /api/admin/*              the admin key     -> clients, log, status, test
//
// There is no browser here: no cookies, no CORS, no static files. basegeek's
// admin console is the only front end, and it calls /api/admin through its
// own server with the admin key.

const bearer = (req) => {
  const header = req.get('authorization') || '';
  return header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
};

const sameSecret = (given, expected) => {
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
};

/**
 * @param {object} [options] every part can be replaced in tests
 */
export function createApp(options = {}) {
  const config = options.config || loadConfig();
  const logger = options.logger || defaultLogger;
  const store = options.store || createStore({ dir: config.dataDir, logKeep: config.logKeep });
  const clients = options.clients || createClients({ store, config, now: options.now });
  const core = options.core || createCore({ config, store, clients, logger, transport: options.transport, now: options.now });
  const smtpState = options.smtpState || (() => ({ port: config.smtpPort, listening: false }));
  // The same clock the core stamps the send log with, so "the last 24 hours"
  // is measured against the entries' own time.
  const now = options.now || Date.now;

  const app = express();
  app.disable('x-powered-by');
  app.locals.mailgeek = { config, store, clients, core, logger };

  // Paths only. Never a body: a body here is somebody's mail. (A test's
  // stand-in logger is not a pino instance, so it gets no request log.)
  if (logger.levels) {
    const httpLogger = createHttpLogger(logger);
    app.use((req, res, next) => {
      httpLogger(req, res);
      next();
    });
  }

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', upstreamConfigured: config.upstreamConfigured, smtpListening: smtpState().listening });
  });

  // ---- Door A: send -------------------------------------------------------

  const requireClient = (req, res, next) => {
    const client = clients.byKey(bearer(req));
    if (!client) {
      return res.status(401).json({ sent: false, error: { message: 'A valid MailGeek client key is required', code: 'UNAUTHORIZED' } });
    }
    req.mailClient = client;
    return next();
  };

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxMessageBytes, files: 10, fieldSize: 5 * 1024 * 1024 },
  });

  // JSON carries small messages (attachments as base64); multipart carries
  // real files, with the fields as one JSON part named "message".
  const jsonBody = express.json({ limit: Math.ceil(config.maxMessageBytes * 1.4) });

  app.post('/api/send', requireClient, upload.array('attachments', 10), jsonBody, async (req, res, next) => {
    try {
      let input;
      if (req.is('multipart/form-data')) {
        try {
          input = JSON.parse(req.body?.message || '');
        } catch {
          throw new MailError('multipart requests need a "message" part holding JSON', 'BAD_REQUEST', 400);
        }
        const meta = Array.isArray(input.attachments) ? input.attachments : [];
        input.attachments = (req.files || []).map((file, i) => ({
          filename: meta[i]?.filename || file.originalname,
          contentType: meta[i]?.contentType || file.mimetype,
          content: file.buffer,
        }));
      } else {
        input = req.body || {};
        if (Array.isArray(input.attachments)) {
          input.attachments = input.attachments.map((a) => ({
            ...a,
            content: typeof a?.content === 'string' ? Buffer.from(a.content, 'base64') : null,
          }));
        }
      }
      if (!input || typeof input !== 'object') throw new MailError('the request has no message', 'BAD_REQUEST', 400);
      const result = await core.sendStructured(req.mailClient, input);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // ---- Admin --------------------------------------------------------------

  const admin = express.Router();
  admin.use((req, res, next) => {
    if (!config.adminKey) {
      return res.status(503).json({ error: { message: 'MAILGEEK_ADMIN_KEY is not set, so the admin API is off', code: 'ADMIN_DISABLED' } });
    }
    const given = bearer(req);
    if (!given || !sameSecret(given, config.adminKey)) {
      return res.status(401).json({ error: { message: 'The admin key is required', code: 'UNAUTHORIZED' } });
    }
    return next();
  });
  admin.use(express.json({ limit: '64kb' }));

  const named = (req, res, next) => {
    if (!CLIENT_NAME.test(req.params.name)) return next(new MailError('that is not a client name', 'BAD_REQUEST', 400));
    return next();
  };

  admin.get('/status', async (req, res, next) => {
    try {
      const counts = store.countSince(now() - 24 * 60 * 60 * 1000);
      res.json({
        upstream: await core.checkUpstream(),
        smtp: smtpState(),
        counts: { sent24h: counts.sent, failed24h: counts.failed, rejected24h: counts.rejected },
        limits: {
          maxMessageMb: Math.round(config.maxMessageBytes / 1048576),
          maxRecipients: config.maxRecipients,
          defaultHourlyLimit: config.defaultHourlyLimit,
          defaultDailyLimit: config.defaultDailyLimit,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  admin.get('/clients', (req, res) => res.json({ clients: clients.list() }));

  admin.post('/clients', (req, res, next) => {
    try {
      const created = clients.create(req.body || {});
      logger.info({ client: created.client.name }, 'client created');
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  admin.post('/clients/:name/rotate', named, (req, res, next) => {
    try {
      const rotated = clients.rotate(req.params.name);
      logger.info({ client: req.params.name }, 'client key rotated');
      res.json(rotated);
    } catch (err) {
      next(err);
    }
  });

  admin.patch('/clients/:name', named, (req, res, next) => {
    try {
      res.json({ client: clients.update(req.params.name, req.body || {}) });
    } catch (err) {
      next(err);
    }
  });

  admin.delete('/clients/:name', named, (req, res, next) => {
    try {
      clients.remove(req.params.name);
      logger.info({ client: req.params.name }, 'client deleted');
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  admin.get('/log', (req, res) => {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 500);
    res.json({
      entries: store.listLog({
        limit,
        client: typeof req.query.client === 'string' ? req.query.client : '',
        status: typeof req.query.status === 'string' ? req.query.status : '',
      }),
    });
  });

  // A test message goes down the same path as a real one, as a client of its
  // own, so it is limited and logged like everything else.
  const TEST_CLIENT = { name: 'mailgeek-test', hourlyLimit: 20, dailyLimit: 50 };
  admin.post('/test', async (req, res) => {
    try {
      const result = await core.sendStructured(TEST_CLIENT, {
        to: req.body?.to,
        subject: 'MailGeek test message',
        text: 'This is a test message from MailGeek. If you are reading it, the relay works.',
        fromName: 'MailGeek',
        tag: 'test',
      });
      res.json(result);
    } catch (err) {
      const status = err instanceof MailError && err.status < 500 ? err.status : 502;
      res.status(status).json({ sent: false, error: err instanceof MailError ? err.message : 'the test message could not be sent' });
    }
  });

  app.use('/api/admin', admin);

  app.use('/api', (req, res) => {
    res.status(404).json({ error: { message: 'Not found', code: 'NOT_FOUND' } });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof MailError) {
      return res.status(err.status).json({ sent: false, error: { message: err.message, code: err.code } });
    }
    if (err instanceof multer.MulterError || err?.type === 'entity.too.large') {
      return res.status(413).json({ sent: false, error: { message: 'The message is too large', code: 'TOO_LARGE' } });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ sent: false, error: { message: 'The request body is not valid JSON', code: 'BAD_REQUEST' } });
    }
    (req.log || logger).error({ err }, 'unhandled error');
    return res.status(500).json({ sent: false, error: { message: 'Internal error', code: 'INTERNAL' } });
  });

  return app;
}

export default createApp;
