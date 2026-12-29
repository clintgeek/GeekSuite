// The invite card (DAILY_USE_SPEC D4): the parser on its own, then a whole letter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInvite, findInvite, ICS_MAX_BYTES } from '../src/invite.js';
import { renderMessage } from '../src/message.js';

const ics = (event, { method = 'REQUEST' } = {}) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...(method ? [`METHOD:${method}`] : []), 'BEGIN:VEVENT', ...event, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
const UTC = 'DTSTART:20261217T180000Z';

test('invite: every field, unfolded and unescaped; the time zone kept as written', () => {
  const text = [
    'BEGIN:VCALENDAR', 'METHOD:REQUEST',
    'BEGIN:VTIMEZONE', 'TZID:Europe/London', 'BEGIN:STANDARD', 'DTSTART:19961027T020000', 'RRULE:FREQ=YEARLY', 'END:STANDARD', 'END:VTIMEZONE',
    'BEGIN:VEVENT', 'DTSTART;TZID="Europe/London":20261217T180000', 'DTEND;TZID=Europe/London:20261217T193000',
    'SUMMARY;LANGUAGE=en:Winter conc', ' ert\\, part 1\\; a\\\\b\\nBring a coat', 'LOCATION:Main hall',
    'ORGANIZER;CN="Smith: Jo; Office";ROLE=CHAIR:MAILTO:jo@example.test',
    'BEGIN:VALARM', 'SUMMARY:Alarm', 'RRULE:x', 'END:VALARM', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART:20270101T000000Z', 'RRULE:FREQ=DAILY', 'STATUS:CANCELLED', 'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  assert.deepEqual(parseInvite(text), {
    method: 'REQUEST', summary: 'Winter concert, part 1; a\\b\nBring a coat', location: 'Main hall',
    organizer: { name: 'Smith: Jo; Office', address: 'jo@example.test' },
    start: '2026-12-17T18:00:00', end: '2026-12-17T19:30:00', kind: 'wall', tz: 'Europe/London', repeats: false, cancelled: false,
  });
});

test('invite: the three kinds of time', () => {
  const pick = (...event) => { const i = parseInvite(ics(event)); return i && [i.kind, i.start, i.end, i.tz]; };
  assert.deepEqual(pick(UTC, 'DTEND:20261217T190000Z'), ['utc', '2026-12-17T18:00:00Z', '2026-12-17T19:00:00Z', null]);
  assert.deepEqual(pick('DTSTART:20261217T180000'), ['wall', '2026-12-17T18:00:00', null, null]);
  assert.deepEqual(pick('DTSTART;VALUE=DATE:20261217', 'DTEND;VALUE=DATE:20261219'), ['date', '2026-12-17', '2026-12-19', null]);
  // An end that cannot be told in the start's own terms, or is not after it, is left out.
  assert.deepEqual(pick('DTSTART;TZID=Europe/London:20261217T180000', 'DTEND;TZID=Asia/Tokyo:20261218T180000')[2], null);
  assert.deepEqual(pick(UTC, 'DTEND:20261217T190000')[2], null);
  assert.deepEqual(pick(UTC, 'DTEND:20261217T170000Z')[2], null);
  // A zone name with markup, or too long, is dropped.
  assert.equal(pick('DTSTART;TZID=<b>x</b>:20261217T180000')[3], null);
  assert.equal(pick(`DTSTART;TZID=${'x'.repeat(65)}:20261217T180000`)[3], null);
  assert.equal(pick('DTSTART;TZID=Eastern Standard Time:20261217T180000')[3], 'Eastern Standard Time');
});

test('invite: cancelled by method or by status; repeats by RRULE; long text is cut', () => {
  assert.equal(parseInvite(ics([UTC], { method: 'CANCEL' })).cancelled, true);
  assert.equal(parseInvite(ics([UTC, 'STATUS:CANCELLED'])).cancelled, true);
  assert.equal(parseInvite(ics([UTC, 'RRULE:FREQ=WEEKLY'])).repeats, true);
  const long = parseInvite(ics([UTC, `SUMMARY:${'\u{1F384}'.repeat(400)}`, `LOCATION:${'y'.repeat(400)}`], { method: null }));
  assert.equal(Array.from(long.summary).length, 300);
  assert.equal(long.location.length, 300);
  assert.equal(long.method, null);
});

test('invite: what is not one is null, and nothing throws', () => {
  for (const bad of [
    undefined, null, 7, {}, '', 'hello', 'BEGIN:VEVENT', ':::;;;="', 'BEGIN:VCALENDAR\r\nEND:VCALENDAR',
    ics([]), ics(['SUMMARY:no start']), ics(['DTSTART:']), ics(['DTSTART:20260231T100000Z']), ics(['DTSTART:20261217T250000Z']),
    ics(['DTSTART:soon']), ics(['DTSTART;TZID="Europe:20261217T180000']), ics(['__PROTO__:x', 'CONSTRUCTOR:y']),
    `${ics([UTC])}${' '.repeat(ICS_MAX_BYTES)}`,
  ]) assert.equal(parseInvite(bad), null, JSON.stringify(bad)?.slice(0, 80));
});

const letter = (type, body, extra = '') => Buffer.from(`From: a@example.test\r\nTo: b@example.test\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b"\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nhi\r\n--b\r\nContent-Type: ${type}\r\n${extra}\r\n${body}\r\n--b--\r\n`, 'latin1');

test('invite: found in a text/calendar part in its own charset, and in an attached .ics; the file stays listed', async () => {
  const part = await renderMessage(letter('text/calendar; method=REQUEST; charset=iso-8859-1', ics([UTC, 'SUMMARY:Caf\u00e9'])));
  assert.equal(part.invite.summary, 'Caf\u00e9');
  const file = await renderMessage(letter('application/octet-stream; name="a.ICS"', ics([UTC, 'SUMMARY:File']), 'Content-Disposition: attachment; filename="a.ICS"\r\n'));
  assert.equal(file.invite.summary, 'File');
  assert.deepEqual(file.attachments.map((a) => a.filename), ['a.ICS']);
  const none = await renderMessage(letter('text/csv', ics([UTC])));
  assert.equal(none.invite, null);
  assert.equal(none.unsubscribe, null);
});

test('invite: a calendar part over 256 KB is not read', () => {
  const content = Buffer.concat([Buffer.from(ics([UTC])), Buffer.from('\u00e9'.repeat(ICS_MAX_BYTES / 2))]); // two bytes each: counted in bytes, not in characters
  assert.equal(findInvite([{ contentType: 'text/calendar', content }]), null);
  assert.ok(findInvite([{ contentType: 'text/calendar', content: content.subarray(0, 2000) }]));
});
