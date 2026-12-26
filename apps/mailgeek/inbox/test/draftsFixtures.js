// A fake IMAP SERVER for the drafts tests: folders, messages, UIDs, flags and
// capabilities, shared by every "connection" a test opens (the drafts module,
// the Sent copier, the reader). It keeps a COMMAND LOG in IMAP's own words
// (APPEND, UID SEARCH, UID FETCH, UID STORE, UID EXPUNGE, EXPUNGE, UID MOVE),
// so a test can assert on what was really sent, e.g. that a bare EXPUNGE never
// was. Synthetic mail only; no network.
import { parseHeaders } from '../src/sendMessage.js';

export const FOLDERS = Object.freeze([
  { path: 'INBOX', specialUse: '\\Inbox' },
  { path: 'Drafts', specialUse: null }, // a decoy: NAMED Drafts, but not the \Drafts folder
  { path: 'Entwürfe', specialUse: '\\Drafts' },
  { path: 'Sent Items', specialUse: '\\Sent' },
  { path: 'Archiv', specialUse: '\\Archive' },
  { path: 'Papierkorb', specialUse: '\\Trash' },
]);
export const DRAFTS = 'Entwürfe';
export const TRASH = 'Papierkorb';
export const SENT = 'Sent Items';
export const ARCHIVE = 'Archiv';

const uidsOf = (range) => String(range).split(',').map(Number);

/**
 * @param {{ folders?: object[], capabilities?: string[], uidValidity?: bigint }} [opts]
 */
export function fakeImapServer({ folders = FOLDERS, capabilities = ['IMAP4rev1', 'UIDPLUS', 'MOVE'], uidValidity = 4242n } = {}) {
  const boxes = new Map();
  for (const f of folders) {
    boxes.set(f.path, { path: f.path, specialUse: f.specialUse || null, flags: new Set(f.flags || []), uidNext: 1, uidValidity, messages: new Map() });
  }
  const log = [];
  /**
   * Fault injection, all optional and async:
   *   append({ path, raw })       → 'fail' to refuse; a function to rewrite the APPEND answer
   *   afterAppend({ path, uid })  → runs once the message is stored (a gate between APPEND and what follows)
   *   search({ path, name, value, uids }) → an array to answer instead
   *   fetch({ path, uid })        → a gate before a UID FETCH answers
   */
  const hooks = {};

  const box = (path) => {
    const b = boxes.get(path);
    if (!b) throw Object.assign(new Error('NO [NONEXISTENT] Mailbox does not exist'), { mailboxMissing: true });
    return b;
  };

  /** Put a message straight into a folder (test setup). Returns its UID. */
  function put(path, raw, flags = []) {
    const b = box(path);
    const uid = b.uidNext;
    b.uidNext += 1;
    b.messages.set(uid, { source: Buffer.from(raw), flags: new Set(flags) });
    return uid;
  }

  function createClient() {
    let selected = null;
    const c = {
      usable: true,
      capabilities: new Map(capabilities.map((x) => [x, true])),
      mailbox: null,
      on() {},
      async connect() {},
      async logout() {},
      async list() {
        return [...boxes.values()].map((b) => ({ path: b.path, name: b.path, specialUse: b.specialUse, flags: b.flags }));
      },
      async getMailboxLock(path) {
        selected = box(path);
        c.mailbox = { path, uidValidity: selected.uidValidity };
        log.push(['SELECT', path]);
        return { release() {} };
      },
      async search(query) {
        const [name, value] = Object.entries(query.header)[0];
        const uids = [...selected.messages.entries()]
          .filter(([, m]) => (parseHeaders(m.source).get(name.toLowerCase()) || []).some((v) => v.toLowerCase().includes(String(value).toLowerCase())))
          .map(([uid]) => uid);
        log.push(['UID SEARCH', selected.path, 'HEADER', name, value]);
        const over = hooks.search ? await hooks.search({ path: selected.path, name, value, uids }) : null;
        return over || uids;
      },
      async fetchOne(range) {
        const uid = Number(range);
        const path = selected.path;
        if (hooks.fetch) await hooks.fetch({ path, uid });
        const m = boxes.get(path).messages.get(uid);
        log.push(['UID FETCH', path, uid, m ? 'found' : 'missing']);
        return m ? { uid, source: m.source, flags: m.flags } : false;
      },
      async append(path, raw, flags) {
        log.push(['APPEND', path, flags]);
        const how = hooks.append ? await hooks.append({ path, raw: Buffer.from(raw) }) : null;
        if (how === 'fail') throw Object.assign(new Error('NO [OVERQUOTA] Quota exceeded'), { code: 'NO' });
        const uid = put(path, raw, flags);
        if (hooks.afterAppend) await hooks.afterAppend({ path, uid });
        const out = { destination: path, uid, uidValidity: box(path).uidValidity };
        return typeof how === 'function' ? how(out) : out;
      },
      async messageFlagsAdd(range, flags) {
        log.push(['UID STORE', selected.path, String(range), '+FLAGS', flags]);
        for (const uid of uidsOf(range)) for (const f of flags) selected.messages.get(uid)?.flags.add(f);
        return true;
      },
      // As imapflow does it: \Deleted, then UID EXPUNGE with UIDPLUS and
      // { uid: true }, otherwise a bare EXPUNGE of EVERYTHING flagged \Deleted.
      async messageDelete(range, opts) {
        await c.messageFlagsAdd(range, ['\\Deleted'], opts);
        const byUid = Boolean(opts?.uid) && c.capabilities.has('UIDPLUS');
        if (byUid) log.push(['UID EXPUNGE', selected.path, String(range)]);
        else log.push(['EXPUNGE', selected.path]);
        const only = new Set(uidsOf(range));
        for (const [uid, m] of [...selected.messages.entries()]) {
          if (m.flags.has('\\Deleted') && (!byUid || only.has(uid))) selected.messages.delete(uid);
        }
        return true;
      },
      async messageMove(range, dest) {
        log.push(['UID MOVE', selected.path, String(range), dest]);
        const uidMap = new Map();
        for (const uid of uidsOf(range)) {
          const m = selected.messages.get(uid);
          if (!m) continue;
          selected.messages.delete(uid);
          uidMap.set(uid, put(dest, m.source, [...m.flags]));
        }
        return { destination: dest, uidMap };
      },
    };
    return c;
  }

  /** The reader's side (mailbox.fetchSource), on the same folders. */
  const mailbox = {
    async listFolders() { return []; },
    async fetchSource(path, uid) {
      const m = boxes.get(path)?.messages.get(uid);
      log.push(['READER FETCH', path, uid, m ? 'found' : 'missing']);
      return m ? { source: m.source, seen: true, flagged: false } : null;
    },
  };

  return {
    log,
    hooks,
    put,
    createClient,
    mailbox,
    /** [{ uid, source, flags, headers }] of a folder, by UID. */
    messages(path) {
      return [...box(path).messages.entries()].map(([uid, m]) => ({ uid, source: m.source, text: m.source.toString('utf8'), flags: m.flags, headers: parseHeaders(m.source) }));
    },
    remove(path, uid) { box(path).messages.delete(uid); },
    names: () => log.map((l) => l[0]),
    commands: (name) => log.filter((l) => l[0] === name),
  };
}

/** A promise a test opens when it wants the held step to go on. */
export function gate() {
  let open;
  const wait = new Promise((r) => { open = r; });
  return { wait, open };
}

export const tick = (ms = 25) => new Promise((r) => { setTimeout(r, ms); });
