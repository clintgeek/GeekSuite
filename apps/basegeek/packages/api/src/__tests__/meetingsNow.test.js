/**
 * meetingsNow.test.js — what is on the signed-in person's calendar around a
 * moment (graphql/calendar). The rules that matter:
 *   1. only the caller's own meetings;
 *   2. now / next / recent are told apart by the asked moment, all-day
 *      entries left out;
 *   3. a calendar that has gone quiet says so (stale), and so does none;
 *   4. signed out is UNAUTHENTICATED, not an empty calendar.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from '@jest/globals';

const { CalendarEvent, CalendarFeed } = await import('../models/Calendar.js');
const { resolvers, STALE_AFTER_MS } = await import('../graphql/calendar/resolvers.js');
const { readPush, applyPush, seriesKeyOf } = await import('../services/calendarPush.js');
const { connectAIGeekDB, getAIGeekConnection } = await import('../config/database.js');
const { typeDefs, resolvers: allResolvers } = await import('../graphql/index.js');
const { ApolloServer } = await import('@apollo/server');

const ME = '64b000000000000000000001';
const OTHER = '64b000000000000000000002';
const ctx = (id) => ({ user: { id } });
const { meetingsNow } = resolvers.Query;

// Days counted from two weeks ago: a push may not say it was sent in the
// future, and a meeting older than the retention time is dropped.
const DAY_ZERO = Math.floor(Date.now() / 86400000 - 15) * 86400000;
const at = (day, hour, min = 0) => new Date(DAY_ZERO + day * 86400000 + hour * 3600000 + min * 60000).toISOString();
const ev = (id, title, start, end, over = {}) => ({
  id, title, start, end, seriesId: 'S', seriesKey: `key-${id}`, occurrence: start, response: 'accepted',
  organizer: { name: 'Dana Reyes', email: 'dana@example.com' },
  attendees: [
    { name: 'Dana Reyes', email: 'dana@example.com', status: 'accepted' },
    { name: 'The Owner', email: 'owner@example.com', me: true },
  ],
  people: { count: 2 },
  ...over,
});

async function pushFor(owner, events, sentAt = new Date(), source = 'hammerspoon') {
  const read = readPush({
    source, sentAt: sentAt.toISOString(), timeZone: 'America/Chicago',
    window: { from: at(7, 6), to: at(10, 6) }, events,
  });
  if (!read.ok) throw new Error(read.error);
  await applyPush(owner, read.push);
}

const DAY = [
  ev('standup', 'Standup', at(7, 15), at(7, 15, 30)),
  ev('sync', 'Platform sync', at(7, 17), at(7, 17, 30)),
  ev('overlap', 'Incident review', at(7, 17, 15), at(7, 18)),
  ev('kin', 'Kin / Owner 1:1', at(7, 19), at(7, 19, 30), { seriesId: null, detached: true }),
  ev('review', 'Project review', at(8, 16), at(8, 17), { seriesId: null }),
  ev('offsite', 'Offsite', at(7, 6), at(8, 6), { allDay: true }),
];

beforeAll(async () => { await connectAIGeekDB(); }, 60000);
afterEach(async () => { await Promise.all([CalendarEvent.deleteMany({}), CalendarFeed.deleteMany({})]); });
afterAll(async () => { await getAIGeekConnection().close(); });

describe('meetingsNow', () => {
  it('tells what is on, what is next and what just ended, and leaves all-day entries out', async () => {
    await pushFor(ME, DAY);
    const res = await meetingsNow(null, { at: at(7, 17, 20), limit: 3 }, ctx(ME));
    expect(res.now.map((m) => m.title)).toEqual(['Platform sync', 'Incident review']);
    expect(res.next.map((m) => m.title)).toEqual(['Kin / Owner 1:1', 'Project review']);
    expect(res.recent.map((m) => m.title)).toEqual([]);
    const after = await meetingsNow(null, { at: at(7, 15, 45) }, ctx(ME));
    expect(after.now).toEqual([]);
    expect(after.recent.map((m) => m.title)).toEqual(['Standup']);
    expect(after.next.map((m) => m.title)).toEqual(['Platform sync', 'Incident review', 'Kin / Owner 1:1']);
    expect(JSON.stringify([res, after])).not.toContain('Offsite');
  });

  it('a meeting is over the moment it ends, and on from the moment it starts', async () => {
    await pushFor(ME, DAY);
    expect((await meetingsNow(null, { at: at(7, 17) }, ctx(ME))).now.map((m) => m.title)).toEqual(['Platform sync']);
    expect((await meetingsNow(null, { at: at(7, 17, 30) }, ctx(ME))).now.map((m) => m.title)).toEqual(['Incident review']);
  });

  it('hands over what a note needs: the people, who is me, the series key, the original slot', async () => {
    await pushFor(ME, DAY);
    const [kin] = (await meetingsNow(null, { at: at(7, 19, 5) }, ctx(ME))).now;
    expect(kin).toMatchObject({
      id: 'kin', title: 'Kin / Owner 1:1', response: 'accepted', seriesKey: seriesKeyOf('Kin / Owner 1:1', 'dana@example.com'), seriesId: null, attendeeCount: 2,
      // A moved occurrence has lost its series id and is still a recurring meeting.
      recurring: true,
    });
    expect(new Date(kin.occurrence).toISOString()).toBe(at(7, 19));
    expect(kin.attendees).toEqual([
      { name: 'Dana Reyes', email: 'dana@example.com', me: false, status: 'accepted' },
      { name: 'The Owner', email: 'owner@example.com', me: true, status: null },
    ]);
    const next = (await meetingsNow(null, { at: at(7, 19, 5) }, ctx(ME))).next;
    expect(next[0]).toMatchObject({ title: 'Project review', recurring: false });
  });

  it('limit is honoured and bounded', async () => {
    await pushFor(ME, DAY);
    expect((await meetingsNow(null, { at: at(7, 6), limit: 1 }, ctx(ME))).next).toHaveLength(1);
    expect((await meetingsNow(null, { at: at(7, 6), limit: 0 }, ctx(ME))).next).toEqual([]);
    expect((await meetingsNow(null, { at: at(7, 6), limit: 999 }, ctx(ME))).next).toHaveLength(5);
  });

  it('two sources: only the one that spoke last is listed, and it is its freshness that is told', async () => {
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    await pushFor(ME, [ev('old-copy', 'Platform sync (old source)', at(7, 17), at(7, 17, 30))], hourAgo, 'retired');
    await pushFor(ME, [ev('sync', 'Platform sync', at(7, 17), at(7, 17, 30))]);
    const res = await meetingsNow(null, { at: at(7, 17, 20) }, ctx(ME));
    expect(res.now.map((m) => m.title)).toEqual(['Platform sync']);
    expect(res.stale).toBe(false);
  });

  it('says which occurrences were moved or edited on their own', async () => {
    await pushFor(ME, DAY);
    const res = await meetingsNow(null, { at: at(7, 6), limit: 10 }, ctx(ME));
    expect(Object.fromEntries(res.next.map((m) => [m.id, m.detached]))).toMatchObject({ kin: true, standup: false });
  });

  it('only the caller\'s own calendar', async () => {
    await pushFor(ME, DAY);
    await pushFor(OTHER, [ev('theirs', 'Their secret meeting', at(7, 17), at(7, 18))]);
    const mine = await meetingsNow(null, { at: at(7, 17, 20) }, ctx(ME));
    expect(JSON.stringify(mine)).not.toContain('secret');
    const theirs = await meetingsNow(null, { at: at(7, 17, 20) }, ctx(OTHER));
    expect(theirs.now.map((m) => m.title)).toEqual(['Their secret meeting']);
  });

  it('a calendar pushed just now is fresh, and says when and in which zone', async () => {
    const sentAt = new Date(Date.now() - 60 * 1000);
    await pushFor(ME, DAY, sentAt);
    const res = await meetingsNow(null, { at: at(7, 17, 20) }, ctx(ME));
    expect(res.stale).toBe(false);
    expect(new Date(res.asOf).toISOString()).toBe(sentAt.toISOString());
    expect(res.timeZone).toBe('America/Chicago');
  });

  it('a calendar that has gone quiet is stale, and still lists what it had', async () => {
    await pushFor(ME, DAY, new Date(Date.now() - STALE_AFTER_MS - 60 * 1000));
    const res = await meetingsNow(null, { at: at(7, 17, 20) }, ctx(ME));
    expect(res.stale).toBe(true);
    expect(res.now).toHaveLength(2);
  });

  it('no calendar at all: stale, empty, no error', async () => {
    expect(await meetingsNow(null, {}, ctx(ME))).toEqual({ asOf: null, stale: true, timeZone: null, now: [], next: [], recent: [] });
  });

  it('signed out is UNAUTHENTICATED, not an empty calendar', async () => {
    await expect(meetingsNow(null, {}, {})).rejects.toMatchObject({ extensions: { code: 'UNAUTHENTICATED' } });
  });

  it('answers through the gateway schema', async () => {
    await pushFor(ME, DAY);
    const server = new ApolloServer({ typeDefs, resolvers: allResolvers });
    await server.start();
    const out = await server.executeOperation({
      query: `query($at: Date) { meetingsNow(at: $at, limit: 2) { stale timeZone now { id title start end recurring attendees { name me } } next { title } recent { title } } }`,
      variables: { at: at(7, 17, 20) },
    }, { contextValue: ctx(ME) });
    await server.stop();
    const res = out.body.singleResult;
    expect(res.errors).toBeUndefined();
    expect(res.data.meetingsNow.now.map((m) => m.title)).toEqual(['Platform sync', 'Incident review']);
    expect(res.data.meetingsNow.next).toHaveLength(2);
  });
});
