/**
 * Calendar — the owner's meetings, as an outside source pushes them
 * (DOCS/CALENDAR_PUSH_SPEC.md).
 *
 * Two collections in basegeek's own database:
 *
 *   CalendarEvent — one meeting occurrence, keyed (owner, source, eventId).
 *   CalendarFeed  — one row per (owner, source): when the source last spoke,
 *                   for which window, and in which time zone. `sentAt` is how
 *                   a reader tells a current calendar from a laptop that has
 *                   been away.
 *
 * `owner` is the userGeek id of whoever minted the pushing key — the same id
 * every other gateway module scopes by.
 *
 * What a meeting is called and who is in it is the owner's private data:
 * nothing here is ever logged (routes/calendar.js logs counts only).
 */
import mongoose from 'mongoose';
import { getAIGeekConnection } from '../config/database.js';

const personSchema = new mongoose.Schema({
  name: { type: String, default: '' },
  email: { type: String, default: null },
  // accepted | declined | tentative | pending, or null when the source did not say
  status: { type: String, default: null },
  me: { type: Boolean, default: false },
}, { _id: false });

const calendarEventSchema = new mongoose.Schema({
  owner: { type: String, required: true },
  source: { type: String, required: true },
  eventId: { type: String, required: true },
  // The source's id for the recurring meeting, on every occurrence, moved
  // or edited ones included; null only for a one-off.
  seriesId: { type: String, default: null },
  // Title + organiser, hashed HERE (calendarPush.js#seriesKeyOf, version 1).
  // Joins a series that was deleted and made again to the one before it.
  seriesKey: { type: String, default: null },
  detached: { type: Boolean, default: false },
  // The slot this occurrence originally had. A moved meeting keeps it.
  occurrence: { type: Date, default: null },
  title: { type: String, default: '' },
  start: { type: Date, required: true },
  end: { type: Date, required: true },
  allDay: { type: Boolean, default: false },
  response: { type: String, default: 'unknown' },
  calendar: { type: String, default: null },
  location: { type: String, default: null },
  joinURL: { type: String, default: null },
  organizer: { type: personSchema, default: null },
  attendees: { type: [personSchema], default: [] },
  attendeesTruncated: { type: Boolean, default: false },
  attendeeCount: { type: Number, default: 0 },
  pushedAt: { type: Date, required: true },
}, { timestamps: true });

calendarEventSchema.index({ owner: 1, source: 1, eventId: 1 }, { unique: true });
calendarEventSchema.index({ owner: 1, start: 1, end: 1 });
calendarEventSchema.index({ owner: 1, seriesKey: 1, occurrence: 1 });

const calendarFeedSchema = new mongoose.Schema({
  owner: { type: String, required: true },
  source: { type: String, required: true },
  // The newest `sentAt` to have started applying; `sentAt` itself is set
  // only once a push is fully applied (services/calendarPush.js).
  claimed: { type: Date, default: null },
  sentAt: { type: Date, default: null },
  receivedAt: { type: Date, default: null },
  timeZone: { type: String, default: null },
  // The owner's own addresses, as the source named them. Never returned by GET /feed.
  ownerEmails: { type: [String], default: [] },
  windowFrom: { type: Date, default: null },
  windowTo: { type: Date, default: null },
  eventCount: { type: Number, default: 0 },
}, { timestamps: true });

calendarFeedSchema.index({ owner: 1, source: 1 }, { unique: true });

const conn = getAIGeekConnection();
export const CalendarEvent = conn.models.CalendarEvent || conn.model('CalendarEvent', calendarEventSchema);
export const CalendarFeed = conn.models.CalendarFeed || conn.model('CalendarFeed', calendarFeedSchema);
