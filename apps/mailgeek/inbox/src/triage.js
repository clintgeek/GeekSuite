// Triage (PARALLEL_TASKS T3, INBOX_SPEC §5 design A): read/unread, flag, and
// moves between Inbox, Archive, Junk and Trash. IONOS is the store, and only an
// explicit action by Chef changes it.
//
// NOTHING HERE DELETES MAIL. "Delete" is a move to Trash. This module never
// calls messageDelete or EXPUNGE, and it refuses to move at all on a server
// without the MOVE extension, because imapflow would then emulate the move as
// COPY + \Deleted + EXPUNGE.

import express from 'express';
import { ImapFlow } from 'imapflow';

/** What the client may ask for → the IMAP special-use flag that names the folder. */
export const MOVE_TARGETS = Object.freeze({
  inbox: '\\Inbox',
  archive: '\\Archive',
  junk: '\\Junk',
  trash: '\\Trash',
});

const IDLE_CLOSE_MS = 60_000;

/** A refusal with an HTTP status; `code` is the only text the client sees. */
export class TriageError extends Error {
  constructor(status, code) {
    super(code);
    this.name = 'TriageError';
    this.status = status;
    this.code = code;
  }
}

/** UIDs are positive integers below 2^32, written in plain digits. */
export function parseUid(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  if (!/^[0-9]{1,10}$/.test(String(raw))) return null;
  const n = Number(raw);
  return n > 0 && n < 2 ** 32 ? n : null;
}

const flagSet = (v) => (v instanceof Set ? v : new Set(v || []));
const isInbox = (f) => f.path.toUpperCase() === 'INBOX';

/** The folder a special-use flag names, or null. INBOX is INBOX whatever the server says. */
function findSpecial(folders, specialUse) {
  if (specialUse === '\\Inbox') return folders.find(isInbox) || null;
  return folders.find((f) => f.specialUse === specialUse && !isInbox(f)) || null;
}

/**
 * Write access for triage. Keeps its own IMAP connection (opened on the first
 * action, closed after a quiet minute) so a write never waits behind a long
 * read on the reader's connection. Every action takes a write lock on the
 * source folder.
 *
 * @param {{ host: string, port: number, secure: boolean, user: string, pass: string }} imap
 * @param {{ logger?: any, createClient?: (opts: object) => any, idleCloseMs?: number }} [deps]
 */
export function createTriage(imap, deps = {}) {
  const logger = deps.logger || console;
  const createClient = deps.createClient || ((opts) => new ImapFlow(opts));
  const idleCloseMs = deps.idleCloseMs ?? IDLE_CLOSE_MS;
  let client = null;
  let connecting = null;
  let idleTimer = null;
  let busy = 0;

  async function connection() {
    if (client && client.usable) return client;
    if (connecting) return connecting;
    connecting = (async () => {
      const c = createClient({
        host: imap.host,
        port: imap.port,
        secure: imap.secure,
        auth: { user: imap.user, pass: imap.pass },
        logger: false,
        emitLogs: false,
      });
      c.on('error', (err) => logger.warn?.({ err: { code: err?.code } }, 'triage: connection error'));
      c.on('close', () => { if (client === c) client = null; });
      await c.connect();
      client = c;
      return c;
    })();
    try {
      return await connecting;
    } finally {
      connecting = null;
    }
  }

  async function close() {
    clearTimeout(idleTimer);
    idleTimer = null;
    const c = client;
    client = null;
    if (c) await c.logout().catch(() => {});
  }

  function armIdleClose() {
    clearTimeout(idleTimer);
    idleTimer = null;
    if (busy > 0 || idleCloseMs <= 0) return;
    idleTimer = setTimeout(() => { if (busy === 0) close(); }, idleCloseMs);
    idleTimer.unref?.();
  }

  /** Selectable folders as the server lists them now. */
  async function folders(c) {
    const list = await c.list();
    return list
      .filter((f) => !flagSet(f.flags).has('\\Noselect'))
      .map((f) => ({ path: f.path, specialUse: f.specialUse || null }));
  }

  /**
   * Run one action: the folder must be in the folder list (else 404) and the
   * message must be in it (else 404). `fn` runs under a write lock.
   */
  async function act(folder, uid, fn, prepare) {
    busy += 1;
    clearTimeout(idleTimer);
    try {
      const c = await connection();
      const all = await folders(c);
      const source = all.find((f) => f.path === folder);
      if (!source) throw new TriageError(404, 'no_such_folder');
      const plan = prepare ? prepare(c, all, source) : null;
      const lock = await c.getMailboxLock(source.path, { readOnly: false });
      try {
        const found = await c.fetchOne(String(uid), { uid: true }, { uid: true });
        if (!found) throw new TriageError(404, 'not_found');
        return await fn(c, plan);
      } finally {
        lock.release();
      }
    } finally {
      busy -= 1;
      armIdleClose();
    }
  }

  async function setFlag(folder, uid, flag, on) {
    return act(folder, uid, async (c) => {
      const fn = on ? c.messageFlagsAdd.bind(c) : c.messageFlagsRemove.bind(c);
      await fn(String(uid), [flag], { uid: true });
      return { ok: true };
    });
  }

  /** Moves need the server's own MOVE: no COPY + EXPUNGE stand-in, ever. */
  function planMove(c, all, source, specialUse, { onlyFrom } = {}) {
    if (onlyFrom && source.path !== findSpecial(all, onlyFrom)?.path) throw new TriageError(400, 'not_in_junk');
    const target = findSpecial(all, specialUse);
    if (!target) throw new TriageError(409, 'no_target_folder');
    if (target.path === source.path) throw new TriageError(400, 'same_folder');
    if (!c.capabilities?.has?.('MOVE')) throw new TriageError(501, 'move_not_supported');
    return target;
  }

  async function doMove(c, uid, target) {
    const moved = await c.messageMove(String(uid), target.path, { uid: true });
    if (!moved) throw new TriageError(502, 'move_failed');
    return { ok: true, folder: target.path };
  }

  return {
    setSeen: (folder, uid, seen) => setFlag(folder, uid, '\\Seen', seen),
    setFlagged: (folder, uid, flagged) => setFlag(folder, uid, '\\Flagged', flagged),

    /** @param {'inbox'|'archive'|'junk'|'trash'} to never a folder name */
    async move(folder, uid, to) {
      const specialUse = Object.hasOwn(MOVE_TARGETS, to) ? MOVE_TARGETS[to] : null;
      if (!specialUse) throw new TriageError(400, 'bad_target');
      return act(folder, uid, (c, target) => doMove(c, uid, target), (c, all, source) => planMove(c, all, source, specialUse));
    },

    /** Only out of the Junk folder, only to INBOX. */
    async notJunk(folder, uid) {
      return act(folder, uid, (c, target) => doMove(c, uid, target), (c, all, source) => planMove(c, all, source, '\\Inbox', { onlyFrom: '\\Junk' }));
    },

    close,
  };
}

/**
 * The triage routes, to be mounted inside the `api` router (after the auth
 * gate and the owner pin; the app-wide CSRF guard covers them).
 * @param {ReturnType<typeof createTriage>} triage
 * @param {{ onWrite?: (folders: string[]) => void, logger?: any }} [opts]
 *   onWrite runs after a successful write with the folder(s) it touched (the
 *   mirror nudge). It is fire-and-forget: a throw is logged and never reaches
 *   the response.
 */
export function createTriageRouter(triage, opts = {}) {
  const { onWrite } = opts;
  const logger = opts.logger || console;
  const notify = (folders) => {
    if (!onWrite) return;
    try {
      Promise.resolve(onWrite(folders)).catch((err) => logger.warn?.({ err: { message: err?.message } }, 'triage: onWrite failed'));
    } catch (err) {
      logger.warn?.({ err: { message: err?.message } }, 'triage: onWrite failed');
    }
  };

  const router = express.Router();

  const route = (path, handler) => router.post(`/folders/:folder/messages/:uid/${path}`, async (req, res, next) => {
    const uid = parseUid(req.params.uid);
    if (!uid) return res.status(400).json({ error: 'bad_uid' });
    try {
      const out = await handler(req.params.folder, uid, req.body || {}, res);
      if (!out) return undefined;
      notify([...new Set([req.params.folder, out.folder].filter(Boolean))]);
      return res.json(out);
    } catch (err) {
      if (err instanceof TriageError) return res.status(err.status).json({ error: err.code });
      return next(err);
    }
  });
  const bad = (res, code) => { res.status(400).json({ error: code }); return null; };

  route('seen', (folder, uid, body, res) => (
    typeof body.seen === 'boolean' ? triage.setSeen(folder, uid, body.seen) : bad(res, 'seen_must_be_boolean')
  ));
  route('flag', (folder, uid, body, res) => (
    typeof body.flagged === 'boolean' ? triage.setFlagged(folder, uid, body.flagged) : bad(res, 'flagged_must_be_boolean')
  ));
  route('move', (folder, uid, body, res) => (
    typeof body.to === 'string' && Object.hasOwn(MOVE_TARGETS, body.to) ? triage.move(folder, uid, body.to) : bad(res, 'bad_target')
  ));
  route('not-junk', (folder, uid) => triage.notJunk(folder, uid));

  return router;
}
