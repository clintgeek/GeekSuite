import FitnessPushSubscription from './models/FitnessPushSubscription.js';
import FitnessReminderSent from './models/FitnessReminderSent.js';
import FoodLog from './models/FoodLog.js';
import Medication from './models/Medication.js';
import UserSettings from './models/UserSettings.js';
import { slotOutstanding } from './medicationDue.js';
import { isPushConfigured, loadWebPush, sendPush } from '../shared/webPush.js';
import { requireUser } from './ownership.js';
import { utcDayRange } from '@geeksuite/utils/dates';
import logger from '../../lib/logger.js';
import userSettingsModule from '@geeksuite/schemas/fitnessgeek/userSettings';

const { REMINDER_DEFAULT_TIMES } = userSettingsModule;

/**
 * FitnessGeek's reminders: a push when a meal has nothing logged, or a
 * medication slot isn't ticked, at the time the person chose. Everything is
 * off until they turn it on.
 *
 * Modelled on TodoGeek's reminderService; the devices, the settings and the
 * sweep are separate.
 */

/** Later than this and it is not sent that day: a server back up is quiet. */
export const WINDOW_MINUTES = 30;
export const TICK_INTERVAL_MS = 60 * 1000;
/** A sweep still going after this is left behind, so the next one can run. */
export const TICK_DEADLINE_MS = 50 * 1000;

/**
 * What each one says. Lock screens are public, so never what was eaten or
 * which medication: only that there is something to do.
 */
const MESSAGES = {
  meals: {
    breakfast: { title: 'Breakfast', body: 'Nothing logged for breakfast yet.' },
    lunch: { title: 'Lunch', body: 'Nothing logged for lunch yet.' },
    dinner: { title: 'Dinner', body: 'Nothing logged for dinner yet.' },
  },
  meds: {
    morning: { title: 'Morning medication', body: 'Tap to tick it off.' },
    afternoon: { title: 'Afternoon medication', body: 'Tap to tick it off.' },
    evening: { title: 'Evening medication', body: 'Tap to tick it off.' },
    bedtime: { title: 'Bedtime medication', body: 'Tap to tick it off.' },
  },
};

export const payloadFor = (group, name) => ({
  ...MESSAGES[group][name],
  url: '/',
  // The same tag every day, so today's replaces yesterday's unread one.
  tag: `fitnessgeek-${group}-${name}`,
});

/** Stored preferences with every gap filled: off, at the default time. */
export function reminderPrefs(stored) {
  return Object.fromEntries(Object.entries(REMINDER_DEFAULT_TIMES).map(([group, times]) => [
    group,
    Object.fromEntries(Object.entries(times).map(([name, at]) => {
      const own = stored?.[group]?.[name];
      return [name, { on: own?.on === true, at: own?.at || at }];
    })),
  ]));
}

/** The calendar day and minute of the day in `timeZone`. Throws on a zone that isn't one. */
export function localClock(now, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

const minutesOf = (at) => {
  const [h, m] = at.split(':').map(Number);
  return h * 60 + m;
};

class FitnessReminderService {
  constructor() {
    this.transport = null;
    this.timer = null;
    this.ticking = false;
  }

  /** Tests hand in a stub with `sendNotification`; null goes back to `web-push`. */
  setTransport(transport) {
    this.transport = transport;
  }

  async getTransport() {
    this.transport ||= await loadWebPush();
    return this.transport;
  }

  // ── Devices ────────────────────────────────────────────────────────────────

  async listSubscriptions(userId) {
    return FitnessPushSubscription.find({ user_id: requireUser(userId) }).sort({ updatedAt: -1 });
  }

  /** One row per device. Saving again moves its zone, and its owner, with it. */
  async saveSubscription({ endpoint, keys, userAgent, timeZone }, userId) {
    requireUser(userId);
    return FitnessPushSubscription.findOneAndUpdate(
      { endpoint },
      { endpoint, user_id: userId, keys: { p256dh: keys.p256dh, auth: keys.auth }, userAgent: userAgent || null, timeZone },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
  }

  async removeSubscription(endpoint, userId) {
    const { deletedCount } = await FitnessPushSubscription.deleteOne({ endpoint, user_id: requireUser(userId) });
    return deletedCount > 0;
  }

  // ── The sweep ──────────────────────────────────────────────────────────────

  /** Is the thing this would remind about still not done on that day? */
  async stillToDo(userId, group, name, date) {
    const { start, end } = utcDayRange(date);
    const onDay = { user_id: userId, log_date: { $gte: start, $lte: end } };
    if (group === 'meals') return !(await FoodLog.exists({ ...onDay, meal_type: name }));
    const meds = await Medication.find({ user_id: userId, deleted_at: null }).lean();
    if (!meds.length) return false;
    // The dose log's model is the REST backend's alone; read as `purge` does.
    const logs = await Medication.db.collection('medicationlogs').find({ ...onDay, time_of_day: name }).toArray();
    return slotOutstanding(meds, logs, name, date);
  }

  async remind(userId, devices, stored, now, summary) {
    // One clock per person, from the device that checked in last: two phones
    // in two zones must not make one breakfast due twice.
    const { date, minutes } = localClock(now, devices[0].timeZone);
    for (const [group, slots] of Object.entries(reminderPrefs(stored))) {
      for (const [name, { on, at }] of Object.entries(slots)) {
        const late = minutes - minutesOf(at);
        if (!on || late < 0 || late >= WINDOW_MINUTES) continue;
        if (!await this.stillToDo(userId, group, name, date)) continue;
        // Taken before it is sent: a crash in between loses one reminder
        // rather than sending it every minute.
        if (!await FitnessReminderSent.claim(userId, `${group}.${name}`, date)) continue;
        const transport = await this.getTransport();
        const results = [];
        for (const subscription of devices) {
          const result = await sendPush({
            transport,
            model: FitnessPushSubscription,
            subscription,
            payload: payloadFor(group, name),
            // A phone that was off gets it while it is still true, or not at all.
            options: { TTL: WINDOW_MINUTES * 60 },
            label: 'FitnessReminders',
          });
          summary[result] += 1;
          results.push(result);
        }
        // No device took it and at least one may yet: the next sweep in the
        // window tries again. One that took it is never sent it twice.
        if (results.includes('failed') && !results.includes('sent')) {
          await FitnessReminderSent.release(userId, `${group}.${name}`, date);
        }
      }
    }
  }

  async tick(now = new Date()) {
    const summary = { sent: 0, pruned: 0, failed: 0 };
    const devices = new Map();
    for (const sub of await FitnessPushSubscription.find({}).sort({ updatedAt: -1 }).lean()) {
      devices.set(sub.user_id, [...(devices.get(sub.user_id) || []), sub]);
    }
    if (!devices.size) return summary;
    const settings = await UserSettings.find({ user_id: { $in: [...devices.keys()] } }).select('user_id reminders').lean();
    for (const { user_id: userId, reminders } of settings) {
      try {
        await this.remind(userId, devices.get(userId), reminders, now, summary);
      } catch (err) {
        // One person's bad row is not everybody's.
        logger.error({ err, userId }, '[FitnessReminders] could not remind');
      }
    }
    return summary;
  }

  // ── Scheduler ──────────────────────────────────────────────────────────────

  /** Start the 60-second sweep. A logged no-op when VAPID is not configured. */
  start({ intervalMs = TICK_INTERVAL_MS, deadlineMs = TICK_DEADLINE_MS } = {}) {
    if (this.timer) return false;
    if (!isPushConfigured()) {
      logger.info('[FitnessReminders] VAPID keys not configured — reminder scheduler disabled');
      return false;
    }
    logger.info(`[FitnessReminders] scheduler started (every ${intervalMs}ms)`);
    this.timer = setInterval(() => {
      if (this.ticking) return; // a slow sweep never stacks on the next
      this.ticking = true;
      let timer;
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(reject, deadlineMs, new Error(`no answer after ${deadlineMs}ms`));
      });
      Promise.race([this.tick(), deadline])
        .then((summary) => {
          if (summary.sent || summary.pruned || summary.failed) logger.info({ summary }, '[FitnessReminders] tick');
        })
        .catch((err) => logger.error({ err }, '[FitnessReminders] tick failed'))
        .finally(() => {
          clearTimeout(timer);
          this.ticking = false;
        });
    }, intervalMs);
    this.timer.unref?.();
    return true;
  }

  stop() {
    if (!this.timer) return false;
    clearInterval(this.timer);
    this.timer = null;
    this.ticking = false;
    logger.info('[FitnessReminders] scheduler stopped');
    return true;
  }
}

export default new FitnessReminderService();
