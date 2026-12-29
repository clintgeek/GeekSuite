/** One's own data as a spreadsheet: the rows as stored, oldest first. */
import { utcDateString } from '@geeksuite/utils';
import { splitInstantToLocal } from '../components/BloodPressure/bpTimeUtils.js';

const cell = (value) => {
  if (value === null || value === undefined) return '';
  // A note that starts like a formula stays text when a spreadsheet opens it.
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

// The BOM is what makes Excel read an accented note as UTF-8.
const toCsv = (rows) => `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;

const oldestFirst = (rows) => [...(Array.isArray(rows) ? rows : [])]
  .filter(Boolean)
  .sort((a, b) => new Date(a.log_date) - new Date(b.log_date)
    || new Date(a.measured_at || a.log_date) - new Date(b.measured_at || b.log_date));

/** Every reading. The time is blank for a reading whose time was never recorded. */
export const bpReadingsCsv = (logs) => toCsv([
  ['Date', 'Time', 'Systolic (mmHg)', 'Diastolic (mmHg)', 'Pulse (bpm)', 'Note'],
  ...oldestFirst(logs).map((l) => [
    utcDateString(l.log_date), splitInstantToLocal(l.measured_at).time, l.systolic, l.diastolic, l.pulse || '', l.notes,
  ]),
]);

/** Every weigh-in, with where it came from. */
export const weightsCsv = (logs) => toCsv([
  ['Date', 'Weight (lb)', 'Source', 'Note'],
  ...oldestFirst(logs).map((l) => [utcDateString(l.log_date), l.weight_value, l.source, l.notes]),
]);

/** Hand a file to the browser to download. */
export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Not at once: Safari is still reading it.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const saveTextFile = (text, filename) => saveBlob(new Blob([text], { type: 'text/csv;charset=utf-8' }), filename);
