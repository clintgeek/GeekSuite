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
import { applyWriteTo } from './src/reads.js';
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

// Conversations (READING_SPEC R2): THREADS=on. A mirror made before them is
// indexed from its own raw files, in the background; until that is done the
// thread routes answer 503 and the app shows the plain list.
let threads = null;
let stopping = false;
// The index is made whenever there is a mirror, flag or no flag: it is local
// work on local files, and the people offered while an address is typed
// (READING_SPEC R3) need each letter's Cc, which only the index holds.
if (mirrorStore) {
  const { indexWaiting } = await import('./src/threads.js');
  indexWaiting({ store: mirrorStore, logger, isStopped: () => stopping })
    .then((n) => { if (n > 0) mirrorStore.rebuildCorrespondents(); })
    .catch((err) => logger.warn({ err: { message: err?.message } }, 'mirror: index failed'));
}
if (config.threads) {
  threads = { store: mirrorStore, isReady: (f) => mirrorSync.isReady(f) && mirrorStore.unindexedCount() === 0 };
  logger.info('inbox: conversations on');
}

// Reading (READING_SPEC R1): READS=mirror → lists and letters come from the
// mirror, the mail server only when the mirror cannot answer. Otherwise the
// reader is the IMAP mailbox itself, as before.
let reading = mailbox;
if (config.reads === 'mirror') {
  const { createReads } = await import('./src/reads.js');
  reading = createReads({ mailbox, store: mirrorStore, sync: mirrorSync, logger });
  logger.info('inbox: reading from the mirror');
}

// Push (INBOX_SPEC §4.4): only when VAPID keys and the service key are mounted.
// The INBOX watcher runs for push, and also whenever lists are read from the
// mirror (READING_SPEC R1): new mail then nudges the mirror, so it shows in
// the list within moments and not at the next five-minute sync.
let pusher = null;
let watcher = null;
let pushStore = null;
if (config.push) {
  pushStore = createPushStore(config.dataDir);
  const liveFamilies = createFamilyCheck({ baseGeekUrl: config.baseGeekUrl, serviceKey: config.push.serviceKey, userId: config.ownerUserId });
  pusher = createPusher({ store: pushStore, webpush, vapid: config.push.vapid, liveFamilies, logger });
} else {
  logger.info('inbox: push is off (no VAPID_KEYS_FILE)');
}
const mirrorIsRead = reading !== mailbox || Boolean(threads);
if (pusher || mirrorIsRead) {
  // Without push there is no push store to keep the watcher's mark in: it is kept in memory.
  let memoryMark = null;
  const markStore = pushStore || { getWatch: () => memoryMark, setWatch: (m) => { memoryMark = m; } };
  watcher = createInboxWatcher({
    imap: config.imap,
    store: markStore,
    logger,
    onNew: async (msgs, { quiet }) => {
      if (nudge && mirrorIsRead) nudge.nudge();
      if (!pusher) return;
      const out = await pusher.send(planPushes(msgs, { quiet }));
      if (msgs.length) logger.info({ new: msgs.length, ...out }, 'watcher: new mail');
    },
  });
  watcher.start();
}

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

const app = createApp({
  sender, drafts, mailbox: reading, config, logger,
  // The app's own write: the mirror is told at once, then synced to confirm it.
  onTriageWrite: nudge ? (folders, change) => { applyWriteTo(mirrorStore, change, logger); nudge.nudge(); } : undefined,
  // A send or a draft save changes Sent or Drafts on the mail server: sync soon.
  onMailWrite: nudge ? () => nudge.nudge() : undefined,
  threads, mirror: mirrorSync ? { store: mirrorStore, isReady: (f) => mirrorSync.isReady(f) } : null, push: pusher ? { store: pushStore, pusher, publicKey: config.push.vapid.publicKey } : null });
const server = app.listen(config.port, config.host, () => {
  logger.info({ port: config.port, host: config.host, imapHost: config.imap.host }, 'inbox: listening');
});

const shutdown = async () => {
  stopping = true;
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
