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

export async function getMessage(folder, uid) {
  const { data } = await api.get(`/folders/${enc(folder)}/messages/${uid}`);
  return data;
}

export async function setSeen(folder, uid, seen) {
  await api.post(`/folders/${enc(folder)}/messages/${uid}/seen`, { seen });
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
