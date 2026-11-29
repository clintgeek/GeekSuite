/**
 * reminderStatus.js — this device's reminder state, shared without Apollo
 * (2026-11-29, UX review §4).
 *
 * `usePushReminders` (mounted by the top bar and the sidebar) works out
 * whether THIS browser is subscribed and publishes it here, with its
 * `enable`. Rows read it to draw a bell beside a time that will buzz, and
 * the add box and the editor read it to offer "Turn on reminders for this
 * phone" once. Neither needs the GraphQL client to ask.
 *
 * The one-time offer's dismissal is remembered per device in localStorage
 * (every read and write guarded: private windows and blocked storage throw).
 */
import { useSyncExternalStore } from 'react';

let state = { status: 'loading', enable: null };
const listeners = new Set();

export function publishReminders(next) {
  const merged = { ...state, ...next };
  if (merged.status === state.status && merged.enable === state.enable) return;
  state = merged;
  listeners.forEach((fn) => fn());
}

export function readReminders() {
  return state;
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** `{ status, enable }`: status is loading | unsupported | denied | off | on. */
export function useReminderStatus() {
  return useSyncExternalStore(subscribe, readReminders, readReminders);
}

/** For tests: back to "not known yet". */
export function resetReminders() {
  state = { status: 'loading', enable: null };
  listeners.forEach((fn) => fn());
}

export const OFFER_KEY = 'todogeek:reminder-offer-done';

/** Has this device already answered the "turn on reminders" offer? */
export function offerAnswered() {
  try {
    return window.localStorage?.getItem(OFFER_KEY) === '1';
  } catch {
    return false;
  }
}

/** Remember the answer on this device (best effort). */
export function answerOffer() {
  try {
    window.localStorage?.setItem(OFFER_KEY, '1');
  } catch {
    /* storage blocked: the offer may come back next time, which is harmless */
  }
}
