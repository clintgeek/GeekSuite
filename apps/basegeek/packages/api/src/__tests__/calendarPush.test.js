/**
 * calendarPush.test.js — POST /api/calendar/push (DOCS/CALENDAR_PUSH_SPEC.md).
 *
 * An outside source (Hammerspoon on the owner's Mac) pushes a window of his
 * calendar with an API key that can do that and nothing else. Each push
 * replaces its window: a repeat changes nothing, a missing meeting is gone,
 * a missed push costs nothing, and a bad push changes nothing at all.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from '@jest/globals';
import request from 'supertest';
import express from 'express';

const { default: APIKey, DEFAULT_KEY_PERMISSIONS } = await import('../models/APIKey.js');
const { CalendarEvent, CalendarFeed } = await import('../models/Calendar.js');
const { default: calendarRoutes, CALENDAR_PUSH_PERMISSION } = await import('../routes/calendar.js');
const { readPush, MAX_ATTENDEES, RETAIN_DAYS, applyPush } = await import('../services/calendarPush.js');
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

const at = (day, hour, min = 0) => new Date(Date.UTC(2026, 11, day, hour, min)).toISOString();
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
      seriesId: 'SERIES-A', seriesKey: 'key-platform-sync', detached: false,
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
    expect(rows[0]).toMatchObject({ eventId: 'DETACHED-9:2026-12-07T17:00:00Z', seriesId: null, detached: true, seriesKey: 'key-platform-sync' });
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

  it('keeps only what it knows: extra fields are ignored, a non-web join link is dropped', async () => {
    const key = await keyFor(OWNER);
    const res = await send(key, push([event({ duration: 30, meetingType: 'Teams', mine: false, joinURL: 'javascript:alert(1)', response: 'declined' })]));
    expect(res.status).toBe(200);
    const [row] = await stored();
    expect(row.joinURL).toBeNull();
    expect(row.response).toBe('unknown');
    expect(row).not.toHaveProperty('meetingType');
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
    ['an event with a start that is not a date', (b) => { b.events[1].start = 'tomorrow'; }, /events\[1\]\.start is not a date/],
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
