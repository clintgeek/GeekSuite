// A photographed nutrition label: read it, save the food, mark the entry.
//
// Plain REST on this app's own backend (routes/foodRoutes.js), by direct fetch
// rather than `apiService`, which only speaks GraphQL and has no upload. See
// bodyCompUploadService.js, whose refresh-once-on-401 this shares.
import { csrfHeaders } from '@geeksuite/auth';
import { fetchWithRefresh } from './bodyCompUploadService.js';
import { notOurAnswer } from '../offline/unreachable.js';

// Longer than the server's own wait for the model (45s), so its answer, not
// this, is normally what the person sees.
export const READ_TIMEOUT_MS = 60000;

const readJson = async (response) => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

/** Axios-shaped, so `errorMessage()` can tell a restart from the server's words. */
const httpError = (response, body) => (response.ok && !body ? notOurAnswer() : Object.assign(new Error(body?.error?.message || 'Request failed'), {
  status: response.status,
  response: { status: response.status, data: body },
}));

const postJson = (url, payload) => fetchWithRefresh(() => fetch(url, {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json', ...csrfHeaders('POST') },
  body: JSON.stringify(payload),
}));

/**
 * @param {Blob} photo a JPEG from `prepareLabelPhoto`
 * @param {{ barcode?: string, signal?: AbortSignal }} [options]
 * @returns {Promise<{ status: 'read'|'unreadable'|'failed', food: object|null, warnings: Array, message?: string }>}
 *   Rejects with an AbortError when the person cancelled, a TimeoutError when
 *   it took too long, and an HTTP error for anything the server refused.
 */
export async function readLabel(photo, { barcode, signal } = {}) {
  const form = new FormData();
  form.append('file', photo, 'label.jpg');
  if (barcode) form.append('barcode', barcode);

  const control = new AbortController();
  const cancel = () => control.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel);
  let late = false;
  const timer = setTimeout(() => { late = true; cancel(); }, READ_TIMEOUT_MS);

  try {
    // No Content-Type: the browser adds the multipart boundary itself.
    const response = await fetchWithRefresh(() => fetch('/api/foods/label', {
      method: 'POST',
      credentials: 'include',
      headers: { ...csrfHeaders('POST') },
      body: form,
      signal: control.signal,
    }));
    const body = await readJson(response);
    if (!response.ok || !body?.success) throw httpError(response, body);
    return body.data;
  } catch (err) {
    if (late) throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

/**
 * Save the food the person confirmed.
 * @returns {Promise<{ food: object } | { taken: { message: string, food: object|null } }>}
 *   `taken` when the barcode already belongs to a food; `food` is that food,
 *   or null when it is not this person's to use.
 */
export async function saveLabelFood(payload) {
  const response = await postJson('/api/foods/from-label', payload);
  const body = await readJson(response);
  if (response.status === 409 && body?.error?.code === 'BARCODE_TAKEN') {
    return { taken: { message: body.error.message, food: body.data?.food || null } };
  }
  if (!response.ok || !body?.success) throw httpError(response, body);
  return { food: body.data.food };
}

/** The entries just logged are the label's numbers, not an estimate. */
export async function markLabelLogged(foodId, logIds) {
  const response = await postJson(`/api/foods/from-label/${encodeURIComponent(foodId)}/logged`, { logIds });
  if (!response.ok) throw httpError(response, await readJson(response));
}
