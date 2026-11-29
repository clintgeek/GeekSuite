import mongoose from 'mongoose';
import logger from '../../lib/logger.js';
import { normalizeTag } from '@geeksuite/tags';
import ical from 'node-ical';

import Task from '../todogeek/models/Task.js';
import Habit from '../todogeek/models/Habit.js';
import HabitLog from '../todogeek/models/HabitLog.js';
import taskService from '../todogeek/services/taskService.js';
import habitService from '../todogeek/services/habitService.js';

import Note, { active as activeNote } from '../notegeek/models/Note.js';
import { fillMissingPreviews } from '../notegeek/noteLists.js';
import { Book } from '../bookgeek/models/book.js';
import { BookReading, findBooksFor } from '../bookgeek/readerBooks.js';
import Bird from '../flockgeek/models/Bird.js';
import EggProduction from '../flockgeek/models/EggProduction.js';

import { resolvers as fitnessResolvers } from '../fitnessgeek/resolvers.js';
import { planQuery, answerFrom, draftFrom } from './askService.js';
import { householdToday } from '../shared/householdToday.js';

// ── Helpers ─────────────────────────────────────────────────────────────────

/**
 * The household's calendar day as `YYYY-MM-DD` — the default for every glance
 * read that is not handed a date by its caller.
 *
 * This used to be `format(new Date(), 'yyyy-MM-dd')`, which in a UTC container
 * is the UTC day: from about 6-7 PM Central it was already tomorrow, so Ask's
 * "what's due today" answered from tomorrow's snapshot (SUITE_REVIEW_2026-11,
 * ranked item 6). `householdToday()` is the suite's one answer to "what day is
 * it at home" (decision S-D4).
 */
export function defaultDateString(now = new Date()) {
  return householdToday(now).toISOString().slice(0, 10);
}

function startOfDay(dateStr) {
  const [y, m, d] = (dateStr || defaultDateString()).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
}

function endOfDay(dateStr) {
  const [y, m, d] = (dateStr || defaultDateString()).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999));
}

function getUserId(context) {
  const userId = context?.user?.id || context?.user?._id;
  if (!userId) {
    const err = new Error('Unauthorized');
    err.code = 'UNAUTHORIZED';
    throw err;
  }
  return String(userId);
}

function toObjectId(userId) {
  if (!mongoose.isValidObjectId(userId)) return null;
  return new mongoose.Types.ObjectId(userId);
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A TodoGeek PRIVATE task (2026-10-01) never shows its words on StartGeek:
 * the start page is exactly what opens in a new tab mid-screen-share, and it
 * has no reveal. It reads "Private task" and carries no tags.
 */
const PRIVATE_TASK_LABEL = 'Private task';

function mapTask(t) {
  if (t.private) {
    return {
      id: t._id ? t._id.toString() : t.id,
      content: PRIVATE_TASK_LABEL,
      signifier: t.signifier || null,
      status: t.status || 'pending',
      priority: t.priority || null,
      dueDate: t.dueDate || null,
      tags: [],
    };
  }
  return {
    id: t._id ? t._id.toString() : t.id,
    content: t.content || '',
    signifier: t.signifier || null,
    status: t.status || 'pending',
    priority: t.priority || null,
    dueDate: t.dueDate || null,
    tags: t.tags || [],
  };
}

/**
 * A note's opening words: its stored `preview` (plain text; a sketch's from
 * its transcript — never the tldraw JSON this used to show), cut to 120.
 */
const NOTE_SNIPPET_CHARS = 120;
function noteSnippet(note) {
  if (note.isLocked || note.isEncrypted) return null;
  const text = typeof note.preview === 'string' ? note.preview.trim() : '';
  if (!text) return null;
  return text.length > NOTE_SNIPPET_CHARS ? `${text.slice(0, NOTE_SNIPPET_CHARS - 1).replace(/\s+\S*$/, '')}…` : text;
}
/** What a glance note row reads — never the body. */
const NOTE_ROW_FIELDS = { title: 1, type: 1, tags: 1, updatedAt: 1, preview: 1, isLocked: 1, isEncrypted: 1 };

function icalText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  return value.val ?? '';
}

// Fetch and parse a single ICS feed, returning VEVENT components only.
/** How many calendar sources one `calendarEvents` call may fan out to. */
const MAX_CALENDAR_SOURCES = 20;

/**
 * Hosts a calendar URL may never name.
 *
 * `calendarEvents` takes its URLs straight from the client, and basegeek then
 * fetches each one server-side — a textbook SSRF hop. RFC1918 / LAN addresses
 * stay ALLOWED on purpose: this suite runs on a home LAN and a self-hosted ICS
 * feed on 192.168.x is a legitimate calendar. What is refused is the set that
 * is never a calendar and always a probe: loopback, link-local (which is where
 * every cloud metadata service lives), the unspecified address, and anything
 * that is not plain http(s) — `file:`, `gopher:` and friends.
 */
const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /\.localhost$/i,
  /^127\./,
  /^0\.0\.0\.0$/,
  /^169\.254\./,          // link-local, incl. 169.254.169.254
  /^\[?::1\]?$/,
  /^\[?fe80:/i,            // IPv6 link-local
];

/**
 * @param {string} raw
 * @returns {URL} the parsed URL
 * @throws {Error} when the URL is not a fetchable public-ish http(s) target
 */
function assertFetchableCalendarUrl(raw) {
  let parsed;
  try {
    parsed = new URL(String(raw));
  } catch {
    throw new Error('calendar url is not a valid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`calendar url scheme ${ parsed.protocol } is not allowed`);
  }
  const host = parsed.hostname;
  if (BLOCKED_HOST_PATTERNS.some((re) => re.test(host))) {
    throw new Error('calendar url host is not allowed');
  }
  return parsed;
}

async function fetchIcsEvents(url, timeoutMs = 15000) {
  assertFetchableCalendarUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const data = await ical.fromURL(url, { signal: controller.signal });
    return Object.values(data).filter((c) => c && c.type === 'VEVENT');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Race a promise against a timer, degrading to `fallback` rather than throwing.
 *
 * `.catch()` handles a rejection; it does nothing about a call that simply
 * never comes back, and a slow dependency inside a `Promise.all` holds up
 * everything the caller is waiting on.
 */
function withTimeout(promise, ms, fallback) {
  let timer;
  const guard = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
    if (typeof timer?.unref === 'function') timer.unref();
  });
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

// ── Resolvers ───────────────────────────────────────────────────────────────

// ── glanceToday ─────────────────────────────────────────────────────────────

/**
 * The glanceToday resolver's body, hoisted so other resolvers can reuse the
 * same snapshot. glanceAsk grounds its answers on it. Behaviour is unchanged.
 */
export async function fetchGlanceToday(context, date) {
  const userId = getUserId(context);
  const userOid = toObjectId(userId);
  const targetDate = date || defaultDateString();
  const dayStart = startOfDay(targetDate);
  const dayEnd = endOfDay(targetDate);
  const dayOfWeek = dayStart.getUTCDay();

  const result = {
    date: targetDate,
    tasks: { due: [], overdue: [], events: [], upcoming: [], completedCount: 0, blockedCount: 0 },
    habits: [],
    recentNotes: [],
    reading: [],
    fitness: null,
    flock: null,
  };

  // ── Tasks ──
  try {
    if (userOid) {
      const [allDaily, upcoming, completedCount, blockedCount] = await Promise.all([
        taskService.getTasksForDateRange({
          userId,
          startDate: targetDate,
          endDate: targetDate,
          viewType: 'daily',
        }),
        Task.find({
          createdBy: userOid,
          status: 'pending',
          dueDate: { $gt: dayEnd },
        })
          .sort({ dueDate: 1 })
          .limit(20)
          .lean(),
        Task.countDocuments({
          createdBy: userOid,
          completedAt: { $gte: dayStart, $lte: dayEnd },
        }),
        Task.countDocuments({
          createdBy: userOid,
          status: 'blocked',
        }),
      ]);

      result.tasks = {
        // Due today, then the tasks with no date (2026-11-29): TodoGeek's add
        // box no longer stamps "today" on a task typed without a date, and
        // such a task is on Today's list there until it is done. Without
        // this it was on no list here at all.
        due: [
          ...allDaily.filter(
            (t) =>
              t.status === 'pending' &&
              t.dueDate &&
              new Date(t.dueDate) >= dayStart &&
              new Date(t.dueDate) <= dayEnd
          ),
          ...allDaily.filter((t) => t.status === 'pending' && !t.dueDate),
        ].map(mapTask),
        overdue: allDaily
          .filter(
            (t) =>
              t.status === 'pending' &&
              t.dueDate &&
              new Date(t.dueDate) < dayStart
          )
          .slice(0, 10)
          .map(mapTask),
        events: allDaily
          .filter(
            (t) =>
              t.signifier === '@' &&
              t.dueDate &&
              new Date(t.dueDate) >= dayStart &&
              new Date(t.dueDate) <= dayEnd &&
              t.status !== 'cancelled' &&
              t.status !== 'blocked'
          )
          .map(mapTask),
        upcoming: upcoming.map(mapTask),
        completedCount,
        blockedCount,
      };
    }
  } catch (err) {
    logger.warn({ err }, 'glanceToday: todogeek task fetch failed');
  }

  // ── Habits ──
  try {
    if (userOid) {
      const [habits, logs] = await Promise.all([
        Habit.find({ createdBy: userOid }).sort({ name: 1 }),
        HabitLog.find({ createdBy: userOid, date: dayStart }),
      ]);

      const todayHabits = habits.filter(
        (h) =>
          !h.archived &&
          (!h.daysOfWeek ||
            h.daysOfWeek.length === 0 ||
            h.daysOfWeek.includes(dayOfWeek))
      );
      const doneToday = new Set(logs.map((l) => String(l.habitId)));

      result.habits = await Promise.all(
        todayHabits.map(async (h) => ({
          id: h._id.toString(),
          name: h.name,
          color: h.color || null,
          doneToday: doneToday.has(String(h._id)),
          currentStreak: await habitService.getCurrentStreak(h, userId, dayStart),
        }))
      );
    }
  } catch (err) {
    logger.warn({ err }, 'glanceToday: todogeek habit fetch failed');
  }

  // ── Recent notes ──
  try {
    if (userOid) {
      // Archived notes are not "recent" (NoteGeek spec §3 A2).
      const notes = await fillMissingPreviews(await Note.find({ userId: userOid, ...activeNote() }, NOTE_ROW_FIELDS)
        .sort({ updatedAt: -1 })
        .limit(5)
        .lean());

      result.recentNotes = notes.map((n) => ({
        id: n._id.toString(),
        title: n.title || 'Untitled',
        type: n.type || 'markdown',
        tags: n.tags || [],
        updatedAt: n.updatedAt,
        snippet: noteSnippet(n),
      }));
    }
  } catch (err) {
    logger.warn({ err }, 'glanceToday: note fetch failed');
  }

  // ── Reading ──
  try {
    // The CALLER's Reading shelf (apps/bookgeek/DOCS/PER_READER_SHELVES_PLAN.md),
    // most recently touched by them first. The shelf used to live on the
    // shared Book row, so everyone saw everyone's.
    const readings = await BookReading.find({ userId: String(userId), shelf: 'reading' })
      .sort({ updatedAt: -1 })
      .limit(5)
      .lean();
    const books = await Book.find({ _id: { $in: readings.map((r) => r.bookId) } }).lean();
    const byId = new Map(books.map((b) => [String(b._id), b]));

    result.reading = readings
      .filter((r) => byId.has(String(r.bookId)))
      .map((r) => {
        const b = byId.get(String(r.bookId));
        return {
          id: b._id.toString(),
          title: b.title || 'Untitled',
          authors: b.authors || [],
          readingProgress: r.readingProgress ?? null,
          pageCount: b.pageCount ?? null,
          coverPath: b.coverPath || null,
        };
      });
  } catch (err) {
    logger.warn({ err }, 'glanceToday: book fetch failed');
  }

  // ── Fitness ──
  try {
    const [summary, streak, logs, activities] = await Promise.all([
      fitnessResolvers.Query.dailySummary(null, { date: targetDate }, context),
      fitnessResolvers.Query.loginStreak(null, {}, context),
      fitnessResolvers.Query.foodLogs(null, { date: targetDate }, context),
      // Garmin logs in and fetches over the network with no timeout of its
      // own, and this Promise.all is what StartGeek's whole front page waits
      // on. `.catch` covers a rejection, not a hang — hence the hard cap.
      withTimeout(
        fitnessResolvers.Query.garminActivities(null, { limit: 1 }, context).catch(() => []),
        2000,
        []
      ),
    ]);

    const mealsLogged = Array.isArray(logs) ? logs.length : 0;
    const calories = summary?.totals?.calories ?? 0;
    const calorieGoal = summary?.calorieGoal ?? null;
    const loginStreak = streak?.currentStreak ?? null;
    const lastActivity = Array.isArray(activities) && activities[0] ? activities[0] : null;

    if (mealsLogged > 0 || calorieGoal || calories > 0 || loginStreak || lastActivity) {
      result.fitness = { calories, calorieGoal, mealsLogged, loginStreak, lastActivity };
    }
  } catch (err) {
    logger.warn({ err }, 'glanceToday: fitness fetch failed');
    result.fitness = null;
  }

  // ── Flock ──
  try {
    const activeBirds = await Bird.countDocuments({
      ownerId: userId,
      deletedAt: null,
      status: { $nin: ['deceased', 'culled', 'sold', 'rehomed'] },
    });

    if (activeBirds > 0) {
      const weekStart = new Date(dayStart);
      weekStart.setUTCDate(weekStart.getUTCDate() - 6);

      const [todayAgg, weekAgg] = await Promise.all([
        EggProduction.aggregate([
          {
            $match: {
              ownerId: userId,
              deletedAt: null,
              date: { $gte: dayStart, $lte: dayEnd },
            },
          },
          { $group: { _id: null, total: { $sum: '$eggsCount' } } },
        ]),
        EggProduction.aggregate([
          {
            $match: {
              ownerId: userId,
              deletedAt: null,
              date: { $gte: weekStart, $lte: dayEnd },
            },
          },
          { $group: { _id: null, total: { $sum: '$eggsCount' } } },
        ]),
      ]);

      result.flock = {
        activeBirds,
        todayEggs: todayAgg[0]?.total || 0,
        weekEggs: weekAgg[0]?.total || 0,
      };
    }
  } catch (err) {
    logger.warn({ err }, 'glanceToday: flock fetch failed');
    result.flock = null;
  }

  return result;
}

// ── Search ──────────────────────────────────────────────────────────────────

const APP_FOR_TYPE = { note: 'notegeek', task: 'todogeek', book: 'bookgeek', bird: 'flockgeek' };

// Newest first; results with no updatedAt sink to the bottom.
function byUpdatedAtDesc(a, b) {
  if (!a.updatedAt && !b.updatedAt) return 0;
  if (!a.updatedAt) return 1;
  if (!b.updatedAt) return -1;
  return new Date(b.updatedAt) - new Date(a.updatedAt);
}

/**
 * One pass of the suite-wide search for a single term.
 *
 * This is glanceSearch's original body with optional narrowing bolted on:
 * called with no filters it returns exactly what glanceSearch has always
 * returned. glanceAsk calls it once per keyword in the model's plan.
 *
 * Locked and encrypted note bodies are never matched or returned — the
 * `content` clause carries `isLocked: false, isEncrypted: false`, and
 * `noteSnippet` blanks the snippet for such notes matched by title.
 */
export async function searchThings(userId, term, options = {}) {
  const {
    apps = [],
    types = [],
    since = null,
    shelf = null,
    tags = [],
    limit = 12,
  } = options;

  const userOid = toObjectId(userId);
  const cap = Math.max(1, limit);
  const regex = new RegExp(escapeRegex(term), 'i');
  const results = [];

  const appList = Array.isArray(apps) ? apps : [];
  const typeList = Array.isArray(types) ? types : [];
  const tagList = (Array.isArray(tags) ? tags : []).filter(Boolean);

  const sinceDate = since ? new Date(since) : null;
  const validSince = sinceDate && !Number.isNaN(sinceDate.getTime()) ? sinceDate : null;

  // A collection is searched unless the plan narrows to some other app or type.
  const wants = (type) => {
    if (typeList.length && !typeList.includes(type)) return false;
    if (appList.length && !appList.includes(APP_FOR_TYPE[type])) return false;
    return true;
  };

  const sinceClause = validSince ? { updatedAt: { $gte: validSince } } : {};
  // Notes and tasks store tags in the suite standard (`@geeksuite/tags`); the
  // planner's words are matched both as given and normalized, so `GeekSuite`
  // finds `geek-suite` and a not-yet-migrated `geekSuite` alike.
  const tagIn = [...new Set([...tagList, ...tagList.map((t) => normalizeTag(String(t)))].filter(Boolean))];
  const tagClause = tagIn.length ? { tags: { $in: tagIn } } : {};

  // ── Notes ──
  try {
    if (userOid && wants('note')) {
      const notes = await Note.find({
        userId: userOid,
        ...activeNote(), // archived notes are not found (NoteGeek spec §3 A2)
        ...sinceClause,
        ...tagClause,
        // `wordText`: the note's words (a sketch's transcript), never markup
        // or a sketch's drawing JSON.
        $or: [
          { title: regex },
          { wordText: regex, isLocked: { $ne: true }, isEncrypted: { $ne: true } },
          // A note not yet given `wordText` (a raw import): its body, unless a sketch.
          { wordText: { $exists: false }, type: { $ne: 'handwritten' }, content: regex, isLocked: { $ne: true }, isEncrypted: { $ne: true } },
        ],
      }, NOTE_ROW_FIELDS)
        .sort({ updatedAt: -1 })
        .limit(cap)
        .lean();
      await fillMissingPreviews(notes);

      for (const n of notes) {
        results.push({
          id: n._id.toString(),
          app: 'notegeek',
          type: 'note',
          title: n.title || 'Untitled',
          snippet: noteSnippet(n),
          url: `https://notegeek.clintgeek.com/notes/${n._id}`,
          updatedAt: n.updatedAt,
        });
      }
    }
  } catch (err) {
    logger.warn({ err }, 'glanceSearch: note search failed');
  }

  // ── Tasks ──
  try {
    if (userOid && wants('task')) {
      const tasks = await Task.find({
        createdBy: userOid,
        ...sinceClause,
        ...tagClause,
        $or: [{ content: regex }, { note: regex }],
        // Private tasks are never searchable here: a hit would show the words
        // (and glanceAsk would hand them to a model).
        private: { $ne: true },
      })
        .sort({ updatedAt: -1 })
        .limit(cap)
        .lean();

      for (const t of tasks) {
        results.push({
          id: t._id.toString(),
          app: 'todogeek',
          type: 'task',
          title: t.content || 'Untitled task',
          snippet: t.content ? t.content.substring(0, 120) : null,
          url: 'https://todogeek.clintgeek.com/',
          updatedAt: t.updatedAt,
        });
      }
    }
  } catch (err) {
    logger.warn({ err }, 'glanceSearch: task search failed');
  }

  // ── Books ──
  try {
    if (wants('book')) {
      // The catalog is shared; a shelf filter is the caller's shelf.
      const books = await findBooksFor(userId, shelf ? { shelf } : {}, {
        prematch: { ...sinceClause, $or: [{ title: regex }, { authors: regex }] },
        sort: { updatedAt: -1 },
        limit: cap,
      });

      for (const b of books) {
        results.push({
          id: b._id.toString(),
          app: 'bookgeek',
          type: 'book',
          title: b.title || 'Untitled',
          snippet: b.authors?.join(', ') || null,
          url: `https://bookgeek.clintgeek.com/books/${b._id}`,
          updatedAt: b.updatedAt,
        });
      }
    }
  } catch (err) {
    logger.warn({ err }, 'glanceSearch: book search failed');
  }

  // ── Birds ──
  try {
    if (wants('bird')) {
      const birds = await Bird.find({
        ownerId: userId,
        deletedAt: null,
        ...sinceClause,
        $or: [{ name: regex }, { tagId: regex }],
      })
        .sort({ updatedAt: -1 })
        .limit(cap)
        .lean();

      for (const b of birds) {
        results.push({
          id: b._id.toString(),
          app: 'flockgeek',
          type: 'bird',
          title: b.name || b.tagId || 'Unknown bird',
          snippet: [b.species, b.breed, b.status].filter(Boolean).join(' - '),
          url: `https://flockgeek.clintgeek.com/birds/${b._id}`,
          updatedAt: b.updatedAt,
        });
      }
    }
  } catch (err) {
    logger.warn({ err }, 'glanceSearch: bird search failed');
  }

  results.sort(byUpdatedAtDesc);

  return results.slice(0, cap);
}

// ── Resolvers ───────────────────────────────────────────────────────────────

export const resolvers = {
  Query: {
    glanceToday: (_, { date }, context) => fetchGlanceToday(context, date),

    glanceSearch: async (_, { query, limit = 12 }, context) => {
      const userId = getUserId(context);
      return searchThings(userId, query, { limit });
    },

    /**
     * StartGeek Ask. Plans the query with aiGeek, runs the plan through the
     * same search everyone else uses, and — for question-shaped queries —
     * asks for a one-line answer grounded in the day's snapshot.
     *
     * Every AI step is optional: a failed plan degrades to the literal query,
     * a failed answer leaves `answer: null`. The result list is always real.
     */
    glanceAsk: async (_, { query, limit = 12 }, context) => {
      const userId = getUserId(context);
      const cap = Math.max(1, limit);
      const term = String(query ?? '').trim();

      const plan = await planQuery(term, context);
      const { intent } = plan;

      const searchOptions = {
        apps: intent.apps,
        types: intent.types,
        since: intent.since,
        shelf: intent.shelf,
        tags: intent.tags,
        limit: cap,
      };

      const keywords = intent.keywords.length ? intent.keywords : [term];
      const seen = new Set();
      const merged = [];

      for (const keyword of keywords) {
        let hits = [];
        try {
          hits = await searchThings(userId, keyword, searchOptions);
        } catch (err) {
          logger.warn({ err, keyword }, 'glanceAsk: keyword search failed');
        }
        for (const hit of hits) {
          if (seen.has(hit.id)) continue;
          seen.add(hit.id);
          merged.push(hit);
        }
      }

      merged.sort(byUpdatedAtDesc);
      const results = merged.slice(0, cap);

      let answer = null;
      let citations = [];
      let provider = plan.provider || null;
      let model = plan.model || null;

      if (intent.kind === 'answer') {
        let glanceToday = null;
        try {
          glanceToday = await fetchGlanceToday(context);
        } catch (err) {
          logger.warn({ err }, 'glanceAsk: glanceToday snapshot failed');
        }

        const grounded = await answerFrom(term, context, { glanceToday, results });
        answer = grounded.answer;
        citations = grounded.citations;
        provider = grounded.provider || provider;
        model = grounded.model || model;
      }

      return { intent, answer, citations, results, provider, model };
    },

    /**
     * Draft a capture the deterministic parser could not read.
     *
     * Read-only by construction: it shapes the variables `createTask` /
     * `createNote` take and hands them back. Nothing is written here — the
     * client previews the draft and the person runs the mutation themselves.
     */
    glanceDraft: async (_, { input, kind, today }, context) => {
      getUserId(context);
      // `today` is the client's own calendar day. Additive and optional: an
      // older client that omits it gets exactly the previous behaviour (the
      // server clock, which is UTC in the container). StartGeek already sends
      // a local `date` to `glanceToday`; this is the same fix for drafting.
      return draftFrom(input, kind, context, { today });
    },

    calendarEvents: async (_, { sources, from, to }, context) => {
      getUserId(context);

      const now = new Date();
      const fromDate = from ? new Date(from) : new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const toDate = to ? new Date(to) : new Date(fromDate.getTime() + 14 * 24 * 60 * 60 * 1000);

      const allEvents = [];

      // Cap the fan-out: `sources` is client-supplied and was unbounded, so a
      // single call could ask basegeek to make an arbitrary number of outbound
      // fetches, each with its own 15s budget, one after another.
      const boundedSources = (sources || []).slice(0, MAX_CALENDAR_SOURCES);
      if ((sources || []).length > MAX_CALENDAR_SOURCES) {
        logger.warn(
          { requested: sources.length, cap: MAX_CALENDAR_SOURCES },
          'calendarEvents: source list truncated'
        );
      }

      for (const source of boundedSources) {
        if (!source?.url) continue;
        try {
          const events = await fetchIcsEvents(source.url);
          for (const event of events) {
            const instances = ical.expandRecurringEvent(event, {
              from: fromDate,
              to: toDate,
              expandOngoing: true,
            });
            for (const inst of instances) {
              allEvents.push({
                id: `${source.url}-${icalText(event.uid)}-${inst.start.toISOString()}`,
                summary: icalText(inst.summary) || icalText(event.summary) || 'Untitled',
                start: inst.start,
                end: inst.end,
                isFullDay: !!inst.isFullDay,
                color: source.color || null,
                calendarUrl: source.url,
              });
            }
          }
        } catch (err) {
          logger.warn({ err, url: source.url }, 'calendarEvents: failed to fetch or parse ICS');
        }
      }

      allEvents.sort((a, b) => new Date(a.start) - new Date(b.start));
      return allEvents.slice(0, 100);
    },
  },
};
