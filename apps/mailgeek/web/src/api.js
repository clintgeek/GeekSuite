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

/** to: 'inbox' | 'archive' | 'junk' | 'trash' (the server picks the folder). Resolves { ok, folder }. */
export async function moveMessage(folder, uid, to) {
  const { data } = await api.post(`/folders/${enc(folder)}/messages/${uid}/move`, { to });
  return data;
}

/** Only from the Junk folder; goes to the Inbox. */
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
