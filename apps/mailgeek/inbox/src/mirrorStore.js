// Local mirror of the IONOS mailbox (slice 3, INBOX_SPEC §5 Design A).
// IONOS stays the store of record; this is a rebuildable index for search
// and fast lists. SQLite + FTS5 via node:sqlite (Node 22.5+), kept on local
// disk (never the /mnt/Media share), files mode 600, directory mode 700.
// Raw messages are kept beside it by SHA-256 so a rebuild of the index never
// has to download them again.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const SEARCH_LIMIT = 100;
/** How much of a letter's text a list row previews, and how many rows one call may ask for. */
export const SNIPPET_MAX = 140;
export const SNIPPET_ROWS_MAX = 200;

/**
 * The start of a letter's text as one quiet line: the invisible padding
 * newsletters put before their first words is dropped, runs of space are one
 * space, and it is cut at SNIPPET_MAX on a whole character.
 */
export function snippetOf(text) {
  const clean = String(text || '').replace(/[\p{Cf}\u115F\u1160\u3164\uFFA0]|\u034F/gu, '').replace(/\s+/g, ' ').trim();
  return Array.from(clean).slice(0, SNIPPET_MAX).join('');
}
const SHA_RE = /^[0-9a-f]{64}$/;

/**
 * The version of what is indexed per letter. 2: reply headers, Cc and "has
 * files" (READING_SPEC R2). 3: the words of an HTML-only letter keep their case.
 * 4: HTML tags left in a letter's text are not among its words.
 */
export const INDEX_VERSION = 4;
/** The folders a conversation is gathered from, besides the one being looked at. */
export const THREAD_USES = ['\\Inbox', '\\Archive', '\\Sent'];
const REFS_MAX = 60;
const ID_MAX = 500;

/** A Message-ID as a plain key: no angle brackets, no spaces; '' when there is none. */
export function cleanId(raw) {
  const text = String(raw || '').trim().replace(/^<+|>+$/g, '').replace(/\s+/g, '');
  return text && text.length <= ID_MAX ? text : '';
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS folders (
    path TEXT PRIMARY KEY,
    uidvalidity INTEGER NOT NULL,
    last_uid INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    folder TEXT NOT NULL,
    uid INTEGER NOT NULL,
    subject TEXT NOT NULL DEFAULT '',
    from_name TEXT NOT NULL DEFAULT '',
    from_addr TEXT NOT NULL DEFAULT '',
    to_json TEXT NOT NULL DEFAULT '[]',
    date TEXT,
    seen INTEGER NOT NULL DEFAULT 0,
    flagged INTEGER NOT NULL DEFAULT 0,
    size INTEGER NOT NULL DEFAULT 0,
    sha256 TEXT,
    UNIQUE (folder, uid)
  );
  CREATE INDEX IF NOT EXISTS messages_folder_date ON messages (folder, date DESC);
  CREATE VIRTUAL TABLE IF NOT EXISTS msg_fts USING fts5(
    sender, subject, body, tokenize = 'unicode61 remove_diacritics 2'
  );
  -- "Always show images from this sender" (INBOX_SPEC §4.2 item 3). Chef's
  -- own choice, not rebuildable from IONOS: a mirror rebuild must keep it.
  -- Every folder the mail server listed at the last sync (READING_SPEC R1):
  -- what the folder list is drawn from when lists are read from the mirror.
  -- The counts are the server's own, used only for a folder that is not mirrored.
  CREATE TABLE IF NOT EXISTS folder_meta (
    path TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    special_use TEXT,
    messages INTEGER,
    unseen INTEGER
  );
  -- Every Message-ID a letter is tied to: its own, the one it answers and the
  -- ones it refers to. Two letters that share a key are one conversation.
  CREATE TABLE IF NOT EXISTS msg_refs (
    msg_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    ref TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS msg_refs_ref ON msg_refs (ref);
  CREATE INDEX IF NOT EXISTS msg_refs_msg ON msg_refs (msg_id);
  CREATE TABLE IF NOT EXISTS image_senders (
    address TEXT PRIMARY KEY,
    added_at INTEGER NOT NULL
  );
`;

function chmodIfExists(file, mode) {
  try { fs.chmodSync(file, mode); } catch (err) { if (err.code !== 'ENOENT') throw err; }
}

/**
 * @param {string} dir  local data directory (created 700 if missing)
 */
/** Machines that send mail nobody answers: never offered as someone to write to. */
const AUTOMATED = /no-?reply|do-?not-?reply|bounce|mailer-daemon|postmaster/i;
/** True for an address a person could be written to at: one @, something on both sides, not a machine's. */
export function isPersonAddress(address) {
  const a = String(address || '').trim();
  return a.length <= 254 && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(a) && !AUTOMATED.test(a);
}

export function openMirrorStore(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const file = path.join(dir, 'mirror.db');
  const db = new DatabaseSync(file);
  for (const f of [file, `${file}-wal`, `${file}-shm`]) chmodIfExists(f, 0o600);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  // Columns added after the first release (READING_SPEC R2). A mirror made
  // before them keeps its rows; they are filled in from the raw files already
  // on disk (rowsToIndex / setMeta), never by downloading a letter again.
  const have = new Set(db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name));
  for (const [name, type] of [
    ['message_id', "TEXT NOT NULL DEFAULT ''"], ['thread_id', 'TEXT'], ['cc_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['has_attachments', 'INTEGER NOT NULL DEFAULT 0'], ['indexed_v', 'INTEGER NOT NULL DEFAULT 0'],
  ]) if (!have.has(name)) db.exec(`ALTER TABLE messages ADD COLUMN ${name} ${type}`);
  db.exec('CREATE INDEX IF NOT EXISTS messages_thread ON messages (thread_id)');
  for (const f of [file, `${file}-wal`, `${file}-shm`]) chmodIfExists(f, 0o600);

  const emlDir = path.join(dir, 'eml');

  const q = {
    folder: db.prepare('SELECT path, uidvalidity, last_uid AS lastUid FROM folders WHERE path = ?'),
    putFolder: db.prepare(`INSERT INTO folders (path, uidvalidity, last_uid) VALUES (?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET uidvalidity = excluded.uidvalidity, last_uid = excluded.last_uid`),
    setLast: db.prepare('UPDATE folders SET last_uid = ? WHERE path = ? AND last_uid < ?'),
    idsOf: db.prepare('SELECT id FROM messages WHERE folder = ?'),
    delFts: db.prepare('DELETE FROM msg_fts WHERE rowid = ?'),
    delFolderMsgs: db.prepare('DELETE FROM messages WHERE folder = ?'),
    find: db.prepare('SELECT id FROM messages WHERE folder = ? AND uid = ?'),
    insert: db.prepare(`INSERT INTO messages (folder, uid, subject, from_name, from_addr, to_json, date, seen, flagged, size, sha256)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    update: db.prepare(`UPDATE messages SET subject = ?, from_name = ?, from_addr = ?, to_json = ?, date = ?, seen = ?, flagged = ?, size = ?, sha256 = ?
      WHERE id = ?`),
    insFts: db.prepare('INSERT INTO msg_fts (rowid, sender, subject, body) VALUES (?, ?, ?, ?)'),
    flags: db.prepare('UPDATE messages SET seen = ?, flagged = ? WHERE folder = ? AND uid = ?'),
    uids: db.prepare('SELECT uid, id FROM messages WHERE folder = ?'),
    delOne: db.prepare('DELETE FROM messages WHERE id = ?'),
    count: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE folder = ?'),
    newest: db.prepare('SELECT uid FROM messages WHERE folder = ? ORDER BY uid DESC LIMIT ?'),
    page: db.prepare('SELECT * FROM messages WHERE folder = ? ORDER BY uid DESC LIMIT ? OFFSET ?'),
    one: db.prepare('SELECT * FROM messages WHERE folder = ? AND uid = ?'),
    setSeen: db.prepare('UPDATE messages SET seen = ? WHERE folder = ? AND uid = ?'),
    setFlagged: db.prepare('UPDATE messages SET flagged = ? WHERE folder = ? AND uid = ?'),
    rekey: db.prepare('UPDATE messages SET folder = ?, uid = ? WHERE id = ?'),
    unseen: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE folder = ? AND seen = 0'),
    metaAll: db.prepare('SELECT path, name, special_use AS specialUse, messages, unseen FROM folder_meta'),
    metaClear: db.prepare('DELETE FROM folder_meta'),
    metaPut: db.prepare('INSERT INTO folder_meta (path, name, special_use, messages, unseen) VALUES (?, ?, ?, ?, ?)'),
    delRefs: db.prepare('DELETE FROM msg_refs WHERE msg_id = ?'),
    insRef: db.prepare('INSERT INTO msg_refs (msg_id, ref) VALUES (?, ?)'),
    tiedThreads: db.prepare('SELECT DISTINCT m.thread_id AS t FROM msg_refs r JOIN messages m ON m.id = r.msg_id WHERE r.ref = ? AND m.id <> ? AND m.thread_id IS NOT NULL'),
    mergeThread: db.prepare('UPDATE messages SET thread_id = ? WHERE thread_id = ?'),
    setMeta: db.prepare('UPDATE messages SET message_id = ?, cc_json = ?, has_attachments = ?, thread_id = ?, indexed_v = ? WHERE id = ?'),
    toIndex: db.prepare('SELECT id, folder, uid, sha256 FROM messages WHERE indexed_v < ? ORDER BY id DESC LIMIT ?'),
    toIndexCount: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE indexed_v < ?'),
    setBody: db.prepare('UPDATE msg_fts SET body = ? WHERE rowid = ?'),
    snippetOf: db.prepare('SELECT substr(body, 1, 600) AS body FROM msg_fts WHERE rowid = ?'),
    threadCount: db.prepare('SELECT COUNT(DISTINCT thread_id) AS n FROM messages WHERE folder = ?'),
    threadPage: db.prepare('SELECT thread_id AS t, MAX(uid) AS top FROM messages WHERE folder = ? GROUP BY thread_id ORDER BY top DESC LIMIT ? OFFSET ?'),
    threadRows: db.prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY date, uid'),
    usePaths: db.prepare('SELECT path, special_use AS specialUse FROM folder_meta'),
    imgSenders: db.prepare('SELECT address, added_at AS addedAt FROM image_senders ORDER BY address'),
    imgSenderHas: db.prepare('SELECT 1 AS x FROM image_senders WHERE address = ?'),
    imgSenderAdd: db.prepare('INSERT INTO image_senders (address, added_at) VALUES (?, ?) ON CONFLICT(address) DO NOTHING'),
    imgSenderDel: db.prepare('DELETE FROM image_senders WHERE address = ?'),
  };

  const senderKey = (a) => String(a || '').trim().toLowerCase();
  db.exec(`CREATE TABLE IF NOT EXISTS correspondents (address TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '',
    sent INTEGER NOT NULL DEFAULT 0, received INTEGER NOT NULL DEFAULT 0, last_seen TEXT)`);

  const tx = (fn) => {
    db.exec('BEGIN');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };

  const row = (r) => ({
    folder: r.folder,
    uid: r.uid,
    subject: r.subject,
    from: [{ name: r.from_name, address: r.from_addr }],
    to: JSON.parse(r.to_json || '[]'),
    date: r.date,
    seen: !!r.seen,
    flagged: !!r.flagged,
    size: r.size,
    cc: JSON.parse(r.cc_json || '[]'),
    hasAttachments: !!r.has_attachments,
    threadId: r.thread_id || null,
  });

  /**
   * Tie row `id` to its conversation (call inside a transaction). Its keys are
   * its own Message-ID and every one it answers or refers to. It joins the
   * conversation of any other letter that shares a key; when that ties two
   * conversations together they become one. With no tie it starts its own.
   * By headers only, never by subject.
   */
  const link = (id, meta) => {
    const own = cleanId(meta?.messageId);
    const keys = [...new Set([own, cleanId(meta?.inReplyTo), ...(Array.isArray(meta?.references) ? meta.references : []).slice(-REFS_MAX).map(cleanId)].filter(Boolean))];
    q.delRefs.run(id);
    for (const k of keys) q.insRef.run(id, k);
    const tied = new Set();
    for (const k of keys) for (const r of q.tiedThreads.all(k, id)) tied.add(r.t);
    const all = [...tied].sort();
    const thread = all[0] || (own ? `m:${own}` : `x:${id}`);
    for (const other of all.slice(1)) q.mergeThread.run(thread, other);
    q.setMeta.run(own, JSON.stringify(meta?.cc || []), meta?.hasAttachments ? 1 : 0, thread, INDEX_VERSION, id);
    return thread;
  };

  /** The folders a conversation is gathered from when looked at from `folderPath`. */
  const scopeOf = (folderPath) => {
    const paths = new Set([folderPath]);
    for (const f of q.usePaths.all()) {
      if (String(f.path).toUpperCase() === 'INBOX' || THREAD_USES.includes(f.specialUse)) paths.add(f.path);
    }
    return paths;
  };

  /** A conversation's letters as seen from `folderPath`, oldest first; a letter held twice (in two folders) shows once, the copy here winning. */
  const lettersOf = (threadId, folderPath, scope) => {
    const out = [];
    const at = new Map(); // Message-ID → index in out
    for (const r of q.threadRows.all(threadId)) {
      if (!scope.has(r.folder)) continue;
      const key = r.message_id || `x:${r.id}`;
      const letter = { ...row(r), snippet: snippetOf(q.snippetOf.get(r.id)?.body) };
      if (!at.has(key)) { at.set(key, out.length); out.push(letter); }
      else if (r.folder === folderPath && out[at.get(key)].folder !== folderPath) out[at.get(key)] = letter;
    }
    return out;
  };

  return {
    file,

    getFolder(folderPath) {
      return q.folder.get(folderPath) || null;
    },

    /**
     * Record the folder's UIDVALIDITY. A changed value means every UID we hold
     * for the folder now points at nothing (or at a different message), so the
     * folder's rows are dropped and the sync starts from UID 0. Returns
     * { reset: true } when that happened, { reset: false } otherwise.
     */
    syncFolderState(folderPath, uidvalidity) {
      const v = Number(uidvalidity);
      if (!Number.isSafeInteger(v) || v <= 0) throw new TypeError('uidvalidity must be a positive integer');
      const cur = q.folder.get(folderPath);
      if (cur && cur.uidvalidity === v) return { reset: false };
      tx(() => {
        for (const { id } of q.idsOf.all(folderPath)) q.delFts.run(id);
        q.delFolderMsgs.run(folderPath);
        q.putFolder.run(folderPath, v, 0);
      });
      return { reset: !!cur };
    },

    /** Insert or replace one message and its search text. */
    upsert(folderPath, m) {
      const uid = Number(m.uid);
      if (!Number.isSafeInteger(uid) || uid <= 0) throw new TypeError('uid must be a positive integer');
      if (!q.folder.get(folderPath)) throw new Error(`folder not initialised: ${folderPath}`);
      const from = (m.from && m.from[0]) || {};
      const vals = [
        String(m.subject || ''), String(from.name || ''), String(from.address || ''),
        JSON.stringify(m.to || []), m.date || null, m.seen ? 1 : 0, m.flagged ? 1 : 0,
        Number(m.size) || 0, m.sha256 && SHA_RE.test(m.sha256) ? m.sha256 : null,
      ];
      const sender = `${from.name || ''} ${from.address || ''}`.trim();
      tx(() => {
        const hit = q.find.get(folderPath, uid);
        let id;
        if (hit) {
          id = hit.id;
          q.update.run(...vals, id);
          q.delFts.run(id);
        } else {
          id = Number(q.insert.run(folderPath, uid, ...vals).lastInsertRowid);
        }
        q.insFts.run(id, sender, vals[0], String(m.bodyText || ''));
        q.setLast.run(uid, folderPath, uid);
        // `meta`: the letter's reply headers (threads.js metaOf). Without it
        // the row waits to be indexed from its raw file (rowsToIndex).
        if (m.meta) link(id, m.meta);
      });
    },

    // ── conversations (READING_SPEC R2) ──

    /** Rows not yet indexed at this version, newest first: [{ id, folder, uid, sha256 }]. */
    rowsToIndex(limit = 50) {
      return q.toIndex.all(INDEX_VERSION, Math.max(1, Number(limit) || 50));
    },
    /** How many rows still wait. 0 = conversations can be shown. */
    unindexedCount() {
      return q.toIndexCount.get(INDEX_VERSION).n;
    },
    /** Index one waiting row from what its raw file says. A row with no raw file is given empty headers, so it never waits forever. */
    setMeta(id, meta, text) {
      return tx(() => {
        if (typeof text === 'string') q.setBody.run(text, Number(id));
        return link(Number(id), meta || {});
      });
    },

    /**
     * One page of a folder as conversations, the one with the newest letter
     * here first. Each: { id, count, uids (its letters in this folder, for an
     * action), people, subject, date, snippet, unread, flagged, hasAttachments,
     * top (its newest UID here) }.
     */
    listThreads(folderPath, { page = 1, pageSize = 50 } = {}) {
      const size = Math.min(Math.max(1, Number(pageSize) || 50), 100);
      const p = Math.max(1, Math.floor(Number(page)) || 1);
      const scope = scopeOf(folderPath);
      const total = q.threadCount.get(folderPath).n;
      const threads = q.threadPage.all(folderPath, size, (p - 1) * size).map(({ t, top }) => {
        const letters = lettersOf(t, folderPath, scope);
        const newest = letters[letters.length - 1] || {};
        const people = [];
        for (const l of letters) {
          const who = l.from?.[0] || {};
          if (who.address && !people.some((x) => x.address.toLowerCase() === who.address.toLowerCase())) people.push({ name: who.name || '', address: who.address });
        }
        return {
          id: t,
          top,
          count: letters.length,
          uids: letters.filter((l) => l.folder === folderPath).map((l) => l.uid),
          people,
          to: newest.to || [],
          subject: newest.subject || '',
          date: newest.date || null,
          snippet: newest.snippet || '',
          unread: letters.some((l) => !l.seen),
          flagged: letters.some((l) => l.flagged),
          hasAttachments: letters.some((l) => l.hasAttachments),
        };
      });
      return { total, page: p, pageSize: size, threads };
    },

    /** One conversation as seen from `folderPath`: its letters oldest first, each with the UIDVALIDITY of the folder it is in. null when none of it is in view. */
    getThread(threadId, folderPath) {
      const letters = lettersOf(String(threadId), folderPath, scopeOf(folderPath));
      if (letters.length === 0) return null;
      const validity = new Map();
      const v = (f) => { if (!validity.has(f)) validity.set(f, String(q.folder.get(f)?.uidvalidity || '') || null); return validity.get(f); };
      return { id: String(threadId), messages: letters.map((l) => ({ ...l, uidValidity: v(l.folder) })) };
    },

    setFlags(folderPath, uid, { seen, flagged }) {
      q.flags.run(seen ? 1 : 0, flagged ? 1 : 0, folderPath, Number(uid));
    },

    /** Drop rows whose UID the server no longer has. Returns how many went. */
    pruneMissing(folderPath, presentUids) {
      const keep = new Set([...presentUids].map(Number));
      let gone = 0;
      tx(() => {
        for (const { uid, id } of q.uids.all(folderPath)) {
          if (keep.has(uid)) continue;
          q.delFts.run(id);
          q.delOne.run(id);
          gone += 1;
        }
      });
      return gone;
    },

    /** UIDs already held for the folder (a Set). */
    knownUids(folderPath) {
      return new Set(q.uids.all(folderPath).map((r) => r.uid));
    },

    /** The newest `n` UIDs held for the folder, highest first. */
    newestUids(folderPath, n) {
      return q.newest.all(folderPath, Math.max(0, Number(n) || 0)).map((r) => r.uid);
    },

    countFolder(folderPath) {
      return q.count.get(folderPath).n;
    },

    /**
     * Full-text search. `match` must already be a safe FTS5 expression (see
     * ftsQuery.js); a null match returns nothing. Newest first.
     */
    search(match, { folder = null, folders = null, limit = SEARCH_LIMIT, offset = 0 } = {}) {
      if (!match) return { total: 0, truncated: false, messages: [] };
      const lim = Math.min(Math.max(1, Number(limit) || SEARCH_LIMIT), SEARCH_LIMIT);
      const off = Math.max(0, Math.floor(Number(offset)) || 0);
      // `folders`: several folders at once (READING_SPEC R4, "all mail"). An empty list finds nothing.
      const many = Array.isArray(folders) ? folders.map(String) : null;
      if (many && many.length === 0) return { total: 0, truncated: false, messages: [] };
      const where = many ? `msg_fts MATCH ? AND m.folder IN (${many.map(() => '?').join(',')})`
        : folder ? 'msg_fts MATCH ? AND m.folder = ?' : 'msg_fts MATCH ?';
      const args = many ? [match, ...many] : folder ? [match, folder] : [match];
      const total = db.prepare(`SELECT COUNT(*) AS n FROM msg_fts JOIN messages m ON m.id = msg_fts.rowid WHERE ${where}`).get(...args).n;
      const rows = db.prepare(`SELECT m.* FROM msg_fts JOIN messages m ON m.id = msg_fts.rowid WHERE ${where}
        ORDER BY m.date DESC, m.uid DESC, m.id DESC LIMIT ? OFFSET ?`).all(...args, lim, off);
      return { total, truncated: total > off + rows.length, messages: rows.map(row) };
    },

    /**
     * The folders "all mail" means when searched from `folderPath`: Inbox,
     * Archive, Sent and Drafts. From Spam or Trash it is that folder alone,
     * and neither is ever part of anyone else's search.
     */
    // ── people to offer while an address is typed (READING_SPEC R3) ──

    /**
     * Rebuild the `correspondents` table from the mirror: who you wrote to (To
     * and Cc of Sent) and who wrote to you (From in Inbox and Archive). Never
     * from Spam, Trash or any other folder; automated senders are left out.
     * Everything in it comes from `messages`, so a wipe loses nothing.
     * @returns {number} how many people it holds
     */
    rebuildCorrespondents() {
      const meta = q.usePaths.all();
      const paths = (uses, inbox = false) => meta.filter((f) => uses.includes(f.specialUse) || (inbox && String(f.path).toUpperCase() === 'INBOX')).map((f) => f.path);
      const marks = (list) => list.map(() => '?').join(',');
      const people = new Map();
      const note = (address, name, kind, date) => {
        const key = senderKey(address);
        if (!isPersonAddress(key)) return;
        const p = people.get(key) || { address: key, name: '', named: '', sent: 0, received: 0, last: '' };
        p[kind] += 1;
        const when = date || '';
        if (when > p.last) p.last = when;
        // The name as it was most recently written.
        const shown = String(name || '').trim().slice(0, 200);
        if (shown && shown.toLowerCase() !== key && when >= p.named) { p.name = shown; p.named = when; }
        people.set(key, p);
      };
      const list = (json) => { try { const v = JSON.parse(json || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
      const sentIn = paths(['\\Sent']);
      if (sentIn.length) {
        for (const r of db.prepare(`SELECT to_json, cc_json, date FROM messages WHERE folder IN (${marks(sentIn)})`).all(...sentIn)) {
          for (const a of [...list(r.to_json), ...list(r.cc_json)]) note(a?.address, a?.name, 'sent', r.date);
        }
      }
      const gotIn = paths(['\\Inbox', '\\Archive'], true);
      if (gotIn.length) {
        for (const r of db.prepare(`SELECT from_addr, from_name, date FROM messages WHERE folder IN (${marks(gotIn)})`).all(...gotIn)) note(r.from_addr, r.from_name, 'received', r.date);
      }
      tx(() => {
        db.exec('DELETE FROM correspondents');
        const add = db.prepare('INSERT INTO correspondents (address, name, sent, received, last_seen) VALUES (?, ?, ?, ?, ?)');
        for (const p of people.values()) add.run(p.address, p.name, p.sent, p.received, p.last || null);
      });
      return people.size;
    },

    /**
     * People whose name or address has a word starting with `text`, best
     * first: those you have written to (often and lately), then those who
     * wrote to you. At most `limit` (8).
     */
    correspondents(text, { limit = 8, now = Date.now() } = {}) {
      const want = String(text || '').trim().toLowerCase().slice(0, 100);
      if (!want) return [];
      const lim = Math.min(Math.max(1, Number(limit) || 8), 8);
      const starts = (words) => words.some((w) => w.startsWith(want));
      const hit = (p) => p.address.startsWith(want) || starts(p.address.split(/[@._+-]+/)) || starts(p.name.toLowerCase().split(/[^\p{L}\p{N}]+/u)) || p.name.toLowerCase().startsWith(want);
      // How often, worn down by how long ago: a count halves in weight every 180 days.
      const weight = (count, last) => {
        const age = last ? Math.max(0, (now - Date.parse(last)) / 86400000) : 3650;
        return count * 0.5 ** ((Number.isFinite(age) ? age : 3650) / 180);
      };
      return db.prepare('SELECT address, name, sent, received, last_seen AS last FROM correspondents').all()
        .filter(hit)
        .map((p) => ({ p, wrote: p.sent > 0 ? 1 : 0, score: weight(p.sent > 0 ? p.sent : p.received, p.last) }))
        .sort((x, y) => y.wrote - x.wrote || y.score - x.score || x.p.address.localeCompare(y.p.address))
        .slice(0, lim)
        .map(({ p }) => ({ name: p.name, address: p.address }));
    },

    searchScope(folderPath) {
      const meta = q.usePaths.all();
      const use = meta.find((f) => f.path === folderPath)?.specialUse;
      if (use === '\\Junk' || use === '\\Trash') return [folderPath];
      const all = meta.filter((f) => String(f.path).toUpperCase() === 'INBOX' || ['\\Inbox', '\\Archive', '\\Sent', '\\Drafts'].includes(f.specialUse)).map((f) => f.path);
      return all.length ? all : [folderPath];
    },

    /**
     * The first words of the letters with these UIDs, for list previews: a
     * Map of uid → { subject, snippet }. One local read by row id, no mail
     * server involved. UIDs the mirror does not hold are simply absent. The
     * subject comes back so the caller can check the row is the same letter.
     */
    snippets(folderPath, uids) {
      const out = new Map();
      const want = [...new Set((uids || []).map(Number).filter((u) => Number.isSafeInteger(u) && u > 0))].slice(0, SNIPPET_ROWS_MAX);
      if (want.length === 0) return out;
      const rows = db.prepare(`SELECT m.uid AS uid, m.subject AS subject, substr(f.body, 1, 600) AS body
        FROM messages m JOIN msg_fts f ON f.rowid = m.id
        WHERE m.folder = ? AND m.uid IN (${want.map(() => '?').join(',')})`).all(folderPath, ...want);
      for (const r of rows) out.set(r.uid, { subject: r.subject, snippet: snippetOf(r.body) });
      return out;
    },

    // ── reading lists and letters from the mirror (READING_SPEC R1) ──

    /** One page of a folder, newest UID first: the shape mailbox.listMessages answers. */
    listFolder(folderPath, { page = 1, pageSize = 50 } = {}) {
      const size = Math.min(Math.max(1, Number(pageSize) || 50), 100);
      const p = Math.max(1, Math.floor(Number(page)) || 1);
      const total = q.count.get(folderPath).n;
      return { total, page: p, pageSize: size, messages: q.page.all(folderPath, size, (p - 1) * size).map(row) };
    },

    /** One row with the hash of its raw file, or null. */
    getMessage(folderPath, uid) {
      const r = q.one.get(folderPath, Number(uid));
      return r ? { ...row(r), sha256: r.sha256 || null } : null;
    },

    /** The app's own write, shown at once; the next sync confirms it from the server. */
    markSeen(folderPath, uids, seen) {
      tx(() => { for (const uid of uids) q.setSeen.run(seen ? 1 : 0, folderPath, Number(uid)); });
    },
    markFlagged(folderPath, uids, flagged) {
      tx(() => { for (const uid of uids) q.setFlagged.run(flagged ? 1 : 0, folderPath, Number(uid)); });
    },

    /**
     * The app moved these letters. Where the mail server named a letter's new
     * UID (`uidMap`) and the target folder is mirrored, the row goes with it;
     * otherwise the row just leaves the source and the next sync finds it.
     */
    moveRows(fromPath, uids, toPath, uidMap = null) {
      const target = toPath ? q.folder.get(toPath) : null;
      tx(() => {
        for (const raw of uids) {
          const uid = Number(raw);
          const hit = q.find.get(fromPath, uid);
          if (!hit) continue;
          const to = Number(uidMap?.[uid]);
          if (target && Number.isSafeInteger(to) && to > 0) {
            const taken = q.find.get(toPath, to);
            if (taken) { q.delFts.run(taken.id); q.delOne.run(taken.id); }
            q.rekey.run(toPath, to, hit.id);
            q.setLast.run(to, toPath, to);
          } else {
            q.delFts.run(hit.id);
            q.delOne.run(hit.id);
          }
        }
      });
    },

    /** Replace what is known of the server's folder list (called by each sync). */
    setFolderMeta(list) {
      tx(() => {
        q.metaClear.run();
        for (const f of list || []) {
          if (!f?.path) continue;
          const n = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
          q.metaPut.run(String(f.path), String(f.name || ''), f.specialUse || null, n(f.messages), n(f.unseen));
        }
      });
    },

    /** A folder the app has just made, listed before the next sync sees it. A folder already known is left as it is. */
    addFolderMeta(folderPath, name) {
      if (!folderPath || q.metaAll.all().some((f) => f.path === folderPath)) return;
      q.metaPut.run(String(folderPath), String(name || folderPath), null, 0, 0);
    },

    /**
     * The folder list as the last sync saw it. A mirrored folder's counts are
     * counted from its rows (so the app's own writes show at once); any other
     * folder keeps the numbers the server gave. [] before the first sync.
     */
    folderList() {
      return q.metaAll.all().map((f) => {
        const mirrored = Boolean(q.folder.get(f.path));
        return {
          path: f.path,
          name: f.name,
          specialUse: f.specialUse || null,
          messages: mirrored ? q.count.get(f.path).n : f.messages,
          unseen: mirrored ? q.unseen.get(f.path).n : f.unseen,
        };
      });
    },

    /** Keep a raw message by content hash; returns the hash. Mode 600. */
    putRaw(buffer) {
      const sha = crypto.createHash('sha256').update(buffer).digest('hex');
      const sub = path.join(emlDir, sha.slice(0, 2));
      fs.mkdirSync(emlDir, { recursive: true, mode: 0o700 });
      fs.chmodSync(emlDir, 0o700);
      fs.mkdirSync(sub, { recursive: true, mode: 0o700 });
      fs.chmodSync(sub, 0o700);
      const dest = path.join(sub, `${sha}.eml`);
      if (!fs.existsSync(dest)) {
        const tmp = `${dest}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, buffer, { mode: 0o600 });
        fs.chmodSync(tmp, 0o600); // whatever the process umask is
        fs.renameSync(tmp, dest);
      }
      return sha;
    },

    getRaw(sha) {
      if (!SHA_RE.test(String(sha))) return null;
      try { return fs.readFileSync(path.join(emlDir, sha.slice(0, 2), `${sha}.eml`)); } catch { return null; }
    },

    // ── senders whose remote images load without asking (lowercased address) ──
    listImageSenders() {
      return q.imgSenders.all().map((r) => ({ address: r.address, addedAt: new Date(r.addedAt).toISOString() }));
    },
    hasImageSender(address) {
      const k = senderKey(address);
      return Boolean(k) && Boolean(q.imgSenderHas.get(k));
    },
    addImageSender(address, at = Date.now()) {
      const k = senderKey(address);
      if (!k) throw new TypeError('address required');
      q.imgSenderAdd.run(k, at);
      return k;
    },
    /** Returns true when a row was removed. */
    removeImageSender(address) {
      return q.imgSenderDel.run(senderKey(address)).changes > 0;
    },

    close() {
      db.close();
    },
  };
}
