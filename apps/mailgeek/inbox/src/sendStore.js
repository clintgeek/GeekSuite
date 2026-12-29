// Send state (SENDING_SPEC §4, §5, §7): $DATA_DIR/send/send.db (600, WAL) and
// outbox/ (700, files 600). Independent of mirror/: wiping the mirror changes
// nothing here, so the rate counts and the double-tap guard survive it.
//
// State machine:
//   claimed → sending → accepted → done | copy_pending (→ done)
//                     → failed
//   (process dies in sending) → uncertain on boot, NEVER resent.
//   (process dies in claimed) → failed on boot; it never reached SMTP.
//
// Drafts (DRAFTS_SPEC §7) add a draft_id column and the draft_tombstones
// table: which drafts were sent or discarded, so a late save cannot bring one
// back.
//
// Signatures (DAILY_USE_SPEC D5) are kept here too, one per sending identity.
//
// Apart from the signatures (the person's own text, under their own address),
// nothing here stores a subject, a body, a full address or a file name.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { UUID_RE } from './sendConfig.js';

export const LIMITS = Object.freeze({ perHour: 20, perDay: 100 });
const HOUR = 3600_000;
const DAY = 24 * HOUR;
export const KEEP_MS = 30 * DAY;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS sends (
    client_id TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    identity_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    recipient_count INTEGER NOT NULL DEFAULT 0,
    recipient_domains TEXT NOT NULL DEFAULT '[]',
    message_id TEXT,
    smtp_code INTEGER,
    append_result TEXT,
    copy_attempts INTEGER NOT NULL DEFAULT 0,
    next_retry_at INTEGER,
    gave_up INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS sends_created ON sends (created_at);
  CREATE INDEX IF NOT EXISTS sends_state ON sends (state);
  CREATE TABLE IF NOT EXISTS send_log (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    client_id TEXT NOT NULL,
    identity_id TEXT NOT NULL,
    state TEXT NOT NULL,
    recipient_count INTEGER NOT NULL,
    recipient_domains TEXT NOT NULL,
    smtp_code INTEGER,
    message_id TEXT,
    append_result TEXT
  );
  CREATE INDEX IF NOT EXISTS send_log_at ON send_log (at);
  CREATE TABLE IF NOT EXISTS draft_tombstones (
    draft_id TEXT PRIMARY KEY,
    reason TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS signatures (
    address TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
`;

// Added to `sends` after it first shipped (DRAFTS_SPEC §7). draft_id is why
// the background copy job can remove a draft; the other two name a foreign
// draft sent untouched ([N2]): a UID and a Message-ID, never content.
const SENDS_ADDED = Object.freeze({ draft_id: 'TEXT', replaces_uid: 'INTEGER', replaces_message_id: 'TEXT' });

function chmodIfExists(file, mode) {
  try { fs.chmodSync(file, mode); } catch (err) { if (err.code !== 'ENOENT') throw err; }
}

function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
}

/**
 * @param {string} dir  $DATA_DIR/send (created 700 if missing)
 * @param {{ now?: () => number }} [deps]
 */
export function openSendStore(dir, deps = {}) {
  const now = deps.now || Date.now;
  privateDir(dir);
  const outboxDir = path.join(dir, 'outbox');
  privateDir(outboxDir);
  const file = path.join(dir, 'send.db');
  const dbFiles = [file, `${file}-wal`, `${file}-shm`];
  const db = new DatabaseSync(file);
  for (const f of dbFiles) chmodIfExists(f, 0o600);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  const have = new Set(db.prepare('PRAGMA table_info(sends)').all().map((c) => c.name));
  for (const [col, type] of Object.entries(SENDS_ADDED)) if (!have.has(col)) db.exec(`ALTER TABLE sends ADD COLUMN ${col} ${type}`);
  for (const f of dbFiles) chmodIfExists(f, 0o600);

  const q = {
    get: db.prepare('SELECT * FROM sends WHERE client_id = ?'),
    countSince: db.prepare('SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM sends WHERE created_at > ?'),
    insert: db.prepare(`INSERT INTO sends (client_id, state, identity_id, created_at, updated_at, recipient_count, recipient_domains,
      draft_id, replaces_uid, replaces_message_id)
      VALUES (?, 'claimed', ?, ?, ?, ?, ?, ?, ?, ?)`),
    tombGet: db.prepare('SELECT * FROM draft_tombstones WHERE draft_id = ?'),
    tombPut: db.prepare(`INSERT INTO draft_tombstones (draft_id, reason, at) VALUES (?, ?, ?)
      ON CONFLICT(draft_id) DO UPDATE SET reason = excluded.reason, at = excluded.at`),
    tombDel: db.prepare('DELETE FROM draft_tombstones WHERE draft_id = ? AND reason = ?'),
    // A failed send frees its draft, unless another send of that draft may be out.
    tombFree: db.prepare(`DELETE FROM draft_tombstones WHERE reason = 'sent'
      AND draft_id = (SELECT draft_id FROM sends WHERE client_id = ?1)
      AND NOT EXISTS (SELECT 1 FROM sends o WHERE o.draft_id = draft_tombstones.draft_id AND o.client_id != ?1 AND o.state != 'failed')`),
    tombPrune: db.prepare('DELETE FROM draft_tombstones WHERE at < ?'),
    setState: db.prepare('UPDATE sends SET state = ?, updated_at = ? WHERE client_id = ? AND state = ?'),
    accepted: db.prepare(`UPDATE sends SET state = 'accepted', updated_at = ?, message_id = ?, smtp_code = ?
      WHERE client_id = ? AND state = 'sending'`),
    failed: db.prepare(`UPDATE sends SET state = 'failed', updated_at = ?, smtp_code = ?
      WHERE client_id = ? AND state = 'sending'`),
    uncertain: db.prepare(`UPDATE sends SET state = 'uncertain', updated_at = ?, smtp_code = ?
      WHERE client_id = ? AND state = 'sending'`),
    done: db.prepare(`UPDATE sends SET state = 'done', updated_at = ?, append_result = ?, next_retry_at = NULL
      WHERE client_id = ? AND state IN ('accepted', 'copy_pending')`),
    copyPending: db.prepare(`UPDATE sends SET state = 'copy_pending', updated_at = ?, append_result = 'failed', next_retry_at = ?
      WHERE client_id = ? AND state = 'accepted'`),
    retried: db.prepare(`UPDATE sends SET updated_at = ?, copy_attempts = copy_attempts + 1, next_retry_at = ?, gave_up = ?
      WHERE client_id = ? AND state = 'copy_pending'`),
    due: db.prepare(`SELECT * FROM sends WHERE state = 'copy_pending' AND gave_up = 0 AND next_retry_at IS NOT NULL
      AND next_retry_at <= ? ORDER BY next_retry_at LIMIT 20`),
    bootSending: db.prepare(`UPDATE sends SET state = 'uncertain', updated_at = ? WHERE state = 'sending'`),
    bootClaimed: db.prepare(`UPDATE sends SET state = 'failed', updated_at = ? WHERE state = 'claimed'`),
    bootAccepted: db.prepare(`UPDATE sends SET state = 'copy_pending', updated_at = ?, append_result = 'lost', gave_up = 1, next_retry_at = NULL
      WHERE state = 'accepted'`),
    recent: db.prepare(`SELECT * FROM sends WHERE state != 'done' ORDER BY created_at DESC LIMIT 50`),
    prune: db.prepare(`DELETE FROM sends WHERE created_at < ? AND state IN ('done', 'failed', 'uncertain')`),
    sigGet: db.prepare('SELECT text FROM signatures WHERE address = ?'),
    sigPut: db.prepare(`INSERT INTO signatures (address, text, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(address) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`),
    pruneLog: db.prepare('DELETE FROM send_log WHERE at < ?'),
    log: db.prepare(`INSERT INTO send_log (at, client_id, identity_id, state, recipient_count, recipient_domains, smtp_code, message_id, append_result)
      SELECT ?, client_id, identity_id, state, recipient_count, recipient_domains, smtp_code, message_id, append_result
      FROM sends WHERE client_id = ?`),
  };

  /** One write transaction; IMMEDIATE takes the write lock at BEGIN, so two processes can't both pass the checks. */
  const immediate = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };

  const view = (r) => r && ({
    clientId: r.client_id,
    state: r.state,
    identityId: r.identity_id,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
    recipientCount: r.recipient_count,
    messageId: r.message_id || null,
    smtpCode: r.smtp_code ?? null,
    appendResult: r.append_result || null,
    copyAttempts: r.copy_attempts,
    copyGaveUp: !!r.gave_up,
    draftId: r.draft_id || null,
    replacesUid: r.replaces_uid ?? null,
    replacesMessageId: r.replaces_message_id || null,
  });

  const logRow = (clientId) => q.log.run(now(), clientId);

  /** Move one row between states; logs the new state. Returns true if the row was in `from`. */
  const move = (stmt, clientId, ...args) => {
    const changed = Number(stmt.run(...args).changes) > 0;
    if (changed) logRow(clientId);
    return changed;
  };

  return {
    file,
    outboxDir,

    get(clientId) {
      return view(q.get.get(clientId)) || null;
    },

    /**
     * Claim `clientId` and one rate slot, atomically, before any SMTP work.
     * → { claimed: true } | { existing: view } | { limited: true, retryAfter: seconds }
     *
     * `draft` ({ draftId, replaces?, replacesMessageId? }) names the draft being
     * sent. Its tombstone is written IN THIS TRANSACTION, so from the moment
     * the send row exists every save of that draft is refused (DRAFTS_SPEC §7).
     */
    claim({ clientId, identityId, recipientCount, recipientDomains, draft = null }) {
      return immediate(() => {
        const hit = q.get.get(clientId);
        if (hit) return { existing: view(hit) };
        const t = now();
        const hour = q.countSince.get(t - HOUR);
        const day = q.countSince.get(t - DAY);
        if (hour.n >= LIMITS.perHour || day.n >= LIMITS.perDay) {
          const until = Math.max(
            hour.n >= LIMITS.perHour ? hour.oldest + HOUR : 0,
            day.n >= LIMITS.perDay ? day.oldest + DAY : 0,
          );
          return { limited: true, retryAfter: Math.max(1, Math.ceil((until - t) / 1000)) };
        }
        q.insert.run(clientId, identityId, t, t, recipientCount, JSON.stringify(recipientDomains || []),
          draft?.draftId ?? null, draft?.replaces ?? null, draft?.replacesMessageId ?? null);
        if (draft?.draftId) q.tombPut.run(draft.draftId, 'sent', t);
        logRow(clientId);
        return { claimed: true };
      });
    },

    /** Committed BEFORE the SMTP connection opens (§4 step 2). */
    markSending(clientId) {
      if (!move(q.setState, clientId, 'sending', now(), clientId, 'claimed')) throw new Error('send row not in claimed');
    },
    markAccepted(clientId, { messageId, smtpCode }) {
      move(q.accepted, clientId, now(), messageId, smtpCode ?? null, clientId);
    },
    /** Nothing went out, so the draft (if this send had one) may be edited and saved again. */
    markFailed(clientId, { smtpCode }) {
      immediate(() => {
        if (move(q.failed, clientId, now(), smtpCode ?? null, clientId)) q.tombFree.run(clientId);
      });
    },
    /** SMTP broke off without a reply: the mail may be out. Never resent. */
    markUncertain(clientId, { smtpCode }) {
      move(q.uncertain, clientId, now(), smtpCode ?? null, clientId);
    },
    markDone(clientId, appendResult = 'ok') {
      move(q.done, clientId, now(), appendResult, clientId);
    },
    markCopyPending(clientId, nextRetryAt) {
      move(q.copyPending, clientId, now(), nextRetryAt, clientId);
    },
    /** A background APPEND failed: count it and set the next try (null + gaveUp when out of time). */
    markRetry(clientId, { nextRetryAt, gaveUp = false }) {
      q.retried.run(now(), nextRetryAt, gaveUp ? 1 : 0, clientId);
    },
    /** copy_pending rows whose next try is due. */
    dueCopies() {
      return q.due.all(now()).map(view);
    },

    /**
     * On boot, before any route is served: `sending` → `uncertain` (the mail
     * may be out; never retried), `claimed` → `failed` (never reached SMTP).
     * `accepted` → `copy_pending` with append_result `lost`: SMTP took it,
     * but the process died before the Sent copy or the outbox file, so the
     * bytes are gone. Reported, never resent.
     */
    recoverOnBoot() {
      return immediate(() => {
        const t = now();
        const sending = db.prepare("SELECT client_id FROM sends WHERE state = 'sending'").all();
        const claimed = db.prepare("SELECT client_id FROM sends WHERE state = 'claimed'").all();
        const accepted = db.prepare("SELECT client_id FROM sends WHERE state = 'accepted'").all();
        q.bootSending.run(t);
        q.bootClaimed.run(t);
        q.bootAccepted.run(t);
        for (const r of claimed) q.tombFree.run(r.client_id); // never reached SMTP: the draft is free again
        for (const r of [...sending, ...claimed, ...accepted]) logRow(r.client_id);
        return { uncertain: sending.length, failed: claimed.length, copyLost: accepted.length };
      });
    },

    /** Rows Chef may need to see (not done), newest first. Metadata only. */
    recent() {
      return q.recent.all().map(view);
    },

    /** Usage in the current windows (for tests and the status line). */
    usage() {
      const t = now();
      return { hour: q.countSince.get(t - HOUR).n, day: q.countSince.get(t - DAY).n };
    },

    /** The send log, oldest first (tests read it; nothing secret is in it). */
    logRows() {
      return db.prepare('SELECT * FROM send_log ORDER BY id').all();
    },

    /** Rows and log older than 30 days. Copies still pending are kept. */
    prune() {
      const cut = now() - KEEP_MS;
      const tombstones = Number(q.tombPrune.run(cut).changes);
      return { sends: Number(q.prune.run(cut).changes), log: Number(q.pruneLog.run(cut).changes), tombstones };
    },

    // ── draft tombstones (DRAFTS_SPEC §7): a draft that was sent or discarded ──
    /** → { reason: 'sent' | 'discarded', at } or null. */
    tombstone(draftId) {
      const r = q.tombGet.get(draftId);
      return r ? { reason: r.reason, at: r.at } : null;
    },
    putTombstone(draftId, reason) {
      q.tombPut.run(draftId, reason, now());
    },
    /** Removes the tombstone only if it still has that reason. */
    removeTombstone(draftId, reason) {
      return Number(q.tombDel.run(draftId, reason).changes) > 0;
    },

    // ── signatures (DAILY_USE_SPEC D5), by identity address, letter case ignored ──
    /** The identity's signature, '' when it has none. */
    signature(address) {
      return q.sigGet.get(String(address).toLowerCase())?.text ?? '';
    },
    putSignature(address, text) {
      q.sigPut.run(String(address).toLowerCase(), text, now());
    },

    // ── outbox: the exact bytes sent, until the Sent copy lands ──
    outboxPath(clientId) {
      if (!UUID_RE.test(String(clientId))) throw new Error('bad clientId');
      return path.join(outboxDir, `${clientId}.eml`);
    },
    writeOutbox(clientId, raw) {
      const dest = this.outboxPath(clientId);
      privateDir(outboxDir);
      const tmp = `${dest}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, raw, { mode: 0o600 });
      fs.chmodSync(tmp, 0o600); // whatever the process umask is
      fs.renameSync(tmp, dest);
      return dest;
    },
    readOutbox(clientId) {
      try { return fs.readFileSync(this.outboxPath(clientId)); } catch { return null; }
    },
    removeOutbox(clientId) {
      try { fs.unlinkSync(this.outboxPath(clientId)); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    },

    close() {
      db.close();
    },
  };
}
