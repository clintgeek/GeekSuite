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
export function openMirrorStore(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const file = path.join(dir, 'mirror.db');
  const db = new DatabaseSync(file);
  for (const f of [file, `${file}-wal`, `${file}-shm`]) chmodIfExists(f, 0o600);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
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
    imgSenders: db.prepare('SELECT address, added_at AS addedAt FROM image_senders ORDER BY address'),
    imgSenderHas: db.prepare('SELECT 1 AS x FROM image_senders WHERE address = ?'),
    imgSenderAdd: db.prepare('INSERT INTO image_senders (address, added_at) VALUES (?, ?) ON CONFLICT(address) DO NOTHING'),
    imgSenderDel: db.prepare('DELETE FROM image_senders WHERE address = ?'),
  };

  const senderKey = (a) => String(a || '').trim().toLowerCase();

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
  });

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
      });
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
    search(match, { folder = null, limit = SEARCH_LIMIT } = {}) {
      if (!match) return { total: 0, truncated: false, messages: [] };
      const lim = Math.min(Math.max(1, Number(limit) || SEARCH_LIMIT), SEARCH_LIMIT);
      const where = folder ? 'msg_fts MATCH ? AND m.folder = ?' : 'msg_fts MATCH ?';
      const args = folder ? [match, folder] : [match];
      const total = db.prepare(`SELECT COUNT(*) AS n FROM msg_fts JOIN messages m ON m.id = msg_fts.rowid WHERE ${where}`).get(...args).n;
      const rows = db.prepare(`SELECT m.* FROM msg_fts JOIN messages m ON m.id = msg_fts.rowid WHERE ${where}
        ORDER BY m.date DESC, m.uid DESC LIMIT ?`).all(...args, lim);
      return { total, truncated: total > rows.length, messages: rows.map(row) };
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
