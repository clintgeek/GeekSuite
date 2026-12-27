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

export async function listMessages(folder, page = 1, signal) {
  const { data } = await api.get(`/folders/${enc(folder)}/messages`, { params: { page, pageSize: 50 }, signal });
  return data;
}

/** `images: true` asks for this message's remote images too (INBOX_SPEC §4.2 item 3). */
export async function getMessage(folder, uid, { images = false } = {}) {
  const { data } = await api.get(`/folders/${enc(folder)}/messages/${uid}`, images ? { params: { images: 1 } } : undefined);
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

export async function setSeen(folder, uid, seen) {
  await api.post(`/folders/${enc(folder)}/messages/${uid}/seen`, { seen });
}

export async function setFlagged(folder, uid, flagged) {
  await api.post(`/folders/${enc(folder)}/messages/${uid}/flag`, { flagged });
}

/**
 * to: 'inbox' | 'archive' | 'junk' | 'trash' (the server picks the folder).
 * Resolves { ok, folder, uidMap? }: `uidMap` is { <uid here>: <uid there> } when the mail server reported it.
 */
export async function moveMessage(folder, uid, to) {
  const { data } = await api.post(`/folders/${enc(folder)}/messages/${uid}/move`, { to });
  return data;
}

/** Only from the Junk folder; goes to the Inbox. Resolves { ok, folder, uidMap? } like a move. */
export async function notJunk(folder, uid) {
  const { data } = await api.post(`/folders/${enc(folder)}/messages/${uid}/not-junk`, {});
  return data;
}

export async function searchMessages(folder, q, signal) {
  const { data } = await api.get(`/folders/${enc(folder)}/search`, { params: { q }, signal });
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
