// INBOX watcher (INBOX_SPEC §4.3, §4.4): its own IMAP connection, IDLE on
// INBOX, and a UID mark. No CONDSTORE on IONOS, so new mail = UIDs above the
// mark. A first run or a UIDVALIDITY change sets the mark and pushes nothing.
// IDLE is renewed every 25 minutes; a timer re-checks every 5 minutes in case
// IDLE died quietly; a dropped connection reconnects with backoff.

import { ImapFlow } from 'imapflow';
import { summarize } from './mailbox.js';

export const IDLE_RENEW_MS = 25 * 60 * 1000;
export const POLL_MS = 5 * 60 * 1000;
const MAX_PER_CHECK = 200;

/**
 * @param {object} deps
 * @param {object} deps.imap                    host/port/secure/user/pass
 * @param {ReturnType<import('./pushStore.js').createPushStore>} deps.store
 * @param {(msgs: object[], info: { quiet: boolean }) => Promise<void>|void} deps.onNew
 * @param {(opts: object) => any} [deps.createClient]
 */
export function createInboxWatcher(deps) {
  const { imap, store, onNew } = deps;
  const logger = deps.logger || console;
  const createClient = deps.createClient || ((opts) => new ImapFlow(opts));
  const setTimer = deps.setTimeout || setTimeout;
  const clearTimer = deps.clearTimeout || clearTimeout;
  const setIntervalFn = deps.setInterval || setInterval;
  const clearIntervalFn = deps.clearInterval || clearInterval;

  let client = null;
  let stopped = true;
  let backoff = 5000;
  let retry = null;
  let poll = null;
  let checking = null;
  let again = false;

  /** One pass: read UIDs above the mark, advance it, hand them on. Serialized. */
  async function check() {
    if (checking) { again = true; return checking; }
    checking = (async () => {
      do {
        again = false;
        await checkOnce();
      } while (again && !stopped);
    })();
    try { await checking; } finally { checking = null; }
  }

  async function checkOnce() {
    const c = client;
    if (!c || !c.usable) return;
    const box = c.mailbox;
    if (!box) return;
    const uidValidity = String(box.uidValidity);
    const mark = store.getWatch();

    if (!mark || mark.uidValidity !== uidValidity) {
      // First run, or the server renumbered the folder: set the mark, push nothing.
      // uidNext is only trustworthy here (from SELECT/EXAMINE): over IDLE,
      // ImapFlow updates `exists` on '* N EXISTS' but never uidNext (Gemmy #3559).
      store.setWatch({ uidValidity, lastUid: Math.max(0, Number(box.uidNext || 1) - 1) });
      logger.info?.({ rebuild: Boolean(mark) }, 'watcher: mark set');
      await onNew([], { quiet: true });
      return;
    }
    if (!box.exists) return;

    const found = [];
    for await (const msg of c.fetch(`${mark.lastUid + 1}:*`, { uid: true, envelope: true, flags: true, internalDate: true }, { uid: true })) {
      if (msg.uid > mark.lastUid) found.push(msg);
    }
    if (!found.length) return;
    found.sort((a, b) => a.uid - b.uid);
    const newest = found[found.length - 1].uid;
    store.setWatch({ uidValidity, lastUid: newest });
    const msgs = found.slice(-MAX_PER_CHECK).map((m) => ({
      ...summarize(m),
      internalDate: m.internalDate ? new Date(m.internalDate).toISOString() : null,
    }));
    await onNew(msgs, { quiet: false });
  }

  function scheduleReconnect() {
    if (stopped || retry) return;
    const wait = backoff;
    backoff = Math.min(backoff * 2, 5 * 60 * 1000);
    retry = setTimer(() => { retry = null; connect(); }, wait);
  }

  async function connect() {
    if (stopped) return;
    const c = createClient({
      host: imap.host, port: imap.port, secure: imap.secure,
      auth: { user: imap.user, pass: imap.pass },
      logger: false, emitLogs: false,
      maxIdleTime: IDLE_RENEW_MS,
    });
    client = c;
    c.on('error', (err) => logger.warn?.({ err: { message: err?.message, code: err?.code } }, 'watcher: connection error'));
    c.on('close', () => {
      if (client === c) client = null;
      if (!stopped) { logger.warn?.('watcher: connection closed, reconnecting'); scheduleReconnect(); }
    });
    c.on('exists', () => { check().catch((err) => logger.warn?.({ err: { message: err?.message } }, 'watcher: check failed')); });
    try {
      await c.connect();
      await c.mailboxOpen('INBOX', { readOnly: true });
      backoff = 5000;
      await check();
    } catch (err) {
      logger.warn?.({ err: { message: err?.message, code: err?.code } }, 'watcher: connect failed');
      if (client === c) client = null;
      try { c.close(); } catch { /* already gone */ }
      scheduleReconnect();
    }
  }

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      poll = setIntervalFn(() => { check().catch(() => {}); }, POLL_MS);
      connect();
    },
    async stop() {
      stopped = true;
      if (retry) { clearTimer(retry); retry = null; }
      if (poll) { clearIntervalFn(poll); poll = null; }
      const c = client;
      client = null;
      if (c) await c.logout().catch(() => {});
    },
    check,
    status() { return { connected: Boolean(client?.usable), mark: store.getWatch() }; },
  };
}
