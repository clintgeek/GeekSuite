/**
 * todogeekRepeatRules.test.js
 *
 * The repeat rules the client writes from 2026-11-29, and the fix path for
 * repeats stored timed before 2026-11-28:
 *
 *   1. BYDAY means the LOCAL weekday for a timed, zoned series
 *      (taskService.expandableRule). rrule evaluates BYDAY in UTC, so "every
 *      weekday at 9 pm Central" (03:00Z the next UTC day) fired Sun-Thu.
 *      Lists, a master's first occurrence and push reminders all agree.
 *      A date-only weekday series needs no shift and gets none. Rules
 *      without BYDAY (with or without INTERVAL) expand exactly as before.
 *   2. "Clear the time, save every one" makes a series cleanly date-only:
 *      shiftSeries snaps DTSTART, the master's date, exdates and the
 *      overrides' keys to the nearest UTC midnight, so a series written in
 *      summer (DTSTART 14:00Z) does not read one day early in winter.
 */

import mongoose from 'mongoose';

const { default: Task } = await import('../graphql/todogeek/models/Task.js');
const { default: taskService, expandableRule, formatDtstart } =
  await import('../graphql/todogeek/services/taskService.js');
const { default: reminderService } = await import('../graphql/todogeek/services/reminderService.js');
const { default: rrulePkg } = await import('rrule');

const { rrulestr } = rrulePkg;

const ALICE = new mongoose.Types.ObjectId();
const CHICAGO = 'America/Chicago';
const DAY = 86400000;
const WEEKDAYS = 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';

const rule = (start, rrule) => `DTSTART:${formatDtstart(start)}\nRRULE:${rrule}`;

/** A series master stored straight into Mongo, the way an older client left it. */
const makeMaster = (start, rrule, overrides = {}) =>
  Task.create({
    content: 'repeat',
    createdBy: ALICE,
    status: 'pending',
    originalDate: start,
    dueDate: start,
    hasDueTime: true,
    timeZone: CHICAGO,
    recurrenceRule: rule(start, rrule),
    isSeriesMaster: true,
    ...overrides,
  });

const localParts = (date, timeZone = CHICAGO) => {
  const parts = {};
  for (const { type, value } of new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', weekday: 'short', hour: '2-digit', minute: '2-digit',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date)) parts[type] = value;
  return { weekday: parts.weekday, time: `${parts.hour}:${parts.minute}`, day: `${parts.year}-${parts.month}-${parts.day}` };
};

const utcWeekday = (date) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getUTCDay()];

/** The virtual occurrences of one series in the 'all' view anchored on `startDate`. */
const occurrencesOf = async (master, startDate) => {
  const tasks = await taskService.getTasksForDateRange({ userId: ALICE, startDate, viewType: 'all' });
  return tasks
    .filter((t) => t.isVirtual && String(t.seriesId) === String(master._id))
    .sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
};

beforeAll(async () => {
  await Task.db.asPromise();
}, 60000);

afterEach(async () => {
  await Task.deleteMany({});
});

afterAll(async () => {
  await Task.db.close();
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

/* ────────────────────────────────────────────────────────────────────────── */

describe('FIX 1 — BYDAY is the local weekday for a timed series', () => {
  test('expandableRule only steps in for a timed, zoned rule that names weekdays', () => {
    const start = new Date('2026-10-27T02:00:00.000Z');
    const timed = { dueDate: start, hasDueTime: true, timeZone: CHICAGO };
    for (const plain of ['FREQ=DAILY;INTERVAL=3', 'FREQ=WEEKLY;INTERVAL=2', 'FREQ=MONTHLY;INTERVAL=3', 'FREQ=WEEKLY']) {
      const r = rrulestr(rule(start, plain));
      expect(expandableRule(r, timed)).toBe(r);
    }
    const weekdays = rrulestr(rule(start, WEEKDAYS));
    expect(expandableRule(weekdays, { ...timed, hasDueTime: false })).toBe(weekdays);
    expect(expandableRule(weekdays, { ...timed, timeZone: null })).toBe(weekdays);
    expect(expandableRule(weekdays, timed)).not.toBe(weekdays);
  });

  test('rules without BYDAY expand exactly as before (INTERVAL included)', async () => {
    // 9 am Central, written in summer: DST correction keeps 09:00 local.
    const start = new Date('2026-07-06T14:00:00.000Z');
    const cases = [
      ['FREQ=DAILY;INTERVAL=3', 3],
      ['FREQ=WEEKLY;INTERVAL=2', 14],
    ];
    for (const [rrule, stepDays] of cases) {
      const master = await makeMaster(start, rrule);
      const rows = await occurrencesOf(master, '2026-11-28');
      expect(rows.length).toBeGreaterThan(2);
      for (const row of rows) {
        expect(localParts(new Date(row.dueDate)).time).toBe('09:00');
        const days = Math.round((Date.parse(localParts(new Date(row.dueDate)).day) - Date.parse('2026-07-06')) / DAY);
        expect(days % stepDays).toBe(0);
      }
      await Task.deleteMany({});
    }
    const monthly = await makeMaster(start, 'FREQ=MONTHLY;INTERVAL=3');
    const rows = await occurrencesOf(monthly, '2026-11-28');
    // Jul 6 → Oct 6 → Jan 6 → Apr 6: the carried October one, January inside
    // the window, and April as the one occurrence past it ("Later").
    expect(rows.map((r) => localParts(new Date(r.dueDate)).day)).toEqual(['2026-10-06', '2027-01-06', '2027-04-06']);
  });

  test('a timed weekday series at 9 pm Central lands on local Mon-Fri only, at 21:00 across the DST change', async () => {
    // Mon 26 Oct 2026, 21:00 CDT = 02:00Z Tue. DST ends Sun 1 Nov.
    const start = new Date('2026-10-27T02:00:00.000Z');
    const master = await makeMaster(start, WEEKDAYS);
    const rows = await occurrencesOf(master, '2026-10-28');

    expect(rows.length).toBeGreaterThan(40);
    const local = rows.map((r) => localParts(new Date(r.dueDate)));
    for (const { weekday, time } of local) {
      expect(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']).toContain(weekday);
      expect(time).toBe('21:00');
    }
    const days = local.map((l) => l.day);
    // Both sides of the change, every weekday, no weekend.
    expect(days).toEqual(expect.arrayContaining(['2026-10-30', '2026-11-02', '2026-11-06']));
    expect(days).not.toContain('2026-11-01');
    expect(days).not.toContain('2026-11-08');
    // Consecutive weekdays: Fri is followed by Mon, every other day by the next.
    for (let i = 1; i < days.length; i += 1) {
      const gap = (Date.parse(days[i]) - Date.parse(days[i - 1])) / DAY;
      expect(gap).toBe(local[i - 1].weekday === 'Fri' ? 3 : 1);
    }
    // Every occurrence still says it is timed and zoned.
    expect(rows.every((r) => r.hasDueTime === true && r.timeZone === CHICAGO)).toBe(true);
  });

  test('a date-only weekday series yields Mon-Fri days at UTC midnight and skips Sat/Sun (no shift, zone or not)', async () => {
    const start = new Date('2026-11-16T00:00:00.000Z'); // a Monday
    for (const timeZone of [null, CHICAGO]) {
      const master = await makeMaster(start, WEEKDAYS, { hasDueTime: false, timeZone });
      const rows = await occurrencesOf(master, '2026-11-28');
      expect(rows.length).toBeGreaterThan(40);
      for (const row of rows) {
        const d = new Date(row.dueDate);
        expect(d.getTime() % DAY).toBe(0);
        expect(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']).toContain(utcWeekday(d));
        expect(row.hasDueTime).toBe(false);
      }
      const days = rows.map((r) => new Date(r.dueDate).toISOString().slice(0, 10));
      expect(days).toEqual(expect.arrayContaining(['2026-11-27', '2026-11-30', '2026-12-04', '2026-12-07']));
      expect(days).not.toContain('2026-11-28');
      expect(days).not.toContain('2026-11-29');
      await Task.deleteMany({});
    }
  });

  test('a master’s first occurrence is its local Friday, not the next UTC weekday', async () => {
    // Fri 4 Dec 2026, 21:00 CST = 03:00Z Sat.
    const start = new Date('2026-12-05T03:00:00.000Z');
    const master = await makeMaster(start, WEEKDAYS);
    expect(taskService.firstOccurrenceOf(master).toISOString()).toBe(start.toISOString());
  });

  test('documented: a DTSTART on a day BYDAY does not name is not an occurrence', async () => {
    // rrule (2.x) does not force DTSTART into the set, so a weekday series
    // started on Saturday 28 Nov first occurs on Monday 30 Nov. The client
    // avoids starting a weekday series on a weekend.
    const sat = new Date('2026-11-28T00:00:00.000Z');
    const master = await makeMaster(sat, WEEKDAYS, { hasDueTime: false, timeZone: null });
    expect(taskService.firstOccurrenceOf(master).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    const days = (await occurrencesOf(master, '2026-11-28')).map((r) => new Date(r.dueDate).toISOString().slice(0, 10));
    expect(days).not.toContain('2026-11-28');
    expect(days[0]).toBe('2026-11-30');

    // The same for a timed series started on a local Saturday evening.
    const satEvening = new Date('2026-11-29T03:00:00.000Z'); // Sat 28 Nov, 21:00 CST
    const timed = await makeMaster(satEvening, WEEKDAYS);
    expect(localParts(taskService.firstOccurrenceOf(timed)).day).toBe('2026-11-30');
  });

  test('"this and future" from a winter Friday ends the old series on Thursday: one Friday, not two', async () => {
    // Written in summer time (raw occurrences run an hour off the shown ones
    // in winter), split at Fri 4 Dec, 21:00 CST = 03:00Z Sat.
    const start = new Date('2026-10-27T02:00:00.000Z');
    const master = await makeMaster(start, WEEKDAYS);
    const friday = new Date('2026-12-05T03:00:00.000Z');
    const fresh = await taskService.updateTask(
      `virtual_${master._id}_${friday.getTime()}`,
      { content: 'repeat, renamed' },
      'FUTURE_INSTANCES',
      ALICE
    );
    const tasks = await taskService.getTasksForDateRange({ userId: ALICE, startDate: '2026-12-03', viewType: 'all' });
    const onFriday = tasks.filter((t) => t.isVirtual && localParts(new Date(t.dueDate)).day === '2026-12-04');
    expect(onFriday).toHaveLength(1);
    expect(String(onFriday[0].seriesId)).toBe(String(fresh._id));
    expect(new Date(onFriday[0].dueDate).toISOString()).toBe(friday.toISOString());
    const old = tasks.filter((t) => t.isVirtual && String(t.seriesId) === String(master._id));
    expect(old.map((t) => localParts(new Date(t.dueDate)).day).sort().pop()).toBe('2026-12-03');
  });

  test('push reminders: the Friday 9 pm occurrence is found, a Sunday 9 pm one is not', async () => {
    const start = new Date('2026-10-27T02:00:00.000Z'); // Mon 26 Oct, 21:00 CDT
    const master = await makeMaster(start, WEEKDAYS);

    // Fri 4 Dec, 21:01 CST.
    const fri = new Date('2026-12-05T03:01:00.000Z');
    const friDue = await reminderService.dueSeriesOccurrences(new Date(fri.getTime() - 15 * 60000), fri);
    expect(friDue).toHaveLength(1);
    expect(String(friDue[0].task._id)).toBe(String(master._id));
    expect(new Date(friDue[0].payloadTask.dueDate).toISOString()).toBe('2026-12-05T03:00:00.000Z');

    // Sun 6 Dec, 21:01 CST — nothing.
    const sun = new Date('2026-12-07T03:01:00.000Z');
    expect(await reminderService.dueSeriesOccurrences(new Date(sun.getTime() - 15 * 60000), sun)).toHaveLength(0);

    // And in summer time, before the change: Fri 30 Oct, 21:00 CDT = 02:00Z Sat.
    const friCdt = new Date('2026-10-31T02:00:00.000Z');
    const hit = reminderService.latestOccurrenceIn(master, new Date(friCdt.getTime() - 60000), friCdt);
    expect(hit?.toISOString()).toBe('2026-10-31T02:00:00.000Z');
  });
});

/* ────────────────────────────────────────────────────────────────────────── */

describe('FIX 2 — clearing the time for every one makes a series cleanly date-only', () => {
  /**
   * The owner's fix path: open an occurrence, clear Time, "Save every one".
   * The client sends the occurrence's local day as a yyyy-MM-dd → UTC midnight.
   */
  const clearTimeForAll = (master, occurrence, day) =>
    taskService.updateTask(
      `virtual_${master._id}_${occurrence.getTime()}`,
      { dueDate: new Date(`${day}T00:00:00.000Z`), hasDueTime: false },
      'ALL_INSTANCES',
      ALICE
    );

  const assertCleanDateOnly = async (masterId) => {
    const master = await Task.findById(masterId);
    expect(master.hasDueTime).toBe(false);
    expect(master.remindedAt).toBeNull();
    expect(master.remindedOccurrence ?? null).toBeNull();
    expect(new Date(master.dueDate).getTime() % DAY).toBe(0);
    expect(rrulestr(master.recurrenceRule).options.dtstart.getTime() % DAY).toBe(0);

    const rows = await occurrencesOf(master, '2026-11-28');
    expect(rows.length).toBeGreaterThan(30);
    for (const row of rows) {
      expect(new Date(row.dueDate).getTime() % DAY).toBe(0);
      expect(row.hasDueTime).toBe(false);
    }
    const days = rows.map((r) => new Date(r.dueDate).toISOString().slice(0, 10));
    return { master, days };
  };

  /** Consecutive inside the dense window (the 'all' view adds one "Later" past it). */
  const consecutive = (all) => {
    const days = all.filter((d) => d <= '2027-01-28');
    expect(days.length).toBeGreaterThan(5);
    for (let i = 1; i < days.length; i += 1) {
      expect((Date.parse(days[i]) - Date.parse(days[i - 1])) / DAY).toBe(1);
    }
  };

  const assertSilent = async () => {
    // 09:00 CST on the 30th, and the UTC midnight of the day itself.
    for (const at of [new Date('2026-11-30T15:00:00.000Z'), new Date('2026-11-30T00:00:00.000Z'), new Date('2026-12-01T15:01:00.000Z')]) {
      expect(await reminderService.dueSeriesOccurrences(new Date(at.getTime() - 15 * 60000), at)).toHaveLength(0);
    }
  };

  test('END TO END: a daily 9 am series written in July (14:00Z) becomes date-only on the right days', async () => {
    const july = new Date('2026-07-06T14:00:00.000Z'); // Mon 6 Jul, 09:00 CDT
    const master = await makeMaster(july, 'FREQ=DAILY', {
      remindedAt: new Date('2026-11-27T15:00:00.000Z'),
      remindedOccurrence: new Date('2026-11-27T15:00:00.000Z'),
      // Summer bookkeeping: a deleted day, and a ticked one, both 09:00 CDT.
      exdates: [new Date('2026-10-01T14:00:00.000Z')],
    });
    await Task.create({
      content: 'repeat', createdBy: ALICE, status: 'completed',
      seriesId: String(master._id), originalDueDate: new Date('2026-10-02T14:00:00.000Z'),
      dueDate: new Date('2026-10-02T14:00:00.000Z'), hasDueTime: true,
    });
    // A winter override: 3 Dec's occurrence, renamed.
    await Task.create({
      content: 'repeat (moved)', createdBy: ALICE, status: 'pending',
      seriesId: String(master._id), originalDueDate: new Date('2026-12-03T15:00:00.000Z'),
      dueDate: new Date('2026-12-03T15:00:00.000Z'), hasDueTime: true,
    });

    // Before: Mon 30 Nov's occurrence is at 09:00 CST = 15:00Z.
    const before = await occurrencesOf(master, '2026-11-28');
    const occurrence = before.map((r) => new Date(r.dueDate)).find((d) => d.toISOString() === '2026-11-30T15:00:00.000Z');
    expect(occurrence).toBeDefined();

    const updated = await clearTimeForAll(master, occurrence, '2026-11-30');
    expect(updated.hasDueTime).toBe(false);

    const { master: after, days } = await assertCleanDateOnly(master._id);
    expect(rrulestr(after.recurrenceRule).options.dtstart.toISOString()).toBe('2026-07-06T00:00:00.000Z');
    expect(new Date(after.dueDate).toISOString()).toBe('2026-07-06T00:00:00.000Z');
    expect(after.exdates.map((d) => d.toISOString())).toEqual(['2026-10-01T00:00:00.000Z']);

    const keys = (await Task.find({ seriesId: String(master._id) })).map((o) => o.originalDueDate.toISOString()).sort();
    expect(keys).toEqual(['2026-10-02T00:00:00.000Z', '2026-12-03T00:00:00.000Z']);

    // Consecutive days through the 30th; 3 Dec is its override's (a real row).
    expect(days).toEqual(expect.arrayContaining(['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-04']));
    expect(days).not.toContain('2026-12-03');
    expect(new Set(days).size).toBe(days.length);
    consecutive(days.filter((d) => d < '2026-12-03'));
    consecutive(days.filter((d) => d > '2026-12-03'));

    await assertSilent();
  });

  test('a daily 9 am series written in winter (15:00Z) gives the same result', async () => {
    const nov = new Date('2026-11-02T15:00:00.000Z'); // Mon 2 Nov, 09:00 CST
    const master = await makeMaster(nov, 'FREQ=DAILY');
    await clearTimeForAll(master, new Date('2026-11-30T15:00:00.000Z'), '2026-11-30');

    const { master: after, days } = await assertCleanDateOnly(master._id);
    expect(rrulestr(after.recurrenceRule).options.dtstart.toISOString()).toBe('2026-11-02T00:00:00.000Z');
    expect(days).toEqual(expect.arrayContaining(['2026-11-29', '2026-11-30', '2026-12-01']));
    consecutive(days);
    await assertSilent();
  });

  test('an occurrence already at UTC midnight (delta 0) is still made date-only on its own day', async () => {
    // Midnight London, written in summer: 00:00 BST on 6 Jul = 23:00Z on the 5th.
    // In winter the occurrence IS 00:00Z, so the client's yyyy-MM-dd equals it.
    const july = new Date('2026-07-05T23:00:00.000Z');
    const master = await makeMaster(july, 'FREQ=DAILY', { timeZone: 'Europe/London' });
    await clearTimeForAll(master, new Date('2026-12-01T00:00:00.000Z'), '2026-12-01');

    const { master: after, days } = await assertCleanDateOnly(master._id);
    expect(rrulestr(after.recurrenceRule).options.dtstart.toISOString()).toBe('2026-07-06T00:00:00.000Z');
    expect(days).toEqual(expect.arrayContaining(['2026-11-30', '2026-12-01']));
    consecutive(days);
  });

  test('a timed shift ("change the time for all") is not snapped', async () => {
    const nov = new Date('2026-11-02T15:00:00.000Z');
    const master = await makeMaster(nov, 'FREQ=DAILY');
    await taskService.updateTask(
      `virtual_${master._id}_${new Date('2026-11-30T15:00:00.000Z').getTime()}`,
      { dueDate: new Date('2026-11-30T16:30:00.000Z'), hasDueTime: true },
      'ALL_INSTANCES',
      ALICE
    );
    const after = await Task.findById(master._id);
    expect(after.hasDueTime).toBe(true);
    expect(rrulestr(after.recurrenceRule).options.dtstart.toISOString()).toBe('2026-11-02T16:30:00.000Z');
  });
});
