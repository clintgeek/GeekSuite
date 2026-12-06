/**
 * calendarPush — read a pushed calendar window and make the stored calendar
 * match it (DOCS/CALENDAR_PUSH_SPEC.md).
 *
 * `readPush(body)` is pure: it checks the body and returns either a clean
 * push or the first thing wrong with it. A push is all-or-nothing — each one
 * REPLACES its window, so applying nineteen good events and dropping a bad
 * twentieth would silently delete a meeting.
 *
 * `applyPush(owner, push)` then, one push at a time per (owner, source):
 *   1. claims the feed, which only a push at least as new as the last one
 *      can do (two pushes can arrive out of order, or at once);
 *   2. upserts the pushed events by id, so repeating a push changes nothing;
 *   3. only then removes the stored events that overlap the window and are
 *      not in the push — a cancelled or declined meeting needs no message of
 *      its own. Writing before removing means a failure part-way leaves
 *      extra meetings, never a wiped window;
 *   4. records when the source spoke (`sentAt`): only a push that was fully
 *      applied counts as fresh;
 *   5. drops events that ended more than RETAIN_DAYS ago.
 *
 * Fields the server does not know are ignored, so the source can send more
 * than is kept. A meeting's join link is one of them, on purpose: it can
 * carry the meeting's id and passcode, and nothing here needs it.
 */
import { createHash } from 'node:crypto';
import { CalendarEvent, CalendarFeed } from '../models/Calendar.js';

export const MAX_EVENTS = 500;
export const MAX_ATTENDEES = 50;
/** The widest window one push may replace. */
export const MAX_WINDOW_DAYS = 62;
/**
 * How long a past meeting is kept: a month of a recurring meeting, and a
 * little. Not a year: this is a work calendar's people and titles on a home
 * server, and nothing reads history yet (decided 2026-12-06).
 */
export const RETAIN_DAYS = 35;
export const DEFAULT_SOURCE = 'hammerspoon';
/**
 * How far ahead of the server's clock a push may say it was sent. A `sentAt`
 * in the future would outrank every honest push after it and freeze the
 * calendar while still reading as fresh.
 */
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

/** A full timestamp with its zone: `2026-12-07T17:00:00Z`, `2026-12-07T11:00:00.250-06:00`. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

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
  // `new Date()` alone reads "May 1" and "2026-12-07" (in whose zone?).
  if (typeof value !== 'string' || !ISO_INSTANT.test(value)) {
    refuse(`${what} must be an ISO 8601 time with a zone, like 2026-12-07T17:00:00Z`);
  }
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

export const SERIES_KEY_VERSION = 1;
export const MAX_OWNER_EMAILS = 10;

/**
 * seriesKey, version 1 (DOCS/CALENDAR_PUSH_SPEC.md §4): the title in Unicode
 * NFC, lowercased, whitespace runs collapsed to one space, trimmed; `|`; the
 * organiser's address lowercased, or nothing; SHA-256 of that as UTF-8; the
 * first 16 hex characters. Computed here so one implementation owns it,
 * whatever sends the calendar.
 */
export function seriesKeyOf(title, organizerEmail) {
  const name = String(title ?? '').normalize('NFC').toLowerCase().replace(/\s+/gu, ' ').trim();
  const who = String(organizerEmail ?? '').trim().toLowerCase();
  return createHash('sha256').update(`${name}|${who}`, 'utf8').digest('hex').slice(0, 16);
}

/**
 * `owner`: the owner's own addresses (lowercased). When the push names them,
 * "me" is decided by address: the calendar's own flag marked other people
 * (measured on the Mac, 2026-12-06). Without them the sender's flag stands.
 */
function person(value, owner = []) {
  if (!isObject(value)) return null;
  const name = text(value.name, 200);
  const email = text(value.email, 320)?.toLowerCase() || null;
  if (!name && !email) return null;
  return {
    name: name || '',
    email,
    status: STATUSES.includes(value.status) ? value.status : null,
    me: owner.length ? Boolean(email) && owner.includes(email) : value.me === true,
  };
}

/** Where a meeting is, with any link taken out: a location is often a pasted join link. */
function place(value) {
  if (typeof value !== 'string') return null;
  return text(value.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, ' ').replace(/\s+/g, ' '), 500);
}

function readEvent(raw, i, owner) {
  const at = `events[${i}]`;
  if (!isObject(raw)) refuse(`${at} must be an object`);
  const eventId = text(raw.id, 300);
  if (!eventId) refuse(`${at}.id is required`);
  const start = dateOf(raw.start, `${at}.start`);
  const end = dateOf(raw.end, `${at}.end`);
  if (end < start) refuse(`${at}.end is before its start`);
  if (raw.attendees != null && !Array.isArray(raw.attendees)) refuse(`${at}.attendees must be a list`);
  const everyone = (raw.attendees || []).map((p) => person(p, owner)).filter(Boolean);
  const organizer = person(raw.organizer, owner);
  const title = text(raw.title, 300) || '';
  const attendees = everyone.slice(0, MAX_ATTENDEES);
  const counted = Number.isFinite(raw.people?.count) ? Math.max(0, Math.floor(raw.people.count)) : everyone.length;
  return {
    eventId,
    seriesId: text(raw.seriesId, 300),
    // The sender's own key is not kept: see seriesKeyOf.
    seriesKey: seriesKeyOf(title, organizer?.email),
    detached: raw.detached === true,
    occurrence: dateOf(raw.occurrence, `${at}.occurrence`, { optional: true }),
    title,
    start,
    end,
    allDay: raw.allDay === true,
    response: RESPONSES.includes(raw.response) ? raw.response : 'unknown',
    calendar: text(raw.calendar, 200),
    location: place(raw.location),
    organizer,
    attendees,
    attendeesTruncated: raw.attendeesTruncated === true || everyone.length > attendees.length,
    attendeeCount: Math.max(counted, attendees.length),
  };
}

/**
 * @returns {{ ok: true, push: object } | { ok: false, error: string }}
 */
export function readPush(body, { now = new Date() } = {}) {
  try {
    if (!isObject(body)) refuse('the body must be a JSON object');
    const sentAt = dateOf(body.sentAt, 'sentAt');
    if (sentAt.getTime() > now.getTime() + MAX_CLOCK_SKEW_MS) refuse('sentAt is in the future: check the clock of the machine that sent this');
    if (!isObject(body.window)) refuse('window is required');
    const from = dateOf(body.window.from, 'window.from');
    const to = dateOf(body.window.to, 'window.to');
    if (to <= from) refuse('window.to must be after window.from');
    if (to - from > MAX_WINDOW_DAYS * DAY_MS) refuse(`window is wider than ${MAX_WINDOW_DAYS} days`);
    if (!Array.isArray(body.events)) refuse('events must be a list');
    if (body.events.length > MAX_EVENTS) refuse(`more than ${MAX_EVENTS} events`);
    const source = body.source == null ? DEFAULT_SOURCE : text(body.source, 40);
    if (!source || !/^[a-z0-9_-]+$/i.test(source)) refuse('source may contain only letters, numbers, hyphens and underscores');
    if (body.ownerEmails != null && !Array.isArray(body.ownerEmails)) refuse('ownerEmails must be a list');
    const ownerEmails = [...new Set((body.ownerEmails || []).map((e) => text(e, 320)?.toLowerCase()).filter(Boolean))];
    if (ownerEmails.length > MAX_OWNER_EMAILS) refuse(`more than ${MAX_OWNER_EMAILS} ownerEmails`);
    const events = body.events.map((e, i) => readEvent(e, i, ownerEmails));
    const seen = new Set();
    events.forEach((e, i) => {
      if (seen.has(e.eventId)) refuse(`events[${i}].id is in this push twice`);
      seen.add(e.eventId);
      // A push replaces its window and nothing else. A meeting outside it
      // could be stored but never removed by a later push. The rule is the
      // one applyPush removes by, and the one the Mac filters by: a meeting
      // that only touches an edge of the window is outside it.
      if (e.start >= to || e.end <= from) refuse(`events[${i}] is outside the window`);
    });
    return {
      ok: true,
      push: { source: source.toLowerCase(), sentAt, timeZone: text(body.timeZone, 64), ownerEmails, window: { from, to }, events },
    };
  } catch (err) {
    if (err instanceof Refused) return { ok: false, error: err.message };
    throw err;
  }
}

/** One push at a time per (owner, source) in this process: the rest wait their turn. */
const queues = new Map();
function inTurn(key, work) {
  const before = queues.get(key) || Promise.resolve();
  const mine = before.catch(() => {}).then(work);
  const tail = mine.catch(() => {});
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return mine;
}

/**
 * Take the feed for this push. Only a push at least as new as the last one
 * to claim it can: the filter and the unique (owner, source) index decide,
 * in the database, so two processes cannot both win.
 */
async function claim(scope, push) {
  // The unique index is what refuses a second feed: be sure it is built.
  await CalendarFeed.init();
  try {
    const res = await CalendarFeed.updateOne(
      { ...scope, $or: [{ claimed: { $lte: push.sentAt } }, { claimed: null, sentAt: { $lte: push.sentAt } }] },
      { $set: { claimed: push.sentAt } },
      { upsert: true },
    );
    return res.matchedCount > 0 || res.upsertedCount > 0;
  } catch (err) {
    // The feed exists and is newer: the upsert tried to make a second one.
    if (err?.code === 11000) return false;
    throw err;
  }
}

/**
 * Make the stored calendar for (owner, push.source) match the push.
 * @returns {Promise<{ applied: boolean, received: number, removed: number }>}
 */
export function applyPush(owner, push, { now = new Date() } = {}) {
  const scope = { owner: String(owner), source: push.source };
  return inTurn(`${scope.owner}\n${scope.source}`, async () => {
    const skipped = { applied: false, received: push.events.length, removed: 0 };
    if (!(await claim(scope, push))) return skipped;

    if (push.events.length) {
      await CalendarEvent.bulkWrite(push.events.map((e) => ({
        updateOne: {
          filter: { ...scope, eventId: e.eventId },
          update: { $set: { ...e, pushedAt: now } },
          upsert: true,
        },
      })), { ordered: false });
    }

    // A newer push (another process) may have claimed the feed while this
    // one wrote. Its window is the truth now: remove nothing on its behalf.
    const mine = await CalendarFeed.findOne({ ...scope, claimed: push.sentAt }).select('_id').lean();
    if (!mine) return skipped;

    const gone = await CalendarEvent.deleteMany({
      ...scope,
      start: { $lt: push.window.to },
      end: { $gt: push.window.from },
      eventId: { $nin: push.events.map((e) => e.eventId) },
    });

    await CalendarFeed.updateOne({ ...scope, claimed: push.sentAt }, {
      $set: {
        sentAt: push.sentAt,
        receivedAt: now,
        timeZone: push.timeZone,
        ownerEmails: push.ownerEmails || [],
        windowFrom: push.window.from,
        windowTo: push.window.to,
        eventCount: push.events.length,
      },
    });

    await CalendarEvent.deleteMany({ ...scope, end: { $lt: new Date(now.getTime() - RETAIN_DAYS * DAY_MS) } });

    return { applied: true, received: push.events.length, removed: gone.deletedCount || 0 };
  });
}

/** When each of the owner's sources last spoke. No event content. */
export async function feedStatus(owner) {
  const rows = await CalendarFeed.find({ owner: String(owner), sentAt: { $ne: null } }).sort({ source: 1 }).lean();
  return rows.map((f) => ({
    source: f.source,
    sentAt: f.sentAt,
    receivedAt: f.receivedAt,
    timeZone: f.timeZone,
    window: { from: f.windowFrom, to: f.windowTo },
    events: f.eventCount,
  }));
}
