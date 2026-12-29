// Live IMAP access for the read-only inbox (slice 2). One ImapFlow client,
// connected on demand and reconnected after a drop; every call takes the
// mailbox lock so two requests never interleave on one connection.
// No local mirror yet (slice 3): each list/read goes to IONOS.

import { ImapFlow } from 'imapflow';

export const PAGE_SIZE_MAX = 100;
export const SEARCH_LIMIT = 100;
export const QUERY_MAX = 200;

/**
 * A search box's text, made safe for IMAP SEARCH: control characters gone,
 * whitespace collapsed, length capped. Returns '' when nothing is left.
 */
export function cleanQuery(raw) {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, QUERY_MAX);
}

const SPECIAL_ORDER = ['\\Inbox', '\\Flagged', '\\Drafts', '\\Sent', '\\Archive', '\\Junk', '\\Trash'];

export function sortFolders(folders) {
  const rank = (f) => {
    if (f.path.toUpperCase() === 'INBOX') return 0;
    const i = SPECIAL_ORDER.indexOf(f.specialUse);
    return i === -1 ? 100 : i + 1;
  };
  return [...folders].sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
}

/** A folder's UIDVALIDITY as plain digits, or null. */
function validityText(raw) {
  const text = raw === undefined || raw === null ? '' : String(raw);
  return /^[0-9]{1,10}$/.test(text) && text !== '0' ? text : null;
}

const addr = (list) => (list || []).map((a) => ({ name: a.name || '', address: a.address || '' }));

export function summarize(msg) {
  const env = msg.envelope || {};
  const flags = msg.flags instanceof Set ? msg.flags : new Set(msg.flags || []);
  return {
    uid: msg.uid,
    subject: env.subject || '',
    from: addr(env.from),
    to: addr(env.to),
    date: (env.date || msg.internalDate) ? new Date(env.date || msg.internalDate).toISOString() : null,
    seen: flags.has('\\Seen'),
    flagged: flags.has('\\Flagged'),
    size: msg.size || 0,
  };
}

/**
 * @param {{ host: string, port: number, secure: boolean, user: string, pass: string }} imap
 * @param {{ logger?: any, createClient?: (opts: object) => any }} [deps]
 */
export function createImapMailbox(imap, deps = {}) {
  const logger = deps.logger || console;
  const createClient = deps.createClient || ((opts) => new ImapFlow(opts));
  let client = null;
  let connecting = null;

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
      c.on('error', (err) => logger.warn?.({ err: { message: err?.message, code: err?.code } }, 'imap: connection error'));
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

  async function withMailbox(path, fn, { readOnly = true } = {}) {
    const c = await connection();
    const lock = await c.getMailboxLock(path, { readOnly });
    try {
      return await fn(c);
    } finally {
      lock.release();
    }
  }

  return {
    async listFolders() {
      const c = await connection();
      const list = await c.list({ statusQuery: { messages: true, unseen: true } });
      return sortFolders(
        list
          .filter((f) => !(f.flags instanceof Set ? f.flags : new Set(f.flags || [])).has('\\Noselect'))
          .map((f) => ({
            path: f.path,
            name: f.name,
            specialUse: f.specialUse || null,
            messages: f.status?.messages ?? null,
            unseen: f.status?.unseen ?? null,
          })),
      );
    },

    /** Newest first, by sequence number (IONOS has no SORT on every folder). */
    async listMessages(path, { page = 1, pageSize = 50 } = {}) {
      const size = Math.min(Math.max(1, Number(pageSize) || 50), PAGE_SIZE_MAX);
      const p = Math.max(1, Number(page) || 1);
      return withMailbox(path, async (c) => {
        const total = c.mailbox.exists || 0;
        // Which numbering these UIDs belong to: a write sends it back to be checked (READING_SPEC R1).
        const uidValidity = validityText(c.mailbox.uidValidity);
        if (total === 0) return { total: 0, page: p, pageSize: size, messages: [], uidValidity };
        const hi = total - (p - 1) * size;
        if (hi < 1) return { total, page: p, pageSize: size, messages: [], uidValidity };
        const lo = Math.max(1, hi - size + 1);
        const out = [];
        for await (const msg of c.fetch(`${lo}:${hi}`, { uid: true, envelope: true, flags: true, size: true, internalDate: true })) {
          out.push(summarize(msg));
        }
        out.sort((a, b) => b.uid - a.uid);
        return { total, page: p, pageSize: size, messages: out, uidValidity };
      });
    },

    /** Raw bytes of one message, or null when the UID is gone. Does not set \Seen. */
    async fetchSource(path, uid) {
      return withMailbox(path, async (c) => {
        const msg = await c.fetchOne(String(uid), { uid: true, source: true, flags: true }, { uid: true });
        if (!msg || !msg.source) return null;
        const flags = msg.flags instanceof Set ? msg.flags : new Set(msg.flags || []);
        return { source: msg.source, seen: flags.has('\\Seen'), flagged: flags.has('\\Flagged'), uidValidity: validityText(c.mailbox?.uidValidity) };
      });
    },

    /**
     * Server-side IMAP SEARCH (sender, recipients, subject or body contains q),
     * newest SEARCH_LIMIT results. IONOS does the matching; no local mirror yet.
     */
    async searchMessages(path, q) {
      const query = cleanQuery(q);
      if (!query) return { query, total: 0, truncated: false, messages: [] };
      return withMailbox(path, async (c) => {
        const found = await c.search({ or: [{ from: query }, { to: query }, { subject: query }, { body: query }] }, { uid: true });
        const uids = (Array.isArray(found) ? found : []).sort((a, b) => b - a);
        const pick = uids.slice(0, SEARCH_LIMIT);
        const out = [];
        if (pick.length) {
          for await (const msg of c.fetch(pick.join(','), { uid: true, envelope: true, flags: true, size: true, internalDate: true }, { uid: true })) {
            out.push(summarize(msg));
          }
        }
        out.sort((a, b) => b.uid - a.uid);
        return { query, total: uids.length, truncated: uids.length > pick.length, messages: out, uidValidity: validityText(c.mailbox.uidValidity) };
      });
    },

    async setSeen(path, uid, seen) {
      return withMailbox(path, async (c) => {
        const fn = seen ? c.messageFlagsAdd.bind(c) : c.messageFlagsRemove.bind(c);
        return fn(String(uid), ['\\Seen'], { uid: true });
      }, { readOnly: false });
    },

    async close() {
      const c = client;
      client = null;
      if (c) await c.logout().catch(() => {});
    },
  };
}
