/**
 * The `Idempotency-Key` of each describe that has not been answered (C2).
 *
 * A describe that was cancelled, timed out or failed may still be writing on
 * the server, so the same words on the same day must go out again under the
 * same key: the server then gives its first answer back and writes nothing
 * new. That has to outlive the add sheet, which unmounts on close while the
 * words stay (composerDraft.js), so the keys are kept in sessionStorage the
 * same way, with a copy in memory for where storage is blocked.
 */
import { newIdempotencyKey } from './idempotency.js';

const STORE = 'fitnessgeek:describe-unanswered';
// Plenty: each is a sentence the person gave up on or has not retried yet.
const KEEP = 10;
let memory = [];

function read() {
  try {
    const raw = window.sessionStorage.getItem(STORE);
    const list = raw ? JSON.parse(raw) : null;
    return Array.isArray(list) ? list : memory;
  } catch {
    return memory;
  }
}

function write(list) {
  memory = list;
  try {
    window.sessionStorage.setItem(STORE, JSON.stringify(list));
  } catch {
    // Kept in memory only.
  }
}

const same = (text, day) => (a) => a.text === text && a.day === day;

/** The key for this press: the earlier one when these words are a retry. */
export function describeKey(text, day) {
  const list = read();
  const found = list.find(same(text, day));
  if (found) return found.key;
  const key = newIdempotencyKey();
  write([...list, { text, day, key }].slice(-KEEP));
  return key;
}

/** It was answered: the next time these words are said, it is a new meal. */
export function describeAnswered(text, day) {
  write(read().filter((a) => !same(text, day)(a)));
}

/** Every key, gone (tests). */
export function forgetDescribeAttempts() {
  write([]);
}
