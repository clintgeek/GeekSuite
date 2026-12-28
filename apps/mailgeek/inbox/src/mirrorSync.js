// Mirror sync worker (INBOX_SPEC §4.3, §5 Design A). Fills the local mirror
// store from IONOS over its own read-only IMAP connection, so a long backfill
// never holds the lock the reader's requests use.
//
// Per folder, each pass:
//   1. EXAMINE (read-only: fetching bodies never sets \Seen).
//   2. UIDVALIDITY recorded; a change drops the folder's rows (store.syncFolderState).
//   3. UID SEARCH ALL → rows for UIDs the server no longer has are dropped.
//   4. UIDs the server has and we don't are fetched newest first, in batches:
//      raw bytes into the store by SHA-256, headers + text into the index.
//      Driven by "known vs present", not by a high-water mark, so a pass cut
//      short by a restart resumes where it stopped and backfills older mail.
//   5. Flags of the newest FLAG_WINDOW messages are refreshed (no CONDSTORE).
// IONOS stays the store of record: this worker never writes to the server.

import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { summarize } from './mailbox.js';
import { parseForIndex } from './threads.js';

export const SYNC_MS = 5 * 60 * 1000;
export const BATCH = 25;
export const FLAG_WINDOW = 500;
export const TEXT_MAX = 100_000;
export const MIRRORED_USES = ['\\Inbox', '\\Sent', '\\Drafts', '\\Junk', '\\Trash', '\\Archive'];

/** Plain text of a raw message for the index; '' when it can't be parsed. */
export async function extractText(source) {
  try {
    const parsed = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true, skipHtmlToText: false });
    let text = typeof parsed.text === 'string' ? parsed.text : '';
    if (!text && typeof parsed.html === 'string') text = parsed.html.replace(/<[^>]*>/g, ' ');
    return text.replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX);
  } catch {
    return '';
  }
}

/** The folders worth mirroring: INBOX plus the SPECIAL-USE ones. */
export function pickFolders(list) {
  return (list || [])
    .filter((f) => {
      const flags = f.flags instanceof Set ? f.flags : new Set(f.flags || []);
      if (flags.has('\\Noselect')) return false;
      return String(f.path).toUpperCase() === 'INBOX' || MIRRORED_USES.includes(f.specialUse);
    })
    .map((f) => f.path);
}

/**
 * @param {object} deps
 * @param {object} deps.imap        host/port/secure/user/pass
 * @param {ReturnType<import('./mirrorStore.js').openMirrorStore>} deps.store
 * @param {(opts: object) => any} [deps.createClient]
 * @param {(source: Buffer) => Promise<string>} [deps.extractText]
 */
export function createMirrorSync(deps) {
  const { imap, store } = deps;
  const logger = deps.logger || console;
  const createClient = deps.createClient || ((opts) => new ImapFlow(opts));
  // One parse gives the search text and the reply headers. A caller that
  // supplies its own text extractor (tests) still gets the headers parsed.
  const toIndex = deps.extractText
    ? async (source) => ({ text: await deps.extractText(source), meta: (await parseForIndex(source)).meta })
    : parseForIndex;
  const setIntervalFn = deps.setInterval || setInterval;
  const clearIntervalFn = deps.clearInterval || clearInterval;

  let client = null;
  let timer = null;
  let running = null;
  let stopped = true;
  let last = null;
  const ready = new Set(); // folders whose last pass fetched everything the server had
  let halted = false; // set by stop(): a pass in flight finishes its batch and quits

  async function connection() {
    if (client && client.usable) return client;
    const c = createClient({
      host: imap.host, port: imap.port, secure: imap.secure,
      auth: { user: imap.user, pass: imap.pass },
      logger: false, emitLogs: false,
    });
    c.on('error', (err) => logger.warn?.({ err: { message: err?.message, code: err?.code } }, 'mirror: connection error'));
    c.on('close', () => { if (client === c) client = null; });
    await c.connect();
    client = c;
    return c;
  }

  async function syncFolder(c, folder) {
    const out = { folder, reset: false, added: 0, removed: 0 };
    const lock = await c.getMailboxLock(folder, { readOnly: true });
    try {
      const box = c.mailbox;
      out.reset = store.syncFolderState(folder, box.uidValidity).reset;

      let present = [];
      if (box.exists) {
        const found = await c.search({ all: true }, { uid: true });
        present = Array.isArray(found) ? found : [];
      }
      out.removed = store.pruneMissing(folder, present);

      const known = store.knownUids(folder);
      const missing = present.filter((u) => !known.has(u)).sort((a, b) => b - a);
      for (let i = 0; i < missing.length && !halted; i += BATCH) {
        const batch = missing.slice(i, i + BATCH);
        const got = [];
        for await (const msg of c.fetch(batch.join(','), { uid: true, envelope: true, flags: true, size: true, internalDate: true, source: true }, { uid: true })) {
          got.push(msg);
        }
        for (const msg of got) {
          if (!msg.source) continue;
          const sha256 = store.putRaw(msg.source);
          const { text: bodyText, meta } = await toIndex(msg.source);
          store.upsert(folder, { ...summarize(msg), sha256, bodyText, meta });
          out.added += 1;
        }
      }

      if (halted) ready.delete(folder); else ready.add(folder);

      const window = store.newestUids(folder, FLAG_WINDOW);
      if (window.length) {
        for await (const msg of c.fetch(window.join(','), { uid: true, flags: true }, { uid: true })) {
          const flags = msg.flags instanceof Set ? msg.flags : new Set(msg.flags || []);
          store.setFlags(folder, msg.uid, { seen: flags.has('\\Seen'), flagged: flags.has('\\Flagged') });
        }
      }
    } finally {
      lock.release();
    }
    return out;
  }

  async function syncOnce() {
    const c = await connection();
    const listed = await c.list({ statusQuery: { messages: true, unseen: true } });
    // The folder list itself is mirrored too, so it can be drawn without the mail server (READING_SPEC R1).
    try {
      store.setFolderMeta?.(listed
        .filter((f) => !(f.flags instanceof Set ? f.flags : new Set(f.flags || [])).has('\\Noselect'))
        .map((f) => ({ path: f.path, name: f.name, specialUse: f.specialUse || null, messages: f.status?.messages, unseen: f.status?.unseen })));
    } catch (err) {
      logger.warn?.({ err: { message: err?.message } }, 'mirror: folder list not saved');
    }
    const folders = pickFolders(listed);
    const results = [];
    for (const folder of folders) {
      if (halted) break;
      try {
        results.push(await syncFolder(c, folder));
      } catch (err) {
        ready.delete(folder);
        logger.warn?.({ folder, err: { message: err?.message, code: err?.code } }, 'mirror: folder sync failed');
        results.push({ folder, error: true });
      }
    }
    return results;
  }

  /** One pass over every mirrored folder. Serialized: a call during a pass waits for it. */
  let peopleBuilt = false;
  async function sync() {
    if (running) return running;
    running = (async () => {
      const started = Date.now();
      try {
        const results = await syncOnce();
        const added = results.reduce((n, r) => n + (r.added || 0), 0);
        const removed = results.reduce((n, r) => n + (r.removed || 0), 0);
        const resets = results.filter((r) => r.reset).map((r) => r.folder);
        last = { at: new Date().toISOString(), ms: Date.now() - started, ok: !results.some((r) => r.error), added, removed, resets };
        if (added || removed || resets.length || !last.ok) logger.info?.(last, 'mirror: synced');
        // Who to offer while an address is typed (READING_SPEC R3): rebuilt when the mail changed, and once at start.
        if (added || removed || resets.length || !peopleBuilt) {
          try { store.rebuildCorrespondents?.(); peopleBuilt = true; } catch (err) { logger.warn?.({ err: { message: err?.message } }, 'mirror: correspondents not rebuilt'); }
        }
        return results;
      } catch (err) {
        last = { at: new Date().toISOString(), ms: Date.now() - started, ok: false };
        logger.warn?.({ err: { message: err?.message, code: err?.code } }, 'mirror: sync failed');
        return [];
      }
    })();
    try { return await running; } finally { running = null; }
  }

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      halted = false;
      timer = setIntervalFn(() => { sync(); }, SYNC_MS);
      sync();
    },
    async stop() {
      stopped = true;
      halted = true;
      if (timer) { clearIntervalFn(timer); timer = null; }
      if (running) await running.catch(() => {});
      const c = client;
      client = null;
      if (c) await c.logout().catch(() => {});
    },
    sync,
    /**
     * A pass that starts AFTER this call: waits out any pass in flight (it may
     * have read a folder before a triage write) and then runs a new one.
     */
    async syncFresh() {
      if (running) await running.catch(() => {});
      if (halted) return [];
      return sync();
    },
    /** True once a pass has mirrored every message the server had in `folder`. */
    isReady(folder) { return ready.has(folder); },
    status() { return { connected: Boolean(client?.usable), running: Boolean(running), last }; },
  };
}
