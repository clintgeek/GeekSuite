// MailGeek inbox process entrypoint: config (fails closed), IMAP, HTTP.
import { createLogger } from '@geeksuite/logger';
import { loadConfig, ConfigError } from './src/config.js';
import { createImapMailbox } from './src/mailbox.js';
import { createApp } from './src/app.js';
import webpush from 'web-push';
import { createPushStore } from './src/pushStore.js';
import { createPusher, createFamilyCheck, planPushes } from './src/push.js';
import { createInboxWatcher } from './src/watcher.js';
import { createNudger } from './src/nudge.js';
import { loadSendConfig, loadDraftsSwitch } from './src/sendConfig.js';
import { createSender } from './src/send.js';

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

// Push (INBOX_SPEC §4.4): only when VAPID keys and the service key are mounted.
let pusher = null;
let watcher = null;
let pushStore = null;
if (config.push) {
  pushStore = createPushStore(config.dataDir);
  const liveFamilies = createFamilyCheck({ baseGeekUrl: config.baseGeekUrl, serviceKey: config.push.serviceKey, userId: config.ownerUserId });
  pusher = createPusher({ store: pushStore, webpush, vapid: config.push.vapid, liveFamilies, logger });
  watcher = createInboxWatcher({
    imap: config.imap,
    store: pushStore,
    logger,
    onNew: async (msgs, { quiet }) => {
      const out = await pusher.send(planPushes(msgs, { quiet }));
      if (msgs.length) logger.info({ new: msgs.length, ...out }, 'watcher: new mail');
    },
  });
  watcher.start();
} else {
  logger.info('inbox: push is off (no VAPID_KEYS_FILE)');
}

// Mirror (INBOX_SPEC §5): loaded only when on, so node:sqlite is never
// imported by a build that doesn't use it.
let mirrorSync = null;
let mirrorStore = null;
if (config.mirror) {
  const { openMirrorStore } = await import('./src/mirrorStore.js');
  const { createMirrorSync } = await import('./src/mirrorSync.js');
  mirrorStore = openMirrorStore(config.mirror.dir);
  mirrorSync = createMirrorSync({ imap: config.imap, store: mirrorStore, logger });
  mirrorSync.start();
  logger.info('inbox: mirror on');
} else {
  logger.info('inbox: mirror is off (MIRROR not on); search uses IMAP');
}

const nudge = mirrorSync ? createNudger(() => mirrorSync.syncFresh(), { logger }) : null;

// Sending (SENDING_SPEC §2, §9): off unless docker-compose.send.yml sets
// SEND=on and mounts a valid identities.json. A bad setup turns sending off
// (503) with one error line; it never stops the reader.
const sendConfig = loadSendConfig(process.env);
// Drafts (DRAFTS_SPEC §9): off unless docker-compose.drafts.yml sets DRAFTS=on,
// and only together with sending (the tombstones live in send.db).
const draftsSwitch = loadDraftsSwitch(process.env, sendConfig);
let sender;
let sendStore = null;
let drafts = null;
if (sendConfig.state === 'on') {
  const { openSendStore } = await import('./src/sendStore.js');
  const { createTransportFactory, createSentCopier } = await import('./src/sendTransport.js');
  sendStore = openSendStore(sendConfig.dir);
  if (draftsSwitch.on) {
    const { createDrafts } = await import('./src/drafts.js');
    drafts = createDrafts({ imap: config.imap, identities: sendConfig.identities, store: sendStore, mailbox, logger });
  }
  sender = createSender({
    sendConfig,
    store: sendStore,
    drafts,
    transportFor: createTransportFactory(),
    copier: createSentCopier(config.imap, { logger }),
    mailbox,
    logger,
  });
  sender.recover(); // before any route is served: `sending` → `uncertain`, never resent
  sender.start();
  logger.info({ identities: sendConfig.identities.map((i) => i.id) }, 'inbox: sending on');
} else if (sendConfig.state === 'misconfigured') {
  sender = createSender({ sendConfig, logger });
  logger.error({ reason: sendConfig.reason }, 'inbox: sending is OFF (misconfigured); reading is unaffected');
} else {
  sender = createSender({ sendConfig, logger });
  logger.info('inbox: sending is off');
}

if (drafts) logger.info('inbox: drafts on');
else if (draftsSwitch.reason) logger.error({ reason: draftsSwitch.reason }, 'inbox: drafts are OFF (misconfigured); reading and sending are unaffected');
else logger.info('inbox: drafts are off');

const app = createApp({ sender, drafts, mailbox, config, logger, onTriageWrite: nudge ? () => nudge.nudge() : undefined, mirror: mirrorSync ? { store: mirrorStore, isReady: (f) => mirrorSync.isReady(f) } : null, push: pusher ? { store: pushStore, pusher, publicKey: config.push.vapid.publicKey } : null });
const server = app.listen(config.port, config.host, () => {
  logger.info({ port: config.port, host: config.host, imapHost: config.imap.host }, 'inbox: listening');
});

const shutdown = async () => {
  server.close();
  await mailbox.close();
  if (watcher) await watcher.stop();
  if (nudge) nudge.stop();
  if (mirrorSync) await mirrorSync.stop();
  if (mirrorStore) mirrorStore.close();
  sender.stop();
  if (sendStore) sendStore.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
