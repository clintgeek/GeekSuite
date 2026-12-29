/**
 * The medication list, in the order the page shows it, and the text of its
 * exports. The PDF is drawn in pages/Medications.jsx from the same groups.
 */
import { localDateString } from '@geeksuite/utils';
import { MED_TIME_OF_DAY_LABELS } from './medSlots.js';
import { clockTime, shortDay } from './dates.js';
import { doseRows, medName, scheduleWords } from './medSchedule.js';

/** How far back the dose-history spreadsheet goes. */
export const EXPORT_DAYS = 90;

// The drug database writes "Lisinopril 10 MG Oral Tablet". People write
// "Lisinopril 10 mg tablet". Display only; the rxcui carries the identity.
const UNIT_WORD = { MG: 'mg', MCG: 'mcg', ML: 'mL', GM: 'g', MEQ: 'mEq', HR: 'hr', UNT: 'units' };
export const tidyDrugName = (name) => String(name || '')
  .replace(/\b(MG|MCG|ML|GM|MEQ|HR|UNT)\b/g, (m) => UNIT_WORD[m])
  .replace(/\bOral (Tablet|Capsule|Solution|Suspension)\b/g, (m, form) => form.toLowerCase())
  .replace(/\b(Extended Release|Delayed Release|Tablet|Capsule|Solution|Suspension|Injection|Cream|Ointment|Patch|Spray)\b/g, (m) => m.toLowerCase())
  .trim();

const TYPE_ORDER = { rx: 0, otc: 1, supplement: 2 };
const byTypeThenName = (a, b) => (TYPE_ORDER[a.med_type || 'rx'] - TYPE_ORDER[b.med_type || 'rx'])
  || (a.display_name || '').localeCompare(b.display_name || '');

const asNeeded = (m) => m.schedule_kind === 'as_needed';
// A medication with no time of day must still land in a group: it once saved
// and then vanished from the list (REVIEW B14).
const noTime = (m) => !asNeeded(m) && !(m.times_of_day || []).length;
const GROUPS = [
  { key: 'daily', label: 'Once a day', match: (m) => noTime(m) && m.schedule_kind !== 'some_days' },
  ...Object.entries(MED_TIME_OF_DAY_LABELS).map(([slot, label]) => ({
    key: slot, label, match: (m) => !asNeeded(m) && (m.times_of_day || []).includes(slot),
  })),
  { key: 'some_days', label: 'On some days', match: (m) => noTime(m) && m.schedule_kind === 'some_days' },
  { key: 'as_needed', label: 'When you need it', match: asNeeded },
];

/** What she takes now, by time of day: [{ key, label, meds }], empty groups left out. */
export const medGroups = (meds) => GROUPS
  .map(({ key, label, match }) => ({ key, label, meds: meds.filter((m) => !m.stopped_on && match(m)).sort(byTypeThenName) }))
  .filter((g) => g.meds.length > 0);

/** What she has stopped, the latest first. */
export const stoppedMeds = (meds) => meds.filter((m) => m.stopped_on)
  .sort((a, b) => b.stopped_on.localeCompare(a.stopped_on) || byTypeThenName(a, b));

/** The list as text to paste into a message. */
export function exportText(meds) {
  const line = (m, when) => {
    const strength = m.strength ? ` ${tidyDrugName(m.strength)}` : '';
    const tags = (m.user_indications || []).join(', ');
    return `- ${m.display_name}${strength} [${(m.med_type || 'rx').toUpperCase()}] | ${when}${tags ? ` | What it’s for: ${tags}` : ''}`;
  };
  const lines = ['Medications and supplements', `Made: ${shortDay(localDateString(), undefined, { withYear: true })}`, ''];
  for (const { label, meds: group } of medGroups(meds)) {
    lines.push(label.toUpperCase(), ...group.map((m) => line(m, scheduleWords(m))), '');
  }
  const stopped = stoppedMeds(meds);
  if (stopped.length) {
    lines.push('STOPPED', ...stopped.map((m) => line(m, `Stopped ${shortDay(m.stopped_on, undefined, { withYear: true })}`)), '');
  }
  return lines.join('\n');
}

const cell = (value) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** The dose history as CSV text, one row per dose. */
export function doseHistoryCsv(meds, logs, today, count = EXPORT_DAYS) {
  const rows = doseRows(meds, logs, today, count).map(({ day, med, slot, due, taken, tickedAt }) => [
    day, medName(med), tidyDrugName(med.strength), slot, due ? 'yes' : 'no', taken,
    tickedAt ? `${localDateString(tickedAt)} ${clockTime(tickedAt)}` : '',
  ]);
  return [['Date', 'Medication', 'Strength', 'When', 'Due', 'Taken', 'Time ticked'], ...rows]
    .map((row) => row.map((v) => cell(String(v))).join(','))
    .join('\r\n');
}

/** Hand `text` to the browser as a file to keep. */
export function saveCsv(text, filename) {
  // The mark at the front tells Excel it is UTF-8.
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
