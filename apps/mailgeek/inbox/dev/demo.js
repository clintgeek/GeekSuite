// A MailGeek to look at, with made-up mail and no mail server.
//
//   node dev/demo.js            → http://127.0.0.1:1869  (PORT=… to change it)
//
// What is real: the routes (src/app.js), the mirror store with its search and
// conversations, reading from the mirror, the sanitizer, the image and
// attachment roads, the send queue. What is a stand-in: the mail server (moves
// and flags are applied to the mirror directly; a sent letter is "delivered"
// nowhere and lands in Sent), a mailing list's unsubscribe address (it always
// says yes, and nothing is asked of the network), and the sign-in (everyone is the owner). Reading
// and conversations are on. The mail lives in a temp folder made at start and
// is the same every time: nothing here is kept.
//
// It serves the built web app from ./public, so build that first
// (pnpm --filter mailgeek-web build). The web app still asks basegeek who you
// are: tools/mobile-harness answers that for its screenshots; in a normal
// browser, sign in to the suite first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { simpleParser } from 'mailparser';
import { openMirrorStore } from '../src/mirrorStore.js';
import { createReads, applyWriteTo } from '../src/reads.js';
import { createApp } from '../src/app.js';
import { parseForIndex } from '../src/threads.js';
import { MOVE_TARGETS, TriageError, cleanFolderName } from '../src/triage.js';
import { createSender } from '../src/send.js';
import { openSendStore } from '../src/sendStore.js';
import { createTransportFactory } from '../src/sendTransport.js';
import { demoLetters, FOLDERS, ME } from './demoMail.js';

const OWNER = 'demo-owner';
const here = path.dirname(fileURLToPath(import.meta.url));
const addr = (v) => (v?.value || []).map((a) => ({ name: a.name || '', address: a.address || '' }));

/** Put one raw letter into a folder of the mirror, indexed the way the sync does it. Returns its UID. */
async function file(store, folder, raw, { seen = true, flagged = false, at = Date.now() } = {}) {
  const parsed = await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true });
  const { text, meta } = await parseForIndex(raw);
  const uid = (store.getFolder(folder)?.lastUid || 0) + 1;
  store.upsert(folder, {
    uid, subject: parsed.subject || '', from: addr(parsed.from), to: addr(parsed.to),
    date: new Date(parsed.date || at).toISOString(), seen, flagged, size: raw.length,
    sha256: store.putRaw(raw), bodyText: text, meta,
  });
  return uid;
}

/** A mailbox of made-up letters in a fresh temp folder. */
export async function buildDemo({ now = Date.now(), logger = console, origin = '' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mailgeek-demo-'));
  const store = openMirrorStore(path.join(dir, 'mirror'));
  FOLDERS.forEach((f, i) => store.syncFolderState(f.path, 1000 + i));
  store.setFolderMeta(FOLDERS.map(({ path: p, name, specialUse }) => ({ path: p, name, specialUse, messages: 0, unseen: 0 })));
  // Oldest first, so UIDs rise with time the way a real mailbox's do.
  const letters = (await demoLetters(now)).sort((a, b) => a.at - b.at);
  for (const l of letters) await file(store, l.folder, l.raw, l);
  store.rebuildCorrespondents();

  const pathOfUse = (use) => FOLDERS.find((f) => f.specialUse === use)?.path;
  const validity = (folder) => String(store.getFolder(folder)?.uidvalidity ?? '');
  const sync = { isReady: () => true, syncFresh: async () => [], status: () => ({ last: { ok: true } }) };

  // The mail server is not there: the only reader is the mirror.
  const gone = async () => { throw Object.assign(new Error('the demo has no mail server'), { code: 'ECONNREFUSED' }); };
  const reads = createReads({ mailbox: { listFolders: gone, listMessages: gone, fetchSource: async () => null, searchMessages: gone }, store, sync, logger });

  // Triage, done to the mirror. The router then tells the mirror again through
  // onTriageWrite, which is where the change is really applied (applyWriteTo).
  const check = (folder, opts) => {
    if (!store.getFolder(folder)) throw new TriageError(404, 'folder_not_found');
    if (opts?.uidValidity && opts.uidValidity !== validity(folder)) throw new TriageError(409, 'uid_validity_changed');
  };
  const has = (folder, uid) => Boolean(store.getMessage(folder, uid));
  const moveAll = (folder, uids, use, opts) => {
    const to = pathOfUse(use);
    if (!to) throw new TriageError(409, 'no_target_folder');
    return moveAllTo(folder, uids, to, opts);
  };
  const moveAllTo = (folder, uids, to, opts) => {
    check(folder, opts);
    if (!store.getFolder(to)) throw new TriageError(404, 'no_such_target');
    if (to === pathOfUse('\\Drafts')) throw new TriageError(400, 'bad_target');
    if (to === folder) throw new TriageError(400, 'same_folder');
    let next = store.getFolder(to)?.lastUid || 0;
    const uidMap = {};
    const done = [];
    const failed = [];
    for (const uid of uids) {
      if (has(folder, uid)) { next += 1; uidMap[uid] = next; done.push(uid); } else failed.push({ uid, error: 'not_found' });
    }
    return { done, failed, folder: to, uidMap, uidValidity: validity(to) };
  };
  const flagAll = (folder, uids, opts) => {
    check(folder, opts);
    return { done: uids.filter((u) => has(folder, u)), failed: uids.filter((u) => !has(folder, u)).map((uid) => ({ uid, error: 'not_found' })) };
  };
  const one = (out) => {
    if (out.done.length === 0) throw new TriageError(404, 'message_not_found');
    return { ok: true, ...(out.folder ? { folder: out.folder, uidMap: out.uidMap, uidValidity: out.uidValidity } : null) };
  };
  const triage = {
    setSeen: async (folder, uid, v, opts) => one(flagAll(folder, [uid], opts)),
    setFlagged: async (folder, uid, v, opts) => one(flagAll(folder, [uid], opts)),
    move: async (folder, uid, to, opts) => one(moveAll(folder, [uid], MOVE_TARGETS[to], opts)),
    moveTo: async (folder, uid, to, opts) => one(moveAllTo(folder, [uid], to, opts)),
    moveToMany: async (folder, uids, to, opts) => moveAllTo(folder, uids, to, opts),
    // A made folder is mirrored here (a real one is not), so letters moved to it can be read.
    createFolder: async (raw) => {
      const name = cleanFolderName(raw);
      if (!name) throw new TriageError(400, 'bad_folder_name');
      const known = store.folderList();
      if (known.some((f) => f.path.toLowerCase() === name.toLowerCase())) throw new TriageError(409, 'folder_exists');
      store.syncFolderState(name, 2000 + known.length);
      return { path: name, name };
    },
    emptyTrash: async (folder) => {
      if (folder !== pathOfUse('\\Trash')) throw new TriageError(400, 'not_trash');
      return { gone: [...store.knownUids(folder)], left: 0 };
    },
    notJunk: async (folder, uid, opts) => one(moveAll(folder, [uid], '\\Inbox', opts)),
    setSeenMany: async (folder, uids, v, opts) => flagAll(folder, uids, opts),
    setFlaggedMany: async (folder, uids, v, opts) => flagAll(folder, uids, opts),
    moveMany: async (folder, uids, to, opts) => moveAll(folder, uids, MOVE_TARGETS[to], opts),
    notJunkMany: async (folder, uids, opts) => moveAll(folder, uids, '\\Inbox', opts),
  };

  // Sending: the real queue, a transport that accepts everything and delivers
  // nothing, and a Sent copy that goes straight into the mirror.
  const sendStore = openSendStore(path.join(dir, 'send'));
  const sender = createSender({
    sendConfig: {
      state: 'on', dir: path.join(dir, 'send'),
      identities: [{ id: 'sam', address: ME.address, name: ME.name, domain: 'example.test', smtp: { host: 'smtp.example.test', port: 465, secure: true, requireTLS: false, user: ME.address, pass: 'demo' } }],
    },
    store: sendStore,
    transportFor: createTransportFactory({ createTransport: () => ({ sendMail: async () => ({ response: '250 2.0.0 Ok: demo, delivered nowhere', messageId: 'demo' }) }) }),
    copier: {
      appendSent: async (raw) => { await file(store, pathOfUse('\\Sent'), Buffer.from(raw)); store.rebuildCorrespondents(); return { folder: pathOfUse('\\Sent') }; },
      markAnswered: async () => {},
    },
    mailbox: reads,
    logger,
  });
  sender.recover();
  sender.start();

  const staticDir = path.join(here, '..', 'public');
  const user = { id: OWNER, username: 'sam', email: ME.address, displayName: ME.name };
  const asOwner = (req, res, next) => { req.user = user; req.geek = { user }; next(); };
  const app = createApp({
    mailbox: reads, sender, triage, logger,
    config: { ownerUserId: OWNER, baseGeekUrl: 'http://basegeek.invalid', publicOrigin: origin, allowedOrigins: [], staticDir, imap: { user: ME.address } },
    authGated: asOwner, authSession: asOwner,
    postOneClick: async () => ({ ok: true, status: 200 }),
    onTriageWrite: (folders, change) => applyWriteTo(store, change, logger),
    threads: { store, isReady: () => true },
    mirror: { store, isReady: () => true },
  });
  return { app, store, sender, dir, close: () => { sender.stop(); sendStore.close(); store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const quiet = { info() {}, warn: console.warn, error: console.error, debug() {}, fatal: console.error };
  const port = Number(process.env.PORT) || 1869;
  // Picture links in a letter are absolute: they must point back at this server.
  // DEMO_NOW=2026-12-28T15:30:00Z: every letter dated from that moment, not
  // this one, so two runs give the same mailbox (the mobile harness records one).
  const now = process.env.DEMO_NOW ? new Date(process.env.DEMO_NOW) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error('DEMO_NOW is not a date');
  const demo = await buildDemo({ now, logger: quiet, origin: `http://127.0.0.1:${port}` });
  const server = demo.app.listen(port, '127.0.0.1', () => console.log(`mailgeek demo: http://127.0.0.1:${port}`));
  const stop = () => { server.close(); demo.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
