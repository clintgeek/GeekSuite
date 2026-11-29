/**
 * node.test.js — @geeksuite/task-grammar under plain Node
 * (SUITE_REVIEW_2026-11 C1).
 *
 * The grammar's full behaviour tests live in TodoGeek's frontend suite
 * (see src/index.js) and run under vitest. But the package has three
 * consumers — TodoGeek's add box, NoteGeek's handwritten journal, AND the
 * basegeek gateway, which imports it under plain Node ESM — and vitest
 * forgives things Node does not (an import without its `.js`, a browser-only
 * global at module scope). This file is the package's own CI job: it loads the
 * public entry under Node and pins the contract cases a regression would
 * ship to all three places, including the 6 pm Central = UTC-midnight one.
 *
 * Run with: node --test packages/task-grammar/test/*.test.js
 */

// Pinned before any Date work: the 6 pm case only exists west of UTC.
process.env.TZ = 'America/Chicago';

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseTaskInput,
  parseTaskInputDetailed,
  buildRecurrenceRule,
  frequencyFromRecurrenceRule,
  toCreateInput,
  avoidUtcMidnight,
  localTimeZone,
} from '../src/index.js';

// Monday 2026-11-16, 09:00 in Chicago.
const NOW = new Date('2026-11-16T15:00:00Z');

test('the public entry loads under Node with every documented export', () => {
  for (const fn of [parseTaskInput, parseTaskInputDetailed, buildRecurrenceRule, frequencyFromRecurrenceRule, toCreateInput, avoidUtcMidnight, localTimeZone]) {
    assert.equal(typeof fn, 'function');
  }
});

const CASES = [
  ['Buy milk #home /tomorrow 9am !high', {
    content: 'Buy milk', tags: ['home'], priority: 1, hasTime: true, dueDate: '2026-11-17T15:00:00.000Z',
  }],
  // Plain-word dates are not read after "for": this is about Friday, not due on it.
  ['tickets for friday', { content: 'tickets for friday', dueDate: undefined }],
  // The signifier is the FIRST character only.
  ['Call Bob re: Q3-plan', { content: 'Call Bob re: Q3-plan', signifier: '*' }],
  ['pay rent ~blocked waiting on bank', { content: 'pay rent', blocked: true, blockedReason: 'waiting on bank' }],
  // Tag standard: kebab-case, `/` nests; `C#` is not a tag.
  ['learn C# #GeekSuite #home/garage', { tags: ['geek-suite', 'home/garage'] }],
];

for (const [line, expected] of CASES) {
  test(`parses ${ JSON.stringify(line) }`, () => {
    const got = parseTaskInput(line, { now: NOW });
    for (const [key, value] of Object.entries(expected)) {
      const actual = got[key] instanceof Date ? got[key].toISOString() : got[key];
      assert.deepEqual(actual, value, `${ key } of ${ JSON.stringify(line) }`);
    }
  });
}

test('(daily) becomes an RRULE that reads back as daily', () => {
  const got = parseTaskInput('water plants (daily)', { now: NOW });
  assert.equal(got.content, 'water plants');
  assert.match(got.recurrenceRule, /RRULE:FREQ=DAILY/);
  assert.equal(frequencyFromRecurrenceRule(got.recurrenceRule), 'daily');
});

test('6 pm Central is UTC midnight: a timed task is never sent as exactly midnight', () => {
  const parsed = parseTaskInput('Dinner /tomorrow 6pm', { now: NOW });
  const { input } = toCreateInput(parsed, { today: NOW, explicit: true, timeZone: 'America/Chicago' });
  const due = new Date(input.dueDate);
  assert.equal(input.hasDueTime, true);
  assert.notEqual(due.toISOString(), '2026-11-18T00:00:00.000Z');
  assert.equal(due.getTime() - Date.parse('2026-11-18T00:00:00.000Z'), 1000);
});

test('a date with no time is date-only, not an instant', () => {
  const parsed = parseTaskInput('Renew passport /tomorrow', { now: NOW });
  const { input } = toCreateInput(parsed, { today: NOW, explicit: true, timeZone: 'America/Chicago' });
  assert.equal(input.dueDate, '2026-11-17');
  assert.notEqual(input.hasDueTime, true);
});

test('a repeat typed without a time is date-only, anchored on its day (no phantom 9am)', () => {
  // Undated: today, date-only; DTSTART at today's UTC midnight, from `today`, not the real clock.
  const plain = toCreateInput(parseTaskInput('water plants (daily)', { now: NOW }), { today: NOW, explicit: true, timeZone: 'America/Chicago' }).input;
  assert.equal(plain.dueDate, '2026-11-16');
  assert.equal(plain.hasDueTime, false);
  assert.equal(plain.recurrenceRule, 'DTSTART:20261116T000000Z\nRRULE:FREQ=DAILY');
  // Dated, still no time.
  const dated = toCreateInput(parseTaskInput('bins /friday (weekly)', { now: NOW }), { today: NOW, explicit: true }).input;
  assert.equal(dated.dueDate, '2026-11-20');
  assert.equal(dated.hasDueTime, false);
  assert.equal(dated.recurrenceRule, 'DTSTART:20261120T000000Z\nRRULE:FREQ=WEEKLY');
  // Without `explicit` (NoteGeek) the value alone says date-only to the gateway's midnight rule.
  const noteGeek = toCreateInput(parseTaskInput('water plants (daily)', { now: NOW }), { today: NOW }).input;
  assert.equal(noteGeek.dueDate, '2026-11-16');
  assert.equal('hasDueTime' in noteGeek, false);
});

test('a repeat typed WITH a time keeps that instant as its anchor', () => {
  const { input } = toCreateInput(parseTaskInput('take meds /tomorrow 9pm (daily)', { now: NOW }), { today: NOW, explicit: true, timeZone: 'America/Chicago' });
  assert.equal(input.hasDueTime, true);
  assert.equal(new Date(input.dueDate).toISOString(), '2026-11-18T03:00:00.000Z');
  assert.equal(input.recurrenceRule, 'DTSTART:20261118T030000Z\nRRULE:FREQ=DAILY');
  assert.equal(input.timeZone, 'America/Chicago');
});

test('avoidUtcMidnight leaves every other instant alone', () => {
  const t = new Date('2026-11-17T15:30:00Z');
  assert.equal(avoidUtcMidnight(t).toISOString(), t.toISOString());
});

test('no date typed: today by default; no date at all for a caller that asks (undated, 2026-11-29)', () => {
  const day = '2026-11-16';
  assert.equal(day, `${NOW.getFullYear()}-${String(NOW.getMonth() + 1).padStart(2, '0')}-${String(NOW.getDate()).padStart(2, '0')}`, 'fixture: NOW is the 16th');
  const make = (line, options) => toCreateInput(parseTaskInput(line, { now: NOW }), { today: NOW, ...options }).input;

  // The default every other caller relies on (StartGeek, GeekDay, NoteGeek).
  assert.equal(make('buy stamps').dueDate, day);
  assert.equal(make('buy stamps', { explicit: true }).hasDueTime, false);

  // TodoGeek's add box: no date means no date, and no flag about a time.
  const undated = make('buy stamps #home', { undated: true, explicit: true });
  assert.equal(undated.dueDate, null);
  assert.equal('hasDueTime' in undated, false);
  assert.deepEqual(undated.tags, ['home']);

  // A typed date is kept; a note, an event and a repeat still belong to today.
  assert.equal(make('buy stamps /tomorrow', { undated: true }).dueDate, '2026-11-17');
  assert.equal(make('- gate code is 4471', { undated: true }).dueDate, day);
  assert.equal(make('@ dinner with the Hollands', { undated: true }).dueDate, day);
  const repeat = make('water plants (daily)', { undated: true });
  assert.equal(repeat.dueDate, day);
  assert.match(repeat.recurrenceRule, /DTSTART:20261116T000000Z/);
});
