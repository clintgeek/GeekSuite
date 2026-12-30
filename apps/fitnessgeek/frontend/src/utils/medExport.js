/**
 * The medication list, in the order the page shows it, and the text of its
 * export. The PDF is drawn in components/Medications/medListPdf.js from the
 * same two lists.
 */
import { localDateString } from '@geeksuite/utils';
import { shortDay } from './dates.js';
import { medName, scheduleWords } from './medSchedule.js';

// The drug database writes "Lisinopril 10 MG Oral Tablet". People write
// "Lisinopril 10 mg tablet". Display only; the rxcui carries the identity.
const UNIT_WORD = { MG: 'mg', MCG: 'mcg', ML: 'mL', GM: 'g', MEQ: 'mEq', HR: 'hr', UNT: 'units' };
export const tidyDrugName = (name) => String(name || '')
  .replace(/\b(MG|MCG|ML|GM|MEQ|HR|UNT)\b/g, (m) => UNIT_WORD[m])
  .replace(/\bOral (Tablet|Capsule|Solution|Suspension)\b/g, (m, form) => form.toLowerCase())
  .replace(/\b(Extended Release|Delayed Release|Tablet|Capsule|Solution|Suspension|Injection|Cream|Ointment|Patch|Spray)\b/g, (m) => m.toLowerCase())
  .trim();

const squash = (s) => String(s).toLowerCase().replace(/\s/g, '');

/** The strength to show beside the name: nothing when the name already says it. */
export function strengthWords(med) {
  const strength = tidyDrugName(med?.strength);
  return strength && !squash(medName(med)).includes(squash(strength)) ? strength : '';
}

const TYPE_ORDER = { rx: 0, otc: 1, supplement: 2 };
const byTypeThenName = (a, b) => (TYPE_ORDER[a.med_type || 'rx'] - TYPE_ORDER[b.med_type || 'rx'])
  || (a.display_name || '').localeCompare(b.display_name || '');

/** What she takes now, each once: prescriptions first, then by name. */
export const currentMeds = (meds) => meds.filter((m) => !m.stopped_on).sort(byTypeThenName);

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
  const current = currentMeds(meds);
  if (current.length) lines.push(...current.map((m) => line(m, scheduleWords(m))), '');
  const stopped = stoppedMeds(meds);
  if (stopped.length) {
    lines.push('STOPPED', ...stopped.map((m) => line(m, `Stopped ${shortDay(m.stopped_on, undefined, { withYear: true })}`)), '');
  }
  return lines.join('\n');
}
