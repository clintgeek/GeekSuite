import { loadConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createClients } from '../src/clients.js';
import { createCore } from '../src/core.js';
import { createApp } from '../src/app.js';

export const quiet = { info() {}, warn() {}, error() {}, debug() {}, child() { return quiet; } };

/** A nodemailer transport that records what it was asked to send. */
export function fakeTransport({ fail = null } = {}) {
  const sent = [];
  return {
    sent,
    failWith(err) { fail = err; },
    async sendMail(message) {
      if (fail) throw fail;
      sent.push(message);
      return { messageId: `<fake-${sent.length}@upstream>` };
    },
    async verify() {
      if (fail) throw fail;
      return true;
    },
  };
}

export function build(env = {}, { transport = fakeTransport(), dir = '' } = {}) {
  const clock = { t: Date.parse('2026-12-06T12:00:00Z') };
  const now = () => clock.t;
  const config = loadConfig({
    UPSTREAM_SMTP_HOST: 'smtp.upstream.test',
    UPSTREAM_SMTP_USER: 'box@example.com',
    UPSTREAM_SMTP_PASS: 'not-a-real-password',
    MAIL_FROM_ADDRESS: 'box@example.com',
    MAILGEEK_ADMIN_KEY: 'admin-key-for-tests',
    ...env,
  });
  const store = createStore({ dir, logKeep: config.logKeep });
  const clients = createClients({ store, config, now });
  const core = createCore({ config, store, clients, logger: quiet, transport, now });
  const app = createApp({ config, store, clients, core, logger: quiet, now });
  return { app, config, store, clients, core, transport, clock };
}
