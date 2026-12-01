/**
 * The sentences of Settings › On this device (DOCS/OFFLINE_PLAN.md D11), from
 * `deviceSummary`. Kept apart from the page so they can be tested as words.
 */
import { savedAtWords } from '@geeksuite/ui';
import { HELD_DAYS } from './noteLibrary.js';

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** "412 notes and 38 sketches" */
export function onDeviceHeadline(summary) {
  if (!summary) return 'Nothing is kept on this device yet';
  return `${count(summary.notes, 'note', 'notes')} and ${count(summary.sketches, 'sketch', 'sketches')}`;
}

/** The lines under it: when it was read, what is missing, and why. */
export function onDeviceLines(summary, now = Date.now()) {
  if (!summary) return ['Notes are kept here after NoteGeek has been open with the server in reach.'];
  const lines = [];
  const when = savedAtWords(summary.readAt, now);
  lines.push(when ? `Read from NoteGeek ${/^\d/.test(when) ? 'at' : 'on'} ${when}.`.replace('on yesterday', 'yesterday') : 'Not read from NoteGeek yet.');
  if (summary.waiting > 0) lines.push(`${count(summary.waiting, 'more is', 'more are')} still to be read.`);
  if (summary.sketchesNotKept > 0) lines.push(`${count(summary.sketchesNotKept, 'sketch is', 'sketches are')} not kept: the space for sketches is used.`);
  if (summary.sealed > 0) lines.push(`${count(summary.sealed, 'locked note is', 'locked notes are')} never kept on a device.`);
  return lines;
}

/** Only when the device has something the server does not (D9). */
export function onDeviceWarning(summary) {
  if (!summary || (!summary.ahead && !summary.held)) return '';
  const parts = [];
  if (summary.ahead > 0) parts.push(`${count(summary.ahead, 'note here is', 'notes here are')} newer than the server’s copy.`);
  if (summary.held > 0) parts.push(`${count(summary.held, 'note is', 'notes are')} no longer on the server and ${summary.held === 1 ? 'stays' : 'stay'} here for ${HELD_DAYS} days.`);
  parts.push('Save a copy to keep them.');
  return parts.join(' ');
}
