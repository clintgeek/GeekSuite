/**
 * From "what is on the calendar" to "the note for it"
 * (repo DOCS/CALENDAR_PUSH_SPEC.md §9).
 *
 * The gateway's `meetingsNow` says what is on, what is next and what just
 * ended. This decides, for one of those meetings, what its note is:
 *   - a meeting with one other person who already has 1:1 notes is a 1:1
 *     with that person (their tag, the 1:1 sheet);
 *   - a meeting with one other person called "1:1" is a 1:1 with a new person;
 *   - anything else is a meeting page, tagged `meeting/<its name>`.
 * and finds the note already written for it today, so a second tap opens
 * that note instead of starting another.
 *
 * Nothing is stored for the link: it is the tag and the day, read off the
 * notes, the way 1:1s work (utils/oneOnOne.js). Pure: no React, no Apollo.
 */
import { isUnder } from '@geeksuite/tags';
import { isoDay, meetingPath, meetingTag, oneOnOnePath, personName, personSlug, personTag } from './oneOnOne';

/**
 * Everyone in the meeting who is not the owner, each person once. The
 * organiser counts even when the attendee list leaves them out, and the
 * owner is not always in that list (then he is the organiser). The gateway
 * marks `me` by the owner's addresses, on attendees and organiser alike.
 */
export function othersIn(meeting) {
  const attendees = (meeting?.attendees || []).filter(Boolean);
  const mine = new Set(attendees.filter((p) => p.me && p.email).map((p) => String(p.email).toLowerCase()));
  const isMe = (p) => p.me === true || (p.email && mine.has(String(p.email).toLowerCase()));
  const seen = new Set();
  const out = [];
  for (const p of [...attendees, meeting?.organizer].filter(Boolean)) {
    if (isMe(p)) continue;
    const key = p.email ? `e:${String(p.email).toLowerCase()}` : `n:${p.name || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

/** "1:1", "1-1", "1on1", "1 on 1", "one on one". */
const ONE_ON_ONE_TITLE = /(^|[^0-9])1\s*(:|-|\/|on)\s*1([^0-9]|$)|one[\s-]on[\s-]one/i;

/** The slugs a person could be filed under, most specific first: `alex-smith`, `alex`. */
function slugsFor(person) {
  const email = String(person?.email || '');
  const fromEmail = email.includes('@') ? email.split('@')[0].replace(/[._+]+/g, ' ') : '';
  const name = String(person?.name || '');
  // A name that is really the address tells us nothing the address does not.
  const words = (name && !name.includes('@') ? name : fromEmail).replace(/\(.*?\)/g, ' ').trim();
  const full = personSlug(words);
  const first = personSlug(words.split(/\s+/)[0] || '');
  return { full, first };
}

/** The person among `people` (utils/oneOnOne.js#peopleFrom) this attendee is, or null. */
export function matchPerson(person, people) {
  const { full, first } = slugsFor(person);
  if (!full) return null;
  const slugs = (people || []).map((p) => p.slug);
  if (slugs.includes(full)) return full;
  if (first && slugs.includes(first)) return first;
  // `alex` on the calendar, `alex-smith` in the notes: only when it can be one person.
  const starts = first ? slugs.filter((s) => s.startsWith(`${first}-`)) : [];
  return starts.length === 1 ? starts[0] : null;
}

/**
 * What the note for this meeting is.
 *
 * @returns {{kind: 'oneOnOne'|'meeting', tag: string, path: string, who: string|null}}
 */
export function planFor(meeting, people, root) {
  const others = othersIn(meeting);
  const two = others.length === 1 && (meeting?.attendeeCount ?? 0) <= 2;
  if (two) {
    const known = matchPerson(others[0], people);
    const slug = known || (ONE_ON_ONE_TITLE.test(meeting?.title || '') ? slugsFor(others[0]).first || slugsFor(others[0]).full : '');
    if (slug) return { kind: 'oneOnOne', tag: personTag(root, slug), path: oneOnOnePath(slug), who: personName(slug) };
  }
  const title = meeting?.title || '';
  return { kind: 'meeting', tag: meetingTag(title), path: meetingPath(title), who: null };
}

/** The newest note carrying the plan's tag that was started on `day` (a Date, local), or null. */
export function noteFor(plan, notes, day = new Date()) {
  const want = isoDay(day);
  let best = null;
  for (const note of notes || []) {
    if (!(note.tags || []).some((t) => isUnder(t, plan.tag))) continue;
    const made = note.createdAt ? new Date(note.createdAt) : null;
    if (!made || Number.isNaN(made.getTime()) || isoDay(made) !== want) continue;
    if (!best || made > new Date(best.createdAt)) best = note;
  }
  return best;
}

const MAX_ROWS = 3;

/**
 * The meetings worth a line right now, in order: what is on; if nothing is
 * on, the one that just ended (to start its note late); then what is next
 * today. Declined meetings are left out. At most three.
 *
 * @returns {Array<{meeting: object, when: 'now'|'ended'|'next'}>}
 */
export function rowsFrom(data, at = new Date()) {
  if (!data) return [];
  const going = (m) => m && m.response !== 'declined';
  const today = isoDay(at);
  const rows = (data.now || []).filter(going).map((meeting) => ({ meeting, when: 'now' }));
  if (rows.length === 0) {
    const ended = (data.recent || []).filter(going)[0];
    if (ended) rows.push({ meeting: ended, when: 'ended' });
  }
  for (const meeting of (data.next || []).filter(going)) {
    if (isoDay(new Date(meeting.start)) === today) rows.push({ meeting, when: 'next' });
  }
  return rows.slice(0, MAX_ROWS);
}

/** "2:30 PM" in the device's own format. */
export const clock = (value) => new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** "Now", "Ended 2:30 PM", "3:00 PM": the word in front of a row. */
export function whenLabel(row) {
  if (row.when === 'now') return 'Now';
  if (row.when === 'ended') return `Ended ${clock(row.meeting.end)}`;
  return clock(row.meeting.start);
}

/** "12 minutes", "3 hours", "2 days": how old the calendar is, for the quiet-calendar line. */
export function ageLabel(asOf, now = new Date()) {
  const ms = now.getTime() - new Date(asOf).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '';
  const min = Math.round(ms / 60000);
  if (min < 90) return `${Math.max(min, 1)} minute${min === 1 ? '' : 's'}`;
  const hours = Math.round(min / 60);
  if (hours < 36) return `${hours} hours`;
  return `${Math.round(hours / 24)} days`;
}
