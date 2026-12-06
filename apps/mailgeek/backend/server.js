import http from 'http';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Env first, then the app: ESM hoists static imports, so the modules that
// read env are loaded dynamically below, after dotenv has run. In production
// compose's env_file already set everything; this is for .env.local in dev.
const envFile = process.env.NODE_ENV === 'production' ? '.env.production' : '.env.local';
dotenv.config({ path: path.resolve(__dirname, envFile) });

const { default: logger } = await import('./src/lib/logger.js');
const { installShutdownHooks } = await import('@geeksuite/logger');
const { loadConfig } = await import('./src/config.js');
const { createStore } = await import('./src/store.js');
const { createClients } = await import('./src/clients.js');
const { createCore } = await import('./src/core.js');
const { createSmtpDoor } = await import('./src/smtpDoor.js');
const { default: createApp } = await import('./src/app.js');

const config = loadConfig();
const store = createStore({ dir: config.dataDir, logKeep: config.logKeep });
const clients = createClients({ store, config });
const core = createCore({ config, store, clients, logger });
const smtp = createSmtpDoor({ config, clients, core, logger });

const app = createApp({
  config,
  logger,
  store,
  clients,
  core,
  smtpState: () => ({ port: config.smtpPort, listening: smtp.isListening() }),
});

const server = http.createServer(app);

// Last-used times live in memory between real changes; write them on the way out.
installShutdownHooks(logger, server, {
  onClose: async () => {
    store.flush();
    await smtp.close();
  },
});

if (!config.upstreamConfigured) {
  // Start anyway: health and the admin view should be able to say what is
  // missing. Every send answers UPSTREAM_NOT_CONFIGURED until it is set.
  logger.warn('No upstream mail account is configured (UPSTREAM_SMTP_*, MAIL_FROM_ADDRESS): nothing can be sent yet');
}
if (!config.adminKey) logger.warn('MAILGEEK_ADMIN_KEY is not set: the admin API is off');

server.listen(config.port, '0.0.0.0', () => {
  logger.info(`MailGeek HTTP door on port ${config.port}`);
});

// Inside the container both doors bind every interface; which host address
// reaches them is compose's decision (see docker-compose.yml).
await smtp.listen(config.smtpPort, '0.0.0.0');
logger.info(`MailGeek SMTP door on port ${config.smtpPort}`);
