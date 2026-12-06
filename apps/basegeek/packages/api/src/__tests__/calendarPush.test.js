/**
 * calendarPush.test.js — POST /api/calendar/push (DOCS/CALENDAR_PUSH_SPEC.md).
 *
 * An outside source (Hammerspoon on the owner's Mac) pushes a window of his
 * calendar with an API key that can do that and nothing else. Each push
 * replaces its window: a repeat changes nothing, a missing meeting is gone,
 * a missed push costs nothing, and a bad push changes nothing at all.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, jest } from '@jest/globals';
import request from 'supertest';
import express from 'express';

const { default: APIKey, DEFAULT_KEY_PERMISSIONS } = await import('../models/APIKey.js');
const { CalendarEvent, CalendarFeed } = await import('../models/Calendar.js');
const { default: calendarRoutes, CALENDAR_PUSH_PERMISSION } = await import('../routes/calendar.js');
const { seriesKeyOf, readPush, MAX_ATTENDEES, RETAIN_DAYS, MAX_CLOCK_SKEW_MS, applyPush } = await import('../services/calendarPush.js');
const { connectAIGeekDB, getAIGeekConnection } = await import('../config/database.js');
const { VALID_PERMISSIONS, DEFAULT_PERMISSIONS } = await import('../../scripts/mint-api-key.js');

const OWNER = '64b000000000000000000001';
const OTHER = '64b000000000000000000002';

function buildApp() {
  const app = express();
  app.use('/api/calendar', express.json({ limit: '512kb' }));
  app.use('/api/calendar', calendarRoutes);
  return app;
}

let app;
let seq = 0;
async function keyFor(owner, permissions = [CALENDAR_PUSH_PERMISSION]) {
  const { apiKey, keyPrefix, keyHash } = APIKey.generateAPIKey();
  await APIKey.create({ keyHash, keyPrefix, name: `calendar key ${seq++}`, appName: 'hammerspoon', createdBy: owner, permissions });
  return apiKey;
}

// Days counted from two weeks ago: a push may not say it was sent in the
// future, and a meeting older than the retention time is dropped.
const DAY_ZERO = Math.floor(Date.now() / 86400000 - 15) * 86400000;
const at = (day, hour, min = 0) => new Date(DAY_ZERO + day * 86400000 + hour * 3600000 + min * 60000).toISOString();
const WINDOW = { from: at(7, 6), to: at(10, 6) };

const event = (over = {}) => ({
  id: 'SERIES-A:2026-12-07T17:00:00Z',
  seriesId: 'SERIES-A',
  seriesKey: 'key-platform-sync',
  detached: false,
  occurrence: at(7, 17),
  title: 'Platform sync',
  start: at(7, 17),
  end: at(7, 17, 30),
  allDay: false,
  response: 'accepted',
  calendar: 'Calendar',
  location: 'Microsoft Teams Meeting',
  joinURL: 'https://teams.example.com/l/meetup-join/abc',
  organizer: { name: 'Dana Reyes', email: 'Dana.Reyes@Example.com' },
  attendees: [
    { name: 'Dana Reyes', email: 'dana.reyes@example.com', status: 'accepted' },
    { name: 'The Owner', email: 'owner@example.com', status: 'accepted', me: true },
    { name: 'Sam Okafor', email: 'sam.okafor@example.com', status: 'pending' },
  ],
  people: { count: 3 },
  ...over,
});

const ONE_ON_ONE = event({
  id: 'SERIES-B:2026-12-08T15:00:00Z', seriesId: 'SERIES-B', seriesKey: 'key-kin-1on1', occurrence: at(8, 15),
  title: 'Kin / Owner 1:1', start: at(8, 15), end: at(8, 15, 30),
});

const push = (events, over = {}) => ({
  source: 'hammerspoon', sentAt: at(7, 14), timeZone: 'America/Chicago', window: WINDOW, events, ...over,
});

const send = (key, body) => request(app).post('/api/calendar/push').set('Authorization', `Bearer ${key}`).send(body);
const stored = async (owner = OWNER) => (await CalendarEvent.find({ owner }).sort({ start: 1 }).lean());

beforeAll(async () => {
  await connectAIGeekDB();
  app = buildApp();
}, 60000);

afterEach(async () => {
  await Promise.all([APIKey.deleteMany({}), CalendarEvent.deleteMany({}), CalendarFeed.deleteMany({})]);
});

afterAll(async () => {
  await getAIGeekConnection().close();
});

describe('who may push', () => {
  it('no key: 401, and nothing is stored', async () => {
    const res = await request(app).post('/api/calendar/push').send(push([event()]));
    expect(res.status).toBe(401);
    expect(await CalendarEvent.countDocuments({})).toBe(0);
  });

  it('a key minted for AI calls is refused: 403', async () => {
    const key = await keyFor(OWNER, [...DEFAULT_KEY_PERMISSIONS]);
    const res = await send(key, push([event()]));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');
    expect(await CalendarEvent.countDocuments({})).toBe(0);
  });

  it('calendar:push is a real permission, and never a default one', () => {
    expect(VALID_PERMISSIONS).toContain(CALENDAR_PUSH_PERMISSION);
    expect(DEFAULT_KEY_PERMISSIONS).not.toContain(CALENDAR_PUSH_PERMISSION);
    expect(DEFAULT_PERMISSIONS).not.toContain(CALENDAR_PUSH_PERMISSION);
  });

  it('a calendar key cannot be minted with a made-up permission', async () => {
    await expect(keyFor(OWNER, ['calendar:everything'])).rejects.toThrow(/Invalid permission/);
  });
});

describe('a push', () => {
  it('stores the meetings under the key\'s owner, and says how many', async () => {
    const key = await keyFor(OWNER);
    const res = await send(key, push([event(), ONE_ON_ONE]));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, received: 2, removed: 0 });
    const rows = await stored();
    expect(rows.map((r) => r.title)).toEqual(['Platform sync', 'Kin / Owner 1:1']);
    expect(rows[0]).toMatchObject({
      owner: OWNER, source: 'hammerspoon', eventId: 'SERIES-A:2026-12-07T17:00:00Z',
      seriesId: 'SERIES-A', seriesKey: seriesKeyOf('Platform sync', 'dana.reyes@example.com'), detached: false,
      response: 'accepted', attendeeCount: 3, attendeesTruncated: false,
    });
    expect(rows[0].occurrence.toISOString()).toBe(at(7, 17));
    // Emails are compared as written by nobody: lowercased on the way in.
    expect(rows[0].organizer.email).toBe('dana.reyes@example.com');
    expect(rows[0].attendees.find((a) => a.me).email).toBe('owner@example.com');
  });

  it('the same push again changes nothing', async () => {
    const key = await keyFor(OWNER);
    await send(key, push([event(), ONE_ON_ONE]));
    const res = await send(key, push([event(), ONE_ON_ONE]));
    expect(res.body).toEqual({ ok: true, received: 2, removed: 0 });
    expect(await CalendarEvent.countDocuments({})).toBe(2);
  });

  it('a meeting missing from the next push is gone; one outside the window is kept', async () => {
    const key = await keyFor(OWNER);
    const lastWeek = event({ id: 'SERIES-A:2026-12-01T17:00:00Z', occurrence: at(1, 17), start: at(1, 17), end: at(1, 17, 30) });
    await send(key, push([lastWeek], { sentAt: at(1, 14), window: { from: at(1, 6), to: at(4, 6) } }));
    await send(key, push([event(), ONE_ON_ONE]));
    const res = await send(key, push([event()], { sentAt: at(7, 15) }));
    expect(res.body).toEqual({ ok: true, received: 1, removed: 1 });
    expect((await stored()).map((r) => r.eventId)).toEqual(['SERIES-A:2026-12-01T17:00:00Z', 'SERIES-A:2026-12-07T17:00:00Z']);
  });

  it('an empty push clears its window', async () => {
    const key = await keyFor(OWNER);
    await send(key, push([event(), ONE_ON_ONE]));
    const res = await send(key, push([], { sentAt: at(7, 15) }));
    expect(res.body).toEqual({ ok: true, received: 0, removed: 2 });
    expect(await CalendarEvent.countDocuments({})).toBe(0);
  });

  it('a moved meeting comes back with a new id and the SAME series key and original slot', async () => {
    const key = await keyFor(OWNER);
    await send(key, push([event()]));
    const moved = event({
      id: 'DETACHED-9:2026-12-07T17:00:00Z', seriesId: null, detached: true,
      start: at(7, 19), end: at(7, 19, 30),
    });
    await send(key, push([moved], { sentAt: at(7, 15) }));
    const rows = await stored();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ eventId: 'DETACHED-9:2026-12-07T17:00:00Z', seriesId: null, detached: true, seriesKey: seriesKeyOf('Platform sync', 'dana.reyes@example.com') });
    expect(rows[0].occurrence.toISOString()).toBe(at(7, 17));
    expect(rows[0].start.toISOString()).toBe(at(7, 19));
  });

  it('a push older than the one already held is ignored', async () => {
    const key = await keyFor(OWNER);
    await send(key, push([event(), ONE_ON_ONE], { sentAt: at(7, 15) }));
    const res = await send(key, push([event()], { sentAt: at(7, 14) }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, received: 1, removed: 0, ignored: 'older_than_stored' });
    expect(await CalendarEvent.countDocuments({})).toBe(2);
  });

  it('one person\'s push never touches another\'s calendar', async () => {
    const mine = await keyFor(OWNER);
    const theirs = await keyFor(OTHER);
    await send(mine, push([event(), ONE_ON_ONE]));
    await send(theirs, push([], { sentAt: at(7, 16) }));
    expect(await stored()).toHaveLength(2);
    expect(await stored(OTHER)).toHaveLength(0);
  });

  it('a long invite list is capped, and says so with the true number', async () => {
    const key = await keyFor(OWNER);
    const crowd = Array.from({ length: 80 }, (_, i) => ({ name: `Person ${i}`, email: `p${i}@example.com` }));
    await send(key, push([event({ attendees: crowd, people: { count: 339 } })]));
    const [row] = await stored();
    expect(row.attendees).toHaveLength(MAX_ATTENDEES);
    expect(row.attendeesTruncated).toBe(true);
    expect(row.attendeeCount).toBe(339);
  });

  it('keeps only what it knows: extra fields are ignored, and a join link is never stored', async () => {
    const key = await keyFor(OWNER);
    const res = await send(key, push([event({ duration: 30, meetingType: 'Teams', mine: false, response: 'declined' })]));
    expect(res.status).toBe(200);
    const [row] = await stored();
    // The link can carry the meeting's id and passcode; nothing here needs it.
    expect(row).not.toHaveProperty('joinURL');
    expect(JSON.stringify(row)).not.toContain('teams.example.com');
    expect(row.response).toBe('unknown');
    expect(row).not.toHaveProperty('meetingType');
  });

  it('a link in the location is taken out, whatever sends it', () => {
    const where = (location) => readPush(push([event({ location })])).push.events[0].location;
    expect(where('https://zoom.example.com/j/123?pwd=abc')).toBeNull();
    expect(where('Room 4 https://meet.example.com/abc-defg (or HTTP://x.example/y)')).toBe('Room 4 (or');
    expect(where('msteams://l/meetup-join/abc')).toBeNull();
    expect(where('Microsoft Teams Meeting')).toBe('Microsoft Teams Meeting');
  });

  it('a work calendar is kept about a month, not a year', () => {
    expect(RETAIN_DAYS).toBe(35);
  });

  it('old meetings are dropped after the retention time', async () => {
    const old = new Date(Date.now() - (RETAIN_DAYS + 5) * 86400000);
    await CalendarEvent.create({ owner: OWNER, source: 'hammerspoon', eventId: 'ancient', start: old, end: old, pushedAt: old });
    await applyPush(OWNER, readPush(push([event()])).push);
    expect((await stored()).map((r) => r.eventId)).toEqual(['SERIES-A:2026-12-07T17:00:00Z']);
  });
});

describe('a bad push changes nothing', () => {
  const cases = [
    ['no sentAt', (b) => { delete b.sentAt; }, /sentAt is required/],
    ['a window that ends before it starts', (b) => { b.window = { from: at(9, 6), to: at(7, 6) }; }, /window\.to must be after/],
    ['a window months wide', (b) => { b.window = { from: at(1, 6), to: new Date(Date.UTC(2027, 5, 1)).toISOString() }; }, /wider than/],
    ['an event with no id', (b) => { delete b.events[1].id; }, /events\[1\]\.id is required/],
    ['an event with a start that is not a date', (b) => { b.events[1].start = 'tomorrow'; }, /events\[1\]\.start must be an ISO 8601 time/],
    ['a date with no time', (b) => { b.events[1].start = '2026-11-08'; }, /events\[1\]\.start must be an ISO 8601 time/],
    ['a time with no zone', (b) => { b.sentAt = '2026-11-07T15:00:00'; }, /sentAt must be an ISO 8601 time/],
    ['a date in words', (b) => { b.window.from = 'Nov 7, 2026'; }, /window\.from must be an ISO 8601 time/],
    ['a meeting after the window', (b) => { b.events[1].start = at(12, 15); b.events[1].end = at(12, 16); }, /events\[1\] is outside the window/],
    ['a meeting before the window', (b) => { b.events[0].start = at(5, 15); b.events[0].end = at(5, 16); }, /events\[0\] is outside the window/],
    ['a sentAt in the future', (b) => { b.sentAt = new Date(Date.now() + MAX_CLOCK_SKEW_MS + 60000).toISOString(); }, /sentAt is in the future/],
    ['an event that ends before it starts', (b) => { b.events[0].end = at(7, 16); }, /events\[0\]\.end is before/],
    ['the same id twice', (b) => { b.events[1].id = b.events[0].id; }, /in this push twice/],
    ['events that is not a list', (b) => { b.events = 'none'; }, /events must be a list/],
  ];
  it.each(cases)('%s: 400, and the stored calendar is as it was', async (_name, breakIt, message) => {
    const key = await keyFor(OWNER);
    await send(key, push([event(), ONE_ON_ONE]));
    const body = JSON.parse(JSON.stringify(push([event({ title: 'Renamed' }), ONE_ON_ONE], { sentAt: at(7, 15) })));
    breakIt(body);
    const res = await send(key, body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_PUSH');
    expect(res.body.error.message).toMatch(message);
    expect((await stored()).map((r) => r.title)).toEqual(['Platform sync', 'Kin / Owner 1:1']);
  });
});

describe('review 2026-12-06: order, races and clocks', () => {
  afterEach(() => jest.restoreAllMocks());

  it('a meeting that straddles an edge of the window is in; one that only touches it is out', () => {
    expect(readPush(push([
      event({ id: 'late', start: at(10, 5), end: at(10, 7) }),
      event({ id: 'early', start: at(7, 5), end: at(7, 7) }),
    ])).ok).toBe(true);
    // The same rule the stored calendar is cleared by: start < to and end > from.
    expect(readPush(push([event({ id: 'starts-at-to', start: at(10, 6), end: at(10, 7) })])).error).toMatch(/outside the window/);
    expect(readPush(push([event({ id: 'ends-at-from', start: at(7, 5), end: at(7, 6) })])).error).toMatch(/outside the window/);
  });

  it('whatever a push is allowed to store, a later push can remove', async () => {
    const edge = event({ id: 'edge', start: at(10, 5), end: at(10, 7) });
    await applyPush(OWNER, readPush(push([edge])).push);
    const res = await applyPush(OWNER, readPush(push([], { sentAt: at(7, 15) })).push);
    expect(res.removed).toBe(1);
    expect(await stored()).toEqual([]);
  });

  it('a clock a little ahead is fine; one far ahead is refused, so it cannot outrank every later push', () => {
    const now = new Date(at(7, 14));
    expect(readPush(push([], { sentAt: at(7, 14, 4) }), { now }).ok).toBe(true);
    expect(readPush(push([], { sentAt: at(7, 14, 6) }), { now })).toEqual({ ok: false, error: expect.stringMatching(/future/) });
  });

  it('a time with an offset is the same instant as its Z form', () => {
    const local = (iso, tail) => new Date(new Date(iso).getTime() - 6 * 3600000).toISOString().replace(/\.000Z$/, tail);
    const read = readPush(push([event({ start: local(at(7, 17), '-06:00'), end: local(at(7, 17, 30), '.500-06:00') })]));
    expect(read.ok).toBe(true);
    expect(read.push.events[0].start.toISOString()).toBe(at(7, 17));
  });

  it('a write that fails removes nothing: the window is never wiped', async () => {
    const key = await keyFor(OWNER);
    await send(key, push([event(), ONE_ON_ONE]));
    jest.spyOn(CalendarEvent, 'bulkWrite').mockRejectedValueOnce(new Error('disk'));
    const res = await send(key, push([event({ id: 'NEW', title: 'New one' })], { sentAt: at(7, 15) }));
    expect(res.status).toBe(500);
    expect((await stored()).map((r) => r.title)).toEqual(['Platform sync', 'Kin / Owner 1:1']);
    // It did not count as a push: the feed still says the earlier one.
    const feed = await request(app).get('/api/calendar/feed').set('Authorization', `Bearer ${key}`);
    expect(feed.body.feeds[0].sentAt).toBe(at(7, 14));
    // And the same push, sent again, goes through.
    const again = await send(key, push([event({ id: 'NEW', title: 'New one' })], { sentAt: at(7, 15) }));
    expect(again.body).toEqual({ ok: true, received: 1, removed: 2 });
  });

  it('two pushes at once, the older one arriving second: the newer one wins', async () => {
    const key = await keyFor(OWNER);
    const newer = push([event({ title: 'Newer' })], { sentAt: at(7, 16) });
    const older = push([event({ title: 'Older' }), ONE_ON_ONE], { sentAt: at(7, 15) });
    const [a, b] = await Promise.all([send(key, newer), send(key, older)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect((await stored()).map((r) => r.title)).toEqual(['Newer']);
    const feed = await CalendarFeed.findOne({ owner: OWNER }).lean();
    expect(feed.sentAt.toISOString()).toBe(at(7, 16));
  });

  it('two pushes at once, the older one arriving first: still the newer one', async () => {
    const key = await keyFor(OWNER);
    const newer = push([event({ title: 'Newer' })], { sentAt: at(7, 16) });
    const older = push([event({ title: 'Older' }), ONE_ON_ONE], { sentAt: at(7, 15) });
    await Promise.all([send(key, older), send(key, newer)]);
    expect((await stored()).map((r) => r.title)).toEqual(['Newer']);
    expect((await CalendarFeed.findOne({ owner: OWNER }).lean()).sentAt.toISOString()).toBe(at(7, 16));
  });

  it('a newer push that claimed the feed from another process stops this one removing anything', async () => {
    await applyPush(OWNER, readPush(push([event(), ONE_ON_ONE])).push);
    // Another process claims the feed for a newer push while this one writes.
    const real = CalendarEvent.bulkWrite.bind(CalendarEvent);
    jest.spyOn(CalendarEvent, 'bulkWrite').mockImplementationOnce(async (...args) => {
      const out = await real(...args);
      await CalendarFeed.updateOne({ owner: OWNER, source: 'hammerspoon' }, { $set: { claimed: new Date(at(7, 18)) } });
      return out;
    });
    const result = await applyPush(OWNER, readPush(push([event()], { sentAt: at(7, 15) })).push);
    expect(result.applied).toBe(false);
    expect((await stored()).map((r) => r.title)).toEqual(['Platform sync', 'Kin / Owner 1:1']);
    // And a push older than that claim is refused outright.
    expect((await applyPush(OWNER, readPush(push([], { sentAt: at(7, 17) })).push)).applied).toBe(false);
  });

  it('there is only ever one feed per source, however the pushes arrive', async () => {
    const key = await keyFor(OWNER);
    await Promise.all([15, 16, 17, 18].map((h) => send(key, push([event()], { sentAt: at(7, h) }))));
    expect(await CalendarFeed.countDocuments({ owner: OWNER })).toBe(1);
  });
});

describe('review 2026-12-06: who the owner is, and the series key', () => {
  it('the series key is computed here, by the agreed recipe, whatever the sender says', () => {
    expect(seriesKeyOf('  Platform   Sync ', 'dana.reyes@example.com')).toBe('771ad779269dbbdf');
    expect(seriesKeyOf('PLATFORM sync', 'Dana.Reyes@Example.com')).toBe('771ad779269dbbdf');
    const read = readPush(push([event({ title: '  Platform   Sync ', seriesKey: 'something-else' })]));
    expect(read.push.events[0].seriesKey).toBe('771ad779269dbbdf');
    expect(seriesKeyOf('Platform sync', null)).not.toBe('771ad779269dbbdf');
  });

  it('with ownerEmails, "me" is decided by address: attendees and the organiser alike', () => {
    const wrong = event({
      organizer: { name: 'The Owner', email: 'Owner@Example.com' },
      attendees: [
        { name: 'Dana Reyes', email: 'dana.reyes@example.com', me: true }, // the calendar's flag, on the wrong person
        { name: 'The Owner', email: 'owner@example.com' },
        { name: 'No Address', me: true },
      ],
    });
    const e = readPush(push([wrong], { ownerEmails: ['OWNER@example.com', ' owner@example.com '] })).push.events[0];
    expect(e.attendees.map((p) => p.me)).toEqual([false, true, false]);
    expect(e.organizer.me).toBe(true);
  });

  it('without ownerEmails the sender\'s flag stands', () => {
    const e = readPush(push([event()])).push.events[0];
    expect(e.attendees.map((p) => p.me)).toEqual([false, true, false]);
  });

  it('ownerEmails are kept with the feed and never returned by GET /feed', async () => {
    const key = await keyFor(OWNER);
    await send(key, push([event()], { ownerEmails: ['owner@example.com'] }));
    expect((await CalendarFeed.findOne({ owner: OWNER }).lean()).ownerEmails).toEqual(['owner@example.com']);
    const res = await request(app).get('/api/calendar/feed').set('Authorization', `Bearer ${key}`);
    expect(JSON.stringify(res.body)).not.toContain('owner@example.com');
  });

  it('ownerEmails that is not a list is refused', () => {
    expect(readPush(push([], { ownerEmails: 'owner@example.com' }))).toEqual({ ok: false, error: 'ownerEmails must be a list' });
  });
});

describe('GET /api/calendar/feed', () => {
  it('says when the source last spoke and for which window, and nothing about the meetings', async () => {
    const key = await keyFor(OWNER);
    await send(key, push([event(), ONE_ON_ONE]));
    const res = await request(app).get('/api/calendar/feed').set('Authorization', `Bearer ${key}`);
    expect(res.status).toBe(200);
    expect(res.body.feeds).toHaveLength(1);
    expect(res.body.feeds[0]).toMatchObject({
      source: 'hammerspoon', sentAt: at(7, 14), timeZone: 'America/Chicago', events: 2,
      window: { from: at(7, 6), to: at(10, 6) },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/Platform sync|Dana|example\.com/);
  });

  it('another person\'s key sees no feed', async () => {
    await send(await keyFor(OWNER), push([event()]));
    const res = await request(app).get('/api/calendar/feed').set('Authorization', `Bearer ${await keyFor(OTHER)}`);
    expect(res.body.feeds).toEqual([]);
  });
});
