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

/** Most messages one bulk call may name. Keeps the IMAP command line short. */
export const BULK_MAX = 500;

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

/**
 * Where the moved messages are now: { <UID in the source>: <UID in the target> },
 * from the server's own COPYUID answer (UIDPLUS) and nothing else. Only the
 * UIDs asked about, only whole positive numbers. null when the server said
 * nothing usable: the caller then offers no way back, it never guesses.
 */
export function uidMapOf(moved, uids) {
  const map = moved?.uidMap;
  if (!(map instanceof Map)) return null;
  const out = {};
  let any = false;
  for (const uid of uids) {
    const to = map.get(uid);
    if (Number.isInteger(to) && to > 0 && to < 2 ** 32) { out[uid] = to; any = true; }
  }
  return any ? out : null;
}

/** A folder's UIDVALIDITY as plain digits (it is a 32-bit number the server may send as a bigint), or null. */
export function uidValidityText(raw) {
  if (typeof raw !== 'bigint' && typeof raw !== 'number' && typeof raw !== 'string') return null;
  const text = String(raw);
  return /^[0-9]{1,10}$/.test(text) && text !== '0' ? text : null;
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
   * The frame every action runs in: the folder must be in the folder list
   * (else 404), `prepare` may refuse before anything is locked, and `body`
   * runs under a write lock on the folder.
   */
  async function withSource(folder, prepare, body, { uidValidity } = {}) {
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
        // The caller named these UIDs under one UIDVALIDITY (the list it read
        // them from, or a move's answer for an Undo). If the folder has
        // another now, the numbers may name other messages: refuse before
        // anything is touched.
        if (uidValidity !== undefined && uidValidity !== null) {
          const now = uidValidityText(c.mailbox?.uidValidity);
          if (!now || now !== uidValidity) throw new TriageError(409, 'uid_validity_changed');
        }
        return await body(c, plan);
      } finally {
        lock.release();
      }
    } finally {
      busy -= 1;
      armIdleClose();
    }
  }

  /** Run one action on one message; the message must be in the folder (else 404). */
  async function act(folder, uid, fn, prepare, opts) {
    return withSource(folder, prepare, async (c, plan) => {
      const found = await c.fetchOne(String(uid), { uid: true }, { uid: true });
      if (!found) throw new TriageError(404, 'not_found');
      return fn(c, plan);
    }, opts);
  }

  /** Which of these UIDs the locked folder holds right now. */
  async function present(c, uids) {
    const found = await c.search({ uid: uids.join(',') }, { uid: true });
    if (!Array.isArray(found)) throw new TriageError(502, 'lookup_failed');
    const asked = new Set(uids);
    return new Set(found.filter((u) => asked.has(u)));
  }

  /**
   * Run one action on many messages, under one lock. Nothing is assumed: the
   * answer names the UIDs the action was done for and, one by one, the UIDs
   * it was not done for and why. A UID that is not in the folder is a
   * `not_found` failure; it does not stop the others.
   *
   * `fn(c, uids, plan)` gets only UIDs that are in the folder and resolves
   * { done: number[], failed: { uid, error }[] }.
   */
  async function actMany(folder, uids, fn, prepare, opts) {
    return withSource(folder, prepare, async (c, plan) => {
      const here = await present(c, uids);
      const failed = uids.filter((u) => !here.has(u)).map((uid) => ({ uid, error: 'not_found' }));
      const todo = uids.filter((u) => here.has(u));
      let done = [];
      let out = null;
      if (todo.length > 0) {
        out = await fn(c, todo, plan);
        done = out.done;
        failed.push(...out.failed);
      }
      failed.sort((x, y) => x.uid - y.uid);
      return {
        ok: failed.length === 0, done, failed,
        ...(plan && done.length > 0 ? { folder: plan.path } : null),
        ...(plan && done.length > 0 && out?.uidMap ? { uidMap: out.uidMap } : null),
        ...(plan && done.length > 0 && out?.uidMap && out.uidValidity ? { uidValidity: out.uidValidity } : null),
      };
    }, opts);
  }

  async function setFlagMany(folder, uids, flag, on, opts) {
    return actMany(folder, uids, async (c, todo) => {
      const fn = on ? c.messageFlagsAdd.bind(c) : c.messageFlagsRemove.bind(c);
      const ok = await fn(todo.join(','), [flag], { uid: true });
      return ok ? { done: todo, failed: [] } : { done: [], failed: todo.map((uid) => ({ uid, error: 'write_failed' })) };
    }, null, opts);
  }

  /**
   * One MOVE for the whole set, then a second look at the folder: a message
   * counts as moved only when it is no longer there. A server may move part
   * of a set and then fail, so the look happens even after an error, and the
   * error is passed on only when nothing moved at all.
   */
  async function doMoveMany(c, todo, target) {
    let thrown = null;
    let moved = null;
    try {
      moved = await c.messageMove(todo.join(','), target.path, { uid: true });
    } catch (err) {
      thrown = err;
    }
    let left;
    try {
      left = await present(c, todo);
    } catch (err) {
      throw thrown || err;
    }
    const done = todo.filter((u) => !left.has(u));
    if (thrown && done.length === 0) throw thrown;
    // New UIDs only for what really left, and only as the server gave them.
    const uidMap = uidMapOf(moved, done);
    const uidValidity = uidMap ? uidValidityText(moved?.uidValidity) : null;
    return { done, failed: todo.filter((u) => left.has(u)).map((uid) => ({ uid, error: 'move_failed' })), ...(uidMap ? { uidMap } : null), ...(uidValidity ? { uidValidity } : null) };
  }

  async function setFlag(folder, uid, flag, on, opts) {
    return act(folder, uid, async (c) => {
      const fn = on ? c.messageFlagsAdd.bind(c) : c.messageFlagsRemove.bind(c);
      await fn(String(uid), [flag], { uid: true });
      return { ok: true };
    }, null, opts);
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
    const uidMap = uidMapOf(moved, [uid]);
    // The target folder's UIDVALIDITY, so a later Undo can prove these UIDs still mean these messages.
    const uidValidity = uidMap ? uidValidityText(moved.uidValidity) : null;
    return { ok: true, folder: target.path, ...(uidMap ? { uidMap } : null), ...(uidValidity ? { uidValidity } : null) };
  }

  return {
    // `opts.uidValidity` on every action: act only if the folder still has it (else 409, nothing changed).
    setSeen: (folder, uid, seen, opts) => setFlag(folder, uid, '\\Seen', seen, opts),
    setFlagged: (folder, uid, flagged, opts) => setFlag(folder, uid, '\\Flagged', flagged, opts),

    /** @param {'inbox'|'archive'|'junk'|'trash'} to never a folder name */
    async move(folder, uid, to, opts) {
      const specialUse = Object.hasOwn(MOVE_TARGETS, to) ? MOVE_TARGETS[to] : null;
      if (!specialUse) throw new TriageError(400, 'bad_target');
      return act(folder, uid, (c, target) => doMove(c, uid, target), (c, all, source) => planMove(c, all, source, specialUse), opts);
    },

    /** Only out of the Junk folder, only to INBOX. */
    async notJunk(folder, uid, opts) {
      return act(folder, uid, (c, target) => doMove(c, uid, target), (c, all, source) => planMove(c, all, source, '\\Inbox', { onlyFrom: '\\Junk' }), opts);
    },

    // The same actions for many messages at once. Each resolves
    // { ok, done: number[], failed: { uid, error }[], folder? }; `ok` is true
    // only when nothing failed. The same refusals as above apply to the whole
    // call (unknown folder, no target, same folder, no MOVE) before any write.
    setSeenMany: (folder, uids, seen, opts) => setFlagMany(folder, uids, '\\Seen', seen, opts),
    setFlaggedMany: (folder, uids, flagged, opts) => setFlagMany(folder, uids, '\\Flagged', flagged, opts),

    /** @param {'inbox'|'archive'|'junk'|'trash'} to never a folder name */
    async moveMany(folder, uids, to, { uidValidity } = {}) {
      const specialUse = Object.hasOwn(MOVE_TARGETS, to) ? MOVE_TARGETS[to] : null;
      if (!specialUse) throw new TriageError(400, 'bad_target');
      return actMany(folder, uids, doMoveMany, (c, all, source) => planMove(c, all, source, specialUse), { uidValidity });
    },

    /** Only out of the Junk folder, only to INBOX. */
    async notJunkMany(folder, uids, opts) {
      return actMany(folder, uids, doMoveMany, (c, all, source) => planMove(c, all, source, '\\Inbox', { onlyFrom: '\\Junk' }), opts);
    },

    close,
  };
}

/**
 * The UIDs of a bulk call: an array of 1 to BULK_MAX valid UIDs. Repeats are
 * dropped. Resolves { uids } in ascending order, or { error } for a 400.
 */
export function parseUids(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'no_uids' };
  if (raw.length > BULK_MAX) return { error: 'too_many_uids' };
  const seen = new Set();
  for (const one of raw) {
    const uid = parseUid(one);
    if (!uid) return { error: 'bad_uid' };
    seen.add(uid);
  }
  return { uids: [...seen].sort((x, y) => x - y) };
}

/**
 * The triage routes, to be mounted inside the `api` router (after the auth
 * gate and the owner pin; the app-wide CSRF guard covers them).
 * @param {ReturnType<typeof createTriage>} triage
 * @param {{ onWrite?: (folders: string[], change?: object) => void, logger?: any }} [opts]
 *   onWrite runs after a successful write with the folder(s) it touched (the
 *   mirror nudge) and what was done: { kind: 'seen'|'flag'|'move', folder,
 *   uids, value?, to?, uidMap? }. It is fire-and-forget: a throw is logged and
 *   never reaches the response.
 *
 * Every write may carry `uidValidity` (digits, from the list the UIDs were
 * read from): the write is then done only if the folder still has it, else
 * 409 uid_validity_changed and nothing is changed (READING_SPEC R1).
 */
export function createTriageRouter(triage, opts = {}) {
  const { onWrite } = opts;
  const logger = opts.logger || console;
  const notify = (folders, change) => {
    if (!onWrite) return;
    try {
      Promise.resolve(onWrite(folders, change)).catch((err) => logger.warn?.({ err: { message: err?.message } }, 'triage: onWrite failed'));
    } catch (err) {
      logger.warn?.({ err: { message: err?.message } }, 'triage: onWrite failed');
    }
  };

  const router = express.Router();

  /** The body's `uidValidity`: undefined when absent, digits when good, null when it is not one. */
  const validityOf = (body) => {
    if (body.uidValidity === undefined) return undefined;
    return typeof body.uidValidity === 'string' ? uidValidityText(body.uidValidity) : null;
  };
  const optsFor = (uidValidity) => (uidValidity ? { uidValidity } : undefined);

  const route = (path, handler, changeOf) => router.post(`/folders/:folder/messages/:uid/${path}`, async (req, res, next) => {
    const uid = parseUid(req.params.uid);
    if (!uid) return res.status(400).json({ error: 'bad_uid' });
    const body = req.body || {};
    const uidValidity = validityOf(body);
    if (uidValidity === null) return res.status(400).json({ error: 'bad_uid_validity' });
    try {
      const out = await handler(req.params.folder, uid, body, res, optsFor(uidValidity));
      if (!out) return undefined;
      notify([...new Set([req.params.folder, out.folder].filter(Boolean))], changeOf(req.params.folder, [uid], body, out));
      return res.json(out);
    } catch (err) {
      if (err instanceof TriageError) return res.status(err.status).json({ error: err.code });
      return next(err);
    }
  });
  const bad = (res, code) => { res.status(400).json({ error: code }); return null; };

  // What a write did, for the mirror: only the UIDs the server said were done.
  const CHANGE = {
    seen: (folder, uids, body) => ({ kind: 'seen', folder, uids, value: body.seen === true }),
    flag: (folder, uids, body) => ({ kind: 'flag', folder, uids, value: body.flagged === true }),
    move: (folder, uids, body, out) => ({ kind: 'move', folder, uids, to: out?.folder || null, uidMap: out?.uidMap || null }),
  };
  CHANGE['not-junk'] = CHANGE.move;

  route('seen', (folder, uid, body, res, opts) => (
    typeof body.seen === 'boolean' ? triage.setSeen(folder, uid, body.seen, opts) : bad(res, 'seen_must_be_boolean')
  ), CHANGE.seen);
  route('flag', (folder, uid, body, res, opts) => (
    typeof body.flagged === 'boolean' ? triage.setFlagged(folder, uid, body.flagged, opts) : bad(res, 'flagged_must_be_boolean')
  ), CHANGE.flag);
  route('move', (folder, uid, body, res, opts) => (
    typeof body.to === 'string' && Object.hasOwn(MOVE_TARGETS, body.to) ? triage.move(folder, uid, body.to, opts) : bad(res, 'bad_target')
  ), CHANGE.move);
  route('not-junk', (folder, uid, body, res, opts) => triage.notJunk(folder, uid, opts), CHANGE.move);

  // Many messages, one call: { action, uids, ...what the single route takes }.
  // 200 means the call ran, not that every message changed: the body says
  // which did (`done`) and which did not (`failed`). A refusal of the whole
  // call is a 4xx/5xx with nothing changed, as on the single routes.
  const BULK = {
    // Each answers a refusal (a string, for a 400) or the action still to be
    // started: nothing touches the mail server until the whole call is known good.
    seen: (folder, uids, body, opts) => (typeof body.seen === 'boolean' ? () => triage.setSeenMany(folder, uids, body.seen, opts) : 'seen_must_be_boolean'),
    flag: (folder, uids, body, opts) => (typeof body.flagged === 'boolean' ? () => triage.setFlaggedMany(folder, uids, body.flagged, opts) : 'flagged_must_be_boolean'),
    move: (folder, uids, body, opts) => (
      typeof body.to === 'string' && Object.hasOwn(MOVE_TARGETS, body.to) ? () => triage.moveMany(folder, uids, body.to, opts || {}) : 'bad_target'
    ),
    'not-junk': (folder, uids, body, opts) => () => triage.notJunkMany(folder, uids, opts),
  };
  router.post('/folders/:folder/bulk', async (req, res, next) => {
    const body = req.body || {};
    const run = typeof body.action === 'string' && Object.hasOwn(BULK, body.action) ? BULK[body.action] : null;
    if (!run) return res.status(400).json({ error: 'bad_action' });
    const parsed = parseUids(body.uids);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    // `uidValidity` (optional, digits): act only if the folder still has it; else 409, nothing changed.
    const uidValidity = validityOf(body);
    try {
      const start = run(req.params.folder, parsed.uids, body, optsFor(uidValidity));
      if (typeof start === 'string') return res.status(400).json({ error: start });
      if (uidValidity === null) return res.status(400).json({ error: 'bad_uid_validity' });
      const out = await start();
      // One nudge for the whole call, and none when nothing changed.
      if (out.done.length > 0) notify([...new Set([req.params.folder, out.folder].filter(Boolean))], CHANGE[body.action](req.params.folder, out.done, body, out));
      return res.json(out);
    } catch (err) {
      if (err instanceof TriageError) return res.status(err.status).json({ error: err.code });
      return next(err);
    }
  });

  return router;
}
