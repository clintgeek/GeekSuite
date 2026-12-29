// The inbox API on this origin. The suite interceptors add the token, refresh
// on 401, and on 403 second_factor_required ask <SecondFactorGate> for the
// passkey and replay the request once.
import axios from 'axios';
import { setupAxiosInterceptors } from '@geeksuite/auth';

export const api = axios.create({ baseURL: '/api', timeout: 30000, withCredentials: true });
setupAxiosInterceptors(api);

const enc = encodeURIComponent;

export async function listFolders() {
  const { data } = await api.get('/folders');
  return data.folders || [];
}

/**
 * One page of a folder. The answer names the folder's `uidValidity` (which
 * numbering its UIDs belong to; every write sends it back, READING_SPEC R1)
 * and `stale: true` when it is saved mail shown while the mail server is out
 * of reach. `fresh`: the person asked for the newest, so the server looks first.
 */
export async function listMessages(folder, page = 1, signal, { fresh = false } = {}) {
  const { data } = await api.get(`/folders/${enc(folder)}/messages`, { params: { page, pageSize: 50, ...(fresh ? { fresh: 1 } : null) }, signal });
  return data;
}

/** People to offer while an address is typed (READING_SPEC R3): [{ name, address }], at most 8. A failure offers nobody. */
export async function findPeople(q, signal) {
  try {
    const { data } = await api.get('/correspondents', { params: { q }, signal });
    return Array.isArray(data?.people) ? data.people : [];
  } catch {
    return [];
  }
}

// ── conversations (READING_SPEC R2) ──
/** What this server can do: { threads: boolean }. */
export async function getFeatures() {
  const { data } = await api.get('/features');
  return { threads: data?.threads === true };
}

/**
 * One page of a folder as conversations: { total, threads, uidValidity, stale? }.
 * Rejects 404 threads_off or 503 threads_not_ready when there are none to show;
 * the caller then lists the folder's letters instead.
 */
export async function listThreads(folder, page = 1, signal, { fresh = false } = {}) {
  const { data } = await api.get(`/folders/${enc(folder)}/threads`, { params: { page, pageSize: 50, ...(fresh ? { fresh: 1 } : null) }, signal });
  return data;
}

/** One conversation as seen from `folder`: { id, messages: [{ folder, uid, uidValidity, from, date, seen, flagged, snippet, … }] }, oldest first. */
export async function getThread(id, folder) {
  const { data } = await api.get(`/threads/${enc(id)}`, { params: { folder } });
  return data;
}

/** What a write adds when the list it works from named its numbering. */
const stamped = (body, uidValidity) => (uidValidity ? { ...body, uidValidity } : body);

/**
 * `images: true` asks for this message's remote images too (INBOX_SPEC §4.2 item 3).
 * `uidValidity`: the numbering of the list this UID was read from.
 */
export async function getMessage(folder, uid, { images = false, uidValidity } = {}) {
  const params = { ...(images ? { images: 1 } : null), ...(uidValidity ? { v: uidValidity } : null) };
  const { data } = await api.get(`/folders/${enc(folder)}/messages/${uid}`, Object.keys(params).length ? { params } : undefined);
  return data;
}

/** One attachment's bytes (a Blob). `index` is the file's place in the message's `attachments`. */
export async function downloadAttachment(folder, uid, index) {
  const { data } = await api.get(`/folders/${enc(folder)}/messages/${uid}/attachments/${index}`, { responseType: 'blob', timeout: 300000 });
  return data;
}

/** "Always show images from this sender": the server keeps the lowercased address. */
export async function addImageSender(address) {
  const { data } = await api.post('/image-senders', { address });
  return data;
}

export async function removeImageSender(address) {
  await api.delete(`/image-senders/${enc(address)}`);
}

// Every write may name the `uidValidity` its UID was listed under: the server
// then refuses (409 uid_validity_changed) if the folder has been renumbered.
export async function setSeen(folder, uid, seen, uidValidity) {
  await api.post(`/folders/${enc(folder)}/messages/${uid}/seen`, stamped({ seen }, uidValidity));
}

export async function setFlagged(folder, uid, flagged, uidValidity) {
  await api.post(`/folders/${enc(folder)}/messages/${uid}/flag`, stamped({ flagged }, uidValidity));
}

/**
 * to: 'inbox' | 'archive' | 'junk' | 'trash' (the server picks the folder).
 * Resolves { ok, folder, uidMap? }: `uidMap` is { <uid here>: <uid there> } when the mail server reported it.
 */
export async function moveMessage(folder, uid, to, uidValidity) {
  const { data } = await api.post(`/folders/${enc(folder)}/messages/${uid}/move`, stamped(moveTarget(to), uidValidity));
  return data;
}

/**
 * Where a move goes, as the server takes it (DAILY_USE_SPEC D1): one of the
 * four names it resolves itself, or `{ folder }`, the path of any other folder.
 */
export const moveTarget = (to) => (typeof to === 'string' ? { to } : { toFolder: to.folder });

/** Make a top-level folder. Resolves { path, name }. */
export async function createFolder(name) {
  const { data } = await api.post('/folders', { name });
  return data;
}

/** Empty Trash: deletes what is in it, for good (D2). Resolves { ok, deleted, left }. */
export async function emptyTrash(folder) {
  const { data } = await api.post(`/folders/${enc(folder)}/empty`, { confirm: 'empty' });
  return data;
}

/** One-click unsubscribe (D3): the server posts to the address the letter itself names. Resolves { ok }. */
export async function unsubscribe(folder, uid, uidValidity) {
  const { data } = await api.post(`/folders/${enc(folder)}/messages/${uid}/unsubscribe`, stamped({}, uidValidity), { timeout: 20000 });
  return data;
}

/** Save the signature of one sending identity (D5). Resolves { ok, signature }. */
export async function saveSignature(from, text) {
  const { data } = await api.put('/send/signature', { from, text });
  return data;
}

/** Only from the Junk folder; goes to the Inbox. Resolves { ok, folder, uidMap? } like a move. */
export async function notJunk(folder, uid, uidValidity) {
  const { data } = await api.post(`/folders/${enc(folder)}/messages/${uid}/not-junk`, stamped({}, uidValidity));
  return data;
}

/**
 * Search. `scope: 'all'` asks for Inbox, Archive, Sent and Drafts together
 * (READING_SPEC R4), 50 at a time from `offset`; the answer's `scope` says
 * what was really searched ('all', or 'folder' for this folder alone).
 */
export async function searchMessages(folder, q, signal, { scope, offset } = {}) {
  const params = { q, ...(scope === 'all' ? { scope: 'all', ...(offset ? { offset } : null) } : null) };
  const { data } = await api.get(`/folders/${enc(folder)}/search`, { params, signal });
  return data;
}

// ── push (INBOX_SPEC §4.4) ──
export async function getPushKey() {
  const { data } = await api.get('/push/key');
  return data.publicKey;
}

export async function listPushDevices() {
  const { data } = await api.get('/push/subscriptions');
  return data.subscriptions || [];
}

export async function addPushDevice(subscription, label) {
  const { data } = await api.post('/push/subscriptions', { subscription, label });
  return data;
}

export async function removePushDevice(id) {
  await api.delete(`/push/subscriptions/${enc(id)}`);
}

export async function sendTestPush() {
  const { data } = await api.post('/push/test');
  return data;
}

// ── sending (SENDING_SPEC §4) ──
/**
 * How sending is set up: the From choices, and whether drafts are saved to the
 * mailbox (DRAFTS_SPEC §9; false unless the server says true). Rejects (503)
 * while sending is off: the app then shows no Compose.
 * @returns {Promise<{ identities: { id: string, address: string, name?: string }[], drafts: boolean }>}
 */
export async function getSendSetup() {
  const { data } = await api.get('/send/identities');
  return { identities: data.identities || [], drafts: data.drafts === true };
}

// ── many messages at once ──
/** Most UIDs the server takes in one bulk call (inbox/src/triage.js BULK_MAX). */
export const BULK_MAX = 500;

/**
 * One action on many messages of one folder. `body` is what the server's bulk
 * route takes besides the UIDs: { action: 'seen', seen }, { action: 'flag',
 * flagged }, { action: 'move', to } or { action: 'not-junk' }.
 *
 * Resolves { done: number[], failed: { uid, error }[] }, and every UID asked
 * for is in exactly one of the two: a UID the server said nothing about counts
 * as failed. Rejects only when the first call fails (then nothing is known to
 * have changed); a later call failing fails the UIDs that were never sent.
 * For a move the answer also has `folder` (where they went) and `uidMap`
 * (their UIDs there), for the ones the mail server named: none are made up.
 */
export async function bulkAction(folder, uids, body) {
  const done = [];
  const failed = [];
  const uidMap = {};
  let target = null;
  let validity; // the target's UIDVALIDITY: one value for the whole answer, or none
  for (let i = 0; i < uids.length; i += BULK_MAX) {
    const part = uids.slice(i, i + BULK_MAX);
    let data;
    try {
      ({ data } = await api.post(`/folders/${enc(folder)}/bulk`, { ...body, uids: part }));
    } catch (err) {
      if (i === 0) throw err;
      failed.push(...uids.slice(i).map((uid) => ({ uid, error: 'not_tried' })));
      break;
    }
    const asked = new Set(part);
    const ok = (Array.isArray(data?.done) ? data.done : []).filter((uid) => asked.has(uid));
    const bad = (Array.isArray(data?.failed) ? data.failed : []).filter((f) => asked.has(f?.uid) && !ok.includes(f.uid));
    const told = new Set([...ok, ...bad.map((f) => f.uid)]);
    done.push(...ok);
    if (typeof data?.folder === 'string' && ok.length > 0) target = data.folder;
    const map = data?.uidMap && typeof data.uidMap === 'object' ? data.uidMap : {};
    for (const uid of ok) if (Number.isInteger(map[uid]) && map[uid] > 0) uidMap[uid] = map[uid];
    if (ok.length > 0) {
      const v = typeof data?.uidValidity === 'string' && /^[1-9][0-9]{0,9}$/.test(data.uidValidity) ? data.uidValidity : null;
      validity = validity === undefined || validity === v ? v : null;
    }
    failed.push(...bad, ...part.filter((uid) => !told.has(uid)).map((uid) => ({ uid, error: 'unknown' })));
  }
  return { done, failed, ...(target ? { folder: target } : null), ...(Object.keys(uidMap).length > 0 ? { uidMap } : null), ...(validity && Object.keys(uidMap).length > 0 ? { uidValidity: validity } : null) };
}
