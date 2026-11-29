import Task from '../models/Task.js';
import PushSubscription from '../models/PushSubscription.js';
import logger from '../../../lib/logger.js';
import rrulePkg from 'rrule';
// A cycle (taskService imports effectiveHasDueTime from here), safe because
// both sides only use the other's hoisted functions at call time.
import { correctForZone, expandableRule } from './taskService.js';

const { rrulestr } = rrulePkg;

/**
 * How far back a tick will reach for a reminder it has not yet sent.
 *
 * Without a cap, a server that has been down for a day would come back up and
 * fire every missed reminder at once. Fifteen minutes is long enough to survive
 * a deploy or a restart and short enough that nothing stale ever arrives — a
 * reminder older than the window is simply never sent, and the task keeps its
 * null `remindedAt` (it is out of the query window, so it costs nothing).
 */
export const MISSED_WINDOW_MS = 15 * 60 * 1000;

/** How often the scheduler sweeps. One minute is the resolution of a reminder. */
export const TICK_INTERVAL_MS = 60 * 1000;

/** Notification titles are truncated to this before the OS does it for us. */
const TITLE_MAX = 80;

/** What a private task's reminder says instead of its words. */
export const PRIVATE_TITLE = 'Private task due';

/**
 * A dueDate at *exactly* UTC midnight is the module's "date only, no time"
 * convention (the same one habitService.toUtcMidnight writes). Such a task is
 * due on a day, not at a moment, so it never generates a reminder — there is no
 * defensible instant to fire at.
 *
 * Anything else carries a real due time and is reminder-eligible.
 */
export function hasDueTime(dueDate) {
  if (!dueDate) return false;
  const d = dueDate instanceof Date ? dueDate : new Date(dueDate);
  if (Number.isNaN(d.getTime())) return false;
  return (
    d.getUTCHours() !== 0 ||
    d.getUTCMinutes() !== 0 ||
    d.getUTCSeconds() !== 0 ||
    d.getUTCMilliseconds() !== 0
  );
}

/**
 * Does THIS TASK carry a due time? (contract C2, 2026-11-15)
 *
 * The stored `hasDueTime` flag when the row has one; otherwise the legacy
 * midnight rule above. The flag exists because 6 pm US-Central is exactly
 * UTC midnight: a task timed then read as date-only, and never reminded.
 * Every server reader of "is it timed?" goes through this, never through
 * `hasDueTime(dueDate)` directly, so a flagged row is read the same way
 * everywhere.
 *
 * @param {{ dueDate?: Date|string|null, hasDueTime?: boolean|null }} task
 */
export function effectiveHasDueTime(task) {
  if (!task?.dueDate) return false;
  if (typeof task.hasDueTime === 'boolean') return task.hasDueTime;
  return hasDueTime(task.dueDate);
}

/**
 * ReminderService — web-push reminders for tasks that carry a due *time*.
 *
 * Two halves:
 *   - Subscription bookkeeping (owner-scoped, same `requireUser` discipline as
 *     every other service in this module).
 *   - A 60-second scheduler that sweeps for tasks whose moment has arrived and
 *     pushes to every device its owner has registered.
 *
 * The push transport is injectable (`setTransport`) so tests never touch the
 * network; in production it is the `web-push` package, configured once from
 * VAPID_* env on first use.
 */
class ReminderService {
  constructor() {
    this.taskModel = Task;
    this.subscriptionModel = PushSubscription;
    this.transport = null;
    this.transportReady = false;
    this.timer = null;
    this.ticking = false;
  }

  requireUser(userId) {
    if (!userId) {
      const err = new Error('Unauthorized');
      err.code = 'UNAUTHORIZED';
      throw err;
    }
    return userId;
  }

  // ── VAPID / transport ──────────────────────────────────────────────────────

  vapidPublicKey() {
    return process.env.VAPID_PUBLIC_KEY || null;
  }

  /** True when both halves of the VAPID key pair are present. */
  isConfigured() {
    return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
  }

  /** Tests hand in a stub with `sendNotification`; production gets `web-push`. */
  setTransport(transport) {
    this.transport = transport;
    this.transportReady = true;
  }

  async getTransport() {
    if (this.transportReady) return this.transport;
    const webpush = (await import('web-push')).default;
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || 'mailto:admin@clintgeek.com',
      process.env.VAPID_PUBLIC_KEY,
      process.env.VAPID_PRIVATE_KEY
    );
    this.transport = webpush;
    this.transportReady = true;
    return this.transport;
  }

  // ── Subscriptions (owner-scoped) ───────────────────────────────────────────

  /**
   * Upsert by endpoint. A browser that re-subscribes hands back the same
   * endpoint, so this is idempotent per device; re-claiming an endpoint also
   * re-stamps `createdBy`, which is what makes a shared device work.
   */
  async saveSubscription(input, userId) {
    this.requireUser(userId);
    const endpoint = input?.endpoint;
    const p256dh = input?.keys?.p256dh;
    const auth = input?.keys?.auth;
    if (!endpoint || !p256dh || !auth) {
      throw new Error('A push subscription needs an endpoint and both keys');
    }
    return this.subscriptionModel.findOneAndUpdate(
      { endpoint },
      {
        endpoint,
        createdBy: userId,
        keys: { p256dh, auth },
        userAgent: input.userAgent || null,
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
  }

  /** Removing somebody else's endpoint is indistinguishable from a no-op. */
  async removeSubscription(endpoint, userId) {
    this.requireUser(userId);
    if (!endpoint) return false;
    const res = await this.subscriptionModel.deleteOne({ endpoint, createdBy: userId });
    return res.deletedCount > 0;
  }

  async listSubscriptions(userId) {
    this.requireUser(userId);
    return this.subscriptionModel.find({ createdBy: userId }).sort({ createdAt: -1 });
  }

  // ── Notification shape ─────────────────────────────────────────────────────

  /**
   * The payload the service worker receives.
   *
   * `body` is a *fallback*: the server cannot know the viewer's timezone, so it
   * renders the due time in UTC and the service worker re-renders it in local
   * time from `dueDate`. Keeping both means a notification is still readable if
   * the SW handler is an older version.
   */
  buildPayload(task) {
    const due = new Date(task.dueDate);
    const hh = String(due.getUTCHours()).padStart(2, '0');
    const mm = String(due.getUTCMinutes()).padStart(2, '0');

    // A PRIVATE task's words never leave the server. A notification lands on
    // a lock screen, a watch, or a desktop that is being shared — and the push
    // service, the OS and every device on the subscription list all see the
    // payload. So it carries no content, no tags (`#hr` can say as much as the
    // words) and no note: only that something private is due, and when.
    if (task.private === true) {
      return {
        title: PRIVATE_TITLE,
        body: `Due ${hh}:${mm} UTC`,
        tags: [],
        dueDate: due.toISOString(),
        taskId: String(task._id),
        private: true,
        url: '/today',
      };
    }

    const title = String(task.content || 'Reminder').slice(0, TITLE_MAX);
    const tags = (task.tags || []).filter(Boolean).map((t) => `#${t}`).join(' ');
    const body = [`Due ${hh}:${mm} UTC`, tags].filter(Boolean).join(' · ');
    return {
      title,
      body,
      tags: (task.tags || []).filter(Boolean),
      dueDate: due.toISOString(),
      taskId: String(task._id),
      url: '/today',
    };
  }

  /**
   * Push one payload to one subscription.
   *
   * A 404 or 410 from the push service means the endpoint is permanently gone
   * (browser uninstalled, permission revoked, subscription rotated) — the row
   * is deleted rather than retried. Every other failure is logged and left
   * alone, because it may well be transient.
   */
  async pushTo(subscription, payload) {
    const transport = await this.getTransport();
    try {
      await transport.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
        },
        JSON.stringify(payload)
      );
      return 'sent';
    } catch (err) {
      const status = err?.statusCode ?? err?.status;
      if (status === 404 || status === 410) {
        await this.subscriptionModel.deleteOne({ endpoint: subscription.endpoint });
        return 'pruned';
      }
      logger.warn({ err, endpoint: subscription.endpoint }, '[TodoReminders] push failed');
      return 'failed';
    }
  }

  // ── The sweep ──────────────────────────────────────────────────────────────

  /**
   * One pass. Finds every pending, not-yet-reminded task whose due *time* has
   * arrived inside the missed-reminder window and pushes it to its owner's
   * devices; then every timed repeating series whose current occurrence has
   * (`dueSeriesOccurrences`).
   *
   * `remindedAt` is stamped whether or not any device accepted the push: a
   * reminder is fired once, and a user with no working subscription is a user
   * with no reminders, not a user with a backlog of them.
   */
  async tick(now = new Date()) {
    const upper = now instanceof Date ? now : new Date(now);
    const lower = new Date(upper.getTime() - MISSED_WINDOW_MS);

    // One-off tasks, and the real rows of a series (a moved or edited
    // occurrence is its own row, and reminds like any task). Series MASTERS
    // are left to the series pass below, which reminds every occurrence.
    const candidates = await this.taskModel.find({
      status: 'pending',
      remindedAt: null,
      isSeriesMaster: { $ne: true },
      dueDate: { $gt: lower, $lte: upper },
    });

    // A date-only task is due on a day, not at a moment — skip it. The
    // stored flag decides when there is one, so a task timed at 6 pm
    // US-Central (= UTC midnight) is reminded; legacy rows use the midnight rule.
    const due = candidates
      .filter((task) => effectiveHasDueTime(task))
      .map((task) => ({ task, payloadTask: task, stamp: { remindedAt: upper } }));
    due.push(...(await this.dueSeriesOccurrences(lower, upper)));

    const summary = { considered: due.length, sent: 0, pruned: 0, failed: 0 };
    if (!due.length) return summary;

    // One subscription read per owner per tick, not per task.
    const subsByUser = new Map();
    const subsFor = async (userId) => {
      const key = String(userId);
      if (!subsByUser.has(key)) {
        subsByUser.set(key, await this.subscriptionModel.find({ createdBy: userId }));
      }
      return subsByUser.get(key);
    };

    for (const { task, payloadTask, stamp } of due) {
      const payload = this.buildPayload(payloadTask);
      const subs = await subsFor(task.createdBy);
      for (const sub of subs) {
        const result = await this.pushTo(sub, payload);
        if (result === 'sent') summary.sent += 1;
        else if (result === 'pruned') summary.pruned += 1;
        else summary.failed += 1;
      }
      await this.taskModel.updateOne({ _id: task._id }, { $set: stamp });
    }

    return summary;
  }

  /**
   * EVERY OCCURRENCE OF A TIMED REPEAT REMINDS (2026-11-28).
   *
   * Occurrences of a series are virtual (`virtual_<masterId>_<epochMs>`) and
   * have no row, so they used to be invisible here: the master reminded on
   * its first occurrence, `remindedAt` was stamped, and the series was silent
   * for ever after. Now each pending, timed master is asked for its latest
   * occurrence inside the SAME missed window a one-off gets,
   * `(now - MISSED_WINDOW_MS, now]`, computed exactly as the lists expand it
   * (wall-clock zone correction, exdates, the D3 late floor). So:
   *
   *   - at most one occurrence per series per tick, the most recent, once;
   *   - a server down longer than the window comes back quiet: the missed
   *     occurrences are never sent, the next one is;
   *   - an occurrence with its own row (moved, edited, ticked or cancelled)
   *     is skipped here: that row reminds as a one-off, or not at all.
   *
   * `remindedOccurrence` records which occurrence was last notified; the
   * master's `remindedAt` is still stamped with when. A master reminded
   * before this field existed has only `remindedAt` (its first occurrence,
   * stamped at send time), and an occurrence at or before that stamp counts
   * as notified, so the change needs no migration and sends nothing twice.
   *
   * An untimed series (date-only, `hasDueTime` false) never reminds.
   */
  async dueSeriesOccurrences(lower, upper) {
    const masters = await this.taskModel.find({
      status: 'pending',
      isSeriesMaster: true,
      recurrenceRule: { $type: 'string' },
    });
    const due = [];
    for (const master of masters) {
      if (!effectiveHasDueTime(master)) continue;
      const occurrence = this.latestOccurrenceIn(master, lower, upper);
      if (!occurrence) continue;
      const at = occurrence.getTime();
      if (master.remindedOccurrence && new Date(master.remindedOccurrence).getTime() >= at) continue;
      if (!master.remindedOccurrence && master.remindedAt && new Date(master.remindedAt).getTime() >= at) continue;
      const ownRow = await this.taskModel.exists({ seriesId: String(master._id), originalDueDate: occurrence });
      if (ownRow) continue;
      const base = typeof master.toObject === 'function' ? master.toObject() : master;
      due.push({
        task: master,
        payloadTask: { ...base, dueDate: occurrence, _id: `virtual_${master._id}_${at}` },
        stamp: { remindedAt: upper, remindedOccurrence: occurrence },
      });
    }
    return due;
  }

  /** The master's latest occurrence in `(lower, upper]`, or null. */
  latestOccurrenceIn(master, lower, upper) {
    let rule;
    try {
      rule = rrulestr(master.recurrenceRule);
    } catch {
      return null;
    }
    const dtstart = rule.options?.dtstart;
    const zone = master.timeZone || null;
    const floor = master.skipMissedBefore ? new Date(master.skipMissedBefore).getTime() : null;
    const exdates = new Set((master.exdates || []).map((d) => new Date(d).getTime()));
    // A raw occurrence can move up to an hour either way under the zone
    // correction, so the raw search is widened and the corrected one re-checked.
    const SLACK = 2 * 60 * 60 * 1000;
    // BYDAY on the zone's local days for a timed series (expandableRule).
    const hits = expandableRule(rule, master)
      .between(new Date(lower.getTime() - SLACK), new Date(upper.getTime() + SLACK), true)
      .map((raw) => correctForZone(raw, dtstart, zone))
      .filter((d) => d > lower && d <= upper)
      .filter((d) => !exdates.has(d.getTime()) && (floor === null || d.getTime() >= floor));
    return hits.length ? hits[hits.length - 1] : null;
  }

  // ── Scheduler ──────────────────────────────────────────────────────────────

  /**
   * Start the 60-second sweep. A no-op (with one log line) when VAPID is not
   * configured, so a dev box without keys boots silently-correct rather than
   * throwing on every tick.
   */
  start({ intervalMs = TICK_INTERVAL_MS } = {}) {
    if (this.timer) return false;
    if (!this.isConfigured()) {
      logger.info('[TodoReminders] VAPID keys not configured — reminder scheduler disabled');
      return false;
    }
    logger.info(`[TodoReminders] scheduler started (every ${intervalMs}ms)`);
    this.timer = setInterval(() => {
      // Overlap guard: a slow tick must never stack on the next one, or the
      // same task could be picked up twice before remindedAt lands.
      if (this.ticking) return;
      this.ticking = true;
      this.tick()
        .then((summary) => {
          if (summary.sent || summary.pruned || summary.failed) {
            logger.info({ summary }, '[TodoReminders] tick');
          }
        })
        .catch((err) => logger.error({ err }, '[TodoReminders] tick failed'))
        .finally(() => {
          this.ticking = false;
        });
    }, intervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
    return true;
  }

  stop() {
    if (!this.timer) return false;
    clearInterval(this.timer);
    this.timer = null;
    this.ticking = false;
    logger.info('[TodoReminders] scheduler stopped');
    return true;
  }
}

const reminderService = new ReminderService();
export default reminderService;
