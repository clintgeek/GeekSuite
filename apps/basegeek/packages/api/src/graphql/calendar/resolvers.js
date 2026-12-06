/**
 * meetingsNow — what is on the signed-in person's calendar around a moment
 * (typeDefs.js; DOCS/CALENDAR_PUSH_SPEC.md §8).
 *
 * Reads what POST /api/calendar/push stored, for the caller only: `owner` is
 * the userGeek id the pushing key was minted for, and that is the session's
 * user id. One source is read: the one that spoke most recently. Two sources
 * would list the same meeting twice under different ids, and the freshness
 * reported here must be that of the meetings shown.
 *
 * Meeting titles and people are the owner's private data: nothing here logs
 * them.
 */
import { CalendarEvent, CalendarFeed } from '../../models/Calendar.js';
import { requireUser } from '../shared/auth.js';

/** A push older than this means the source is asleep or away. */
export const STALE_AFTER_MS = 15 * 60 * 1000;
/** How long after it ends a meeting is still offered, to start its note late. */
export const RECENT_MS = 60 * 60 * 1000;
export const MAX_LIMIT = 10;

const person = (p) => (p ? { name: p.name || p.email || '', email: p.email || null, me: p.me === true, status: p.status || null } : null);

function meeting(e) {
  const attendees = (e.attendees || []).map(person);
  return {
    id: e.eventId,
    title: e.title || '(No title)',
    start: e.start,
    end: e.end,
    response: e.response || 'unknown',
    recurring: Boolean(e.seriesId) || e.detached === true,
    detached: e.detached === true,
    seriesId: e.seriesId || null,
    seriesKey: e.seriesKey || null,
    occurrence: e.occurrence || null,
    organizer: person(e.organizer),
    attendees,
    attendeeCount: Math.max(e.attendeeCount || 0, attendees.length),
    joinURL: e.joinURL || null,
    location: e.location || null,
  };
}

export const resolvers = {
  Query: {
    meetingsNow: async (_, { at = null, limit = 3 }, context) => {
      const owner = requireUser(context);
      const moment = at ? new Date(at) : new Date();
      const when = Number.isNaN(moment.getTime()) ? new Date() : moment;
      const take = Math.min(Math.max(Number.isFinite(limit) ? Math.floor(limit) : 3, 0), MAX_LIMIT);

      const feeds = await CalendarFeed.find({ owner, sentAt: { $ne: null } }).lean();
      const newest = feeds.reduce((best, f) => (!best || f.sentAt > best.sentAt ? f : best), null);
      // Fresh against the real clock, not the asked moment: "is the Mac still talking?"
      const stale = !newest || Date.now() - new Date(newest.sentAt).getTime() > STALE_AFTER_MS;

      if (!newest) return { asOf: null, stale: true, timeZone: null, now: [], next: [], recent: [] };

      const base = { owner, source: newest.source, allDay: { $ne: true } };
      const [now, next, recent] = await Promise.all([
        CalendarEvent.find({ ...base, start: { $lte: when }, end: { $gt: when } }).sort({ start: 1, end: 1 }).lean(),
        take
          ? CalendarEvent.find({ ...base, start: { $gt: when } }).sort({ start: 1, end: 1 }).limit(take).lean()
          : [],
        CalendarEvent.find({ ...base, end: { $lte: when, $gt: new Date(when.getTime() - RECENT_MS) } }).sort({ end: -1 }).limit(MAX_LIMIT).lean(),
      ]);

      return {
        asOf: newest?.sentAt || null,
        stale,
        timeZone: newest?.timeZone || null,
        now: now.map(meeting),
        next: next.map(meeting),
        recent: recent.map(meeting),
      };
    },
  },
};
