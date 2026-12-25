// MailGeek inbox process entrypoint: config (fails closed), IMAP, HTTP.
import { createLogger } from '@geeksuite/logger';
import { loadConfig, ConfigError } from './src/config.js';
import { createImapMailbox } from './src/mailbox.js';
import { createApp } from './src/app.js';

const logger = createLogger({ name: 'mailgeek-inbox' });

let config;
try {
  config = loadConfig(process.env);
} catch (err) {
  if (err instanceof ConfigError) {
    logger.fatal({ reason: err.message }, 'inbox: refusing to start');
    process.exit(78);
  }
  throw err;
}

const mailbox = createImapMailbox(config.imap, { logger });
const app = createApp({ mailbox, config, logger });
const server = app.listen(config.port, config.host, () => {
  logger.info({ port: config.port, host: config.host, imapHost: config.imap.host }, 'inbox: listening');
});

const shutdown = async () => {
  server.close();
  await mailbox.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
