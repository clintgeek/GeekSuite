/**
 * calendarPush — read a pushed calendar window and make the stored calendar
 * match it (DOCS/CALENDAR_PUSH_SPEC.md).
 *
 * `readPush(body)` is pure: it checks the body and returns either a clean
 * push or the first thing wrong with it. A push is all-or-nothing — each one
 * REPLACES its window, so applying nineteen good events and dropping a bad
 * twentieth would silently delete a meeting.
 *
 * `applyPush(owner, push)` then:
 *   1. ignores a push older than the one already stored (two pushes can
 *      arrive out of order);
 *   2. removes the stored events that overlap the window and are not in the
 *      push — a cancelled or declined meeting needs no message of its own;
 *   3. upserts the pushed events by id, so repeating a push changes nothing;
 *   4. records when the source spoke;
 *   5. drops events that ended more than RETAIN_DAYS ago.
 *
 * Fields the server does not know are ignored, so the source can send more
 * than is kept.
 */
import { CalendarEvent, CalendarFeed } from '../models/Calendar.js';

export const MAX_EVENTS = 500;
export const MAX_ATTENDEES = 50;
/** The widest window one push may replace. */
export const MAX_WINDOW_DAYS = 62;
/** How long a past meeting is kept: a year of a series' history, and a little. */
export const RETAIN_DAYS = 400;
export const DEFAULT_SOURCE = 'hammerspoon';

const DAY_MS = 24 * 60 * 60 * 1000;
const RESPONSES = ['accepted', 'tentative', 'unknown'];
const STATUSES = ['accepted', 'declined', 'tentative', 'pending'];

class Refused extends Error {}
const refuse = (message) => { throw new Refused(message); };

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function dateOf(value, what, { optional = false } = {}) {
  if (value == null || value === '') {
    if (optional) return null;
    refuse(`${what} is required`);
  }
  if (typeof value !== 'string') refuse(`${what} must be an ISO date string`);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) refuse(`${what} is not a date`);
  return d;
}

/** A trimmed string no longer than `max`, or null when there is none. */
function text(value, max) {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t ? t.slice(0, max) : null;
}

function person(value) {
  if (!isObject(value)) return null;
  const name = text(value.name, 200);
  const email = text(value.email, 320);
  if (!name && !email) return null;
  return {
    name: name || '',
    email: email ? email.toLowerCase() : null,
    status: STATUSES.includes(value.status) ? value.status : null,
    me: value.me === true,
  };
}

function link(value) {
  const t = text(value, 2000);
  return t && /^https?:\/\//i.test(t) ? t : null;
}

function readEvent(raw, i) {
  const at = `events[${i}]`;
  if (!isObject(raw)) refuse(`${at} must be an object`);
  const eventId = text(raw.id, 300);
  if (!eventId) refuse(`${at}.id is required`);
  const start = dateOf(raw.start, `${at}.start`);
  const end = dateOf(raw.end, `${at}.end`);
  if (end < start) refuse(`${at}.end is before its start`);
  if (raw.attendees != null && !Array.isArray(raw.attendees)) refuse(`${at}.attendees must be a list`);
  const everyone = (raw.attendees || []).map(person).filter(Boolean);
  const attendees = everyone.slice(0, MAX_ATTENDEES);
  const counted = Number.isFinite(raw.people?.count) ? Math.max(0, Math.floor(raw.people.count)) : everyone.length;
  return {
    eventId,
    seriesId: text(raw.seriesId, 300),
    seriesKey: text(raw.seriesKey, 100),
    detached: raw.detached === true,
    occurrence: dateOf(raw.occurrence, `${at}.occurrence`, { optional: true }),
    title: text(raw.title, 300) || '',
    start,
    end,
    allDay: raw.allDay === true,
    response: RESPONSES.includes(raw.response) ? raw.response : 'unknown',
    calendar: text(raw.calendar, 200),
    location: text(raw.location, 500),
    joinURL: link(raw.joinURL),
    organizer: person(raw.organizer),
    attendees,
    attendeesTruncated: raw.attendeesTruncated === true || everyone.length > attendees.length,
    attendeeCount: Math.max(counted, attendees.length),
  };
}

/**
 * @returns {{ ok: true, push: object } | { ok: false, error: string }}
 */
export function readPush(body) {
  try {
    if (!isObject(body)) refuse('the body must be a JSON object');
    const sentAt = dateOf(body.sentAt, 'sentAt');
    if (!isObject(body.window)) refuse('window is required');
    const from = dateOf(body.window.from, 'window.from');
    const to = dateOf(body.window.to, 'window.to');
    if (to <= from) refuse('window.to must be after window.from');
    if (to - from > MAX_WINDOW_DAYS * DAY_MS) refuse(`window is wider than ${MAX_WINDOW_DAYS} days`);
    if (!Array.isArray(body.events)) refuse('events must be a list');
    if (body.events.length > MAX_EVENTS) refuse(`more than ${MAX_EVENTS} events`);
    const source = body.source == null ? DEFAULT_SOURCE : text(body.source, 40);
    if (!source || !/^[a-z0-9_-]+$/i.test(source)) refuse('source may contain only letters, numbers, hyphens and underscores');
    const events = body.events.map(readEvent);
    const seen = new Set();
    events.forEach((e, i) => {
      if (seen.has(e.eventId)) refuse(`events[${i}].id is in this push twice`);
      seen.add(e.eventId);
    });
    return {
      ok: true,
      push: { source: source.toLowerCase(), sentAt, timeZone: text(body.timeZone, 64), window: { from, to }, events },
    };
  } catch (err) {
    if (err instanceof Refused) return { ok: false, error: err.message };
    throw err;
  }
}

/**
 * Make the stored calendar for (owner, push.source) match the push.
 * @returns {Promise<{ applied: boolean, received: number, removed: number }>}
 */
export async function applyPush(owner, push, { now = new Date() } = {}) {
  const scope = { owner: String(owner), source: push.source };
  const feed = await CalendarFeed.findOne(scope).lean();
  if (feed && feed.sentAt > push.sentAt) {
    return { applied: false, received: push.events.length, removed: 0 };
  }

  const ids = push.events.map((e) => e.eventId);
  const gone = await CalendarEvent.deleteMany({
    ...scope,
    start: { $lt: push.window.to },
    end: { $gt: push.window.from },
    eventId: { $nin: ids },
  });

  if (push.events.length) {
    await CalendarEvent.bulkWrite(push.events.map((e) => ({
      updateOne: {
        filter: { ...scope, eventId: e.eventId },
        update: { $set: { ...e, pushedAt: now } },
        upsert: true,
      },
    })), { ordered: false });
  }

  await CalendarFeed.updateOne(scope, {
    $set: {
      sentAt: push.sentAt,
      receivedAt: now,
      timeZone: push.timeZone,
      windowFrom: push.window.from,
      windowTo: push.window.to,
      eventCount: push.events.length,
    },
  }, { upsert: true });

  await CalendarEvent.deleteMany({ ...scope, end: { $lt: new Date(now.getTime() - RETAIN_DAYS * DAY_MS) } });

  return { applied: true, received: push.events.length, removed: gone.deletedCount || 0 };
}

/** When each of the owner's sources last spoke. No event content. */
export async function feedStatus(owner) {
  const rows = await CalendarFeed.find({ owner: String(owner) }).sort({ source: 1 }).lean();
  return rows.map((f) => ({
    source: f.source,
    sentAt: f.sentAt,
    receivedAt: f.receivedAt,
    timeZone: f.timeZone,
    window: { from: f.windowFrom, to: f.windowTo },
    events: f.eventCount,
  }));
}
