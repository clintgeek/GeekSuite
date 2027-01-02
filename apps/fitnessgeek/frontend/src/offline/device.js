/**
 * What FitnessGeek keeps on this phone: the last copy of a day, the lists the
 * add sheet opens with, and food waiting to be sent.
 *
 * ONE STORE PER PERSON. `createSavedCopy` empties its store when a different
 * person opens it, waiting changes included, and two people share the kitchen
 * tablet. So the person is part of the store's name: hers waits for her while
 * he is signed in, and neither is ever sent as the other.
 *
 * Everything here is best effort and quick: an unavailable or stuck store
 * reads as "nothing kept", it never holds up the page.
 */
import { createSavedCopy, forgetSavedCopy, requestPersistence } from '@geeksuite/offline';

const STUCK_MS = 1500;
const appFor = (userId) => `fitnessgeek:${userId}`;

let current = { userId: null, copy: null };
const listeners = new Set();

const quickly = (promise, fallback) => {
  let timer;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), STUCK_MS); }),
  ]).finally(() => clearTimeout(timer));
};

/** Until 2027-01 the worker kept API answers, whoever's they were. A phone updated since may still hold them. */
const dropWorkerAnswers = () => {
  try { globalThis.caches?.delete('fitnessgeek-api')?.catch?.(() => {}); } catch { /* no Cache API */ }
};

/** Whose phone this is now; null when nobody is signed in. Nothing is erased. Safe to call on every render. */
export function openDevice(userId) {
  const id = userId ? String(userId) : null;
  if (id === current.userId) return current.copy;
  const before = current;
  current = { userId: id, copy: id ? createSavedCopy({ app: appFor(id), userId: id }) : null };
  dropWorkerAnswers();
  if (before.copy) {
    Promise.resolve(before.copy.close()).catch(() => {});
  }
  if (id) Promise.resolve(requestPersistence()).catch(() => {});
  // Later, not now: this is called while React is rendering.
  queueMicrotask(() => { for (const listener of [...listeners]) listener(); });
  return current.copy;
}

export const device = () => current.copy;
export const deviceUser = () => current.userId;
export function onDeviceChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A deliberate sign-out: nothing of this person's stays on the phone. */
export async function forgetDevice() {
  const { userId } = current;
  if (!userId) return;
  openDevice(null);
  await quickly(forgetSavedCopy({ app: appFor(userId) }), null);
}

/** Keep a value. Resolves false when it could not be kept past this page. */
export const remember = (key, value) => (current.copy ? quickly(current.copy.put(key, value), false) : Promise.resolve(false));

/** `{ value, savedAt }`, or null when there is none. */
export const recall = (key) => (current.copy ? quickly(current.copy.get(key), null) : Promise.resolve(null));
