/**
 * FitnessGeek's reminders: a push at the person's own time when a meal has
 * nothing logged or a medication slot isn't ticked. The clock is handed in and
 * the sender is a stub; the database is real.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const load = async (p) => (await import(`../graphql/${p}`)).default;
const Subscription = await load('fitnessgeek/models/FitnessPushSubscription.js');
const Sent = await load('fitnessgeek/models/FitnessReminderSent.js');
const FoodLog = await load('fitnessgeek/models/FoodLog.js');
const Medication = await load('fitnessgeek/models/Medication.js');
const UserSettings = await load('fitnessgeek/models/UserSettings.js');
const TodoSubscription = await load('todogeek/models/PushSubscription.js');
const { default: service, localClock } = await import('../graphql/fitnessgeek/reminderService.js');
const { resolvers } = await import('../graphql/fitnessgeek/resolvers.js');

const Q = resolvers.Query;
const M = resolvers.Mutation;
const ALICE = String(new mongoose.Types.ObjectId());
const BOB = String(new mongoose.Types.ObjectId());
const ctx = (id) => ({ user: { id } });
const CHICAGO = 'America/Chicago';
const LA = 'America/Los_Angeles';
const DAY = '2026-12-28'; // a Monday
/** 28 December's wall clock in Chicago (UTC-6), as an instant. */
const at = (hhmm, day = DAY) => new Date(`${day}T${hhmm}:00.000-06:00`);
const day = (ymd = DAY) => new Date(`${ymd}T00:00:00.000Z`);

let sends;
let failWith;
const device = (user = ALICE, timeZone = CHICAGO, name = 'phone') => M.saveFitnessPushSubscription(null, {
  endpoint: `https://push.example/${user}/${name}`, keys: { p256dh: 'p', auth: 'a' }, userAgent: 'test', timeZone,
}, ctx(user));
const turnOn = (input, user = ALICE) => M.setFitnessReminders(null, { input }, ctx(user));
const breakfastOn = (user) => turnOn({ meals: { breakfast: { on: true } } }, user);
const eat = (meal_type, ymd, user = ALICE) => FoodLog.create({
  user_id: user, log_date: day(ymd), meal_type, food_item_id: new mongoose.Types.ObjectId(), servings: 1,
});
const pill = (extra = {}) => Medication.create({ user_id: ALICE, display_name: 'Lisinopril', times_of_day: ['morning'], ...extra });
const tickOff = (med, { slot = 'morning', taken = true, ymd = DAY, when = at('07:00') } = {}) =>
  Medication.db.collection('medicationlogs').insertOne({
    user_id: ALICE, medication_id: med._id, log_date: day(ymd), time_of_day: slot, taken, created_at: when,
  });
const titles = () => sends.map((s) => s.payload.title);

beforeAll(async () => {
  await Subscription.db.asPromise();
  await Promise.all([Subscription.init(), Sent.init(), UserSettings.init()]);
}, 60000);

beforeEach(() => {
  sends = [];
  failWith = null;
  service.setTransport({
    sendNotification: async ({ endpoint }, payload, options) => {
      sends.push({ endpoint, payload: JSON.parse(payload), raw: payload, options });
      if (failWith) throw failWith;
    },
  });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all([Subscription, Sent, FoodLog, Medication, UserSettings, TodoSubscription].map((m) => m.deleteMany({})));
  await Medication.db.collection('medicationlogs').deleteMany({});
});

afterAll(async () => {
  service.stop();
  service.setTransport(null);
  await Subscription.db.close();
  await TodoSubscription.db.close();
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

describe('a meal', () => {
  test('is reminded once that day, on every device, and again the next', async () => {
    await device();
    await device(ALICE, CHICAGO, 'tablet');
    await breakfastOn();
    await service.tick(at('08:29'));
    expect(sends).toEqual([]);
    for (const time of ['08:30', '08:31', '08:45']) await service.tick(at(time));
    expect(sends.map((s) => s.endpoint).sort()).toEqual([`https://push.example/${ALICE}/phone`, `https://push.example/${ALICE}/tablet`]);
    expect(sends[0].payload).toEqual({
      title: 'Breakfast', body: 'Nothing logged for breakfast yet.', url: '/', tag: 'fitnessgeek-meals-breakfast',
    });
    expect(sends[0].options).toEqual({ TTL: 1800, timeout: 10000 });
    await service.tick(at('08:30', '2026-12-29'));
    expect(sends).toHaveLength(4);
  });

  test('two sweeps at the same moment send it once', async () => {
    await device();
    await breakfastOn();
    await Promise.all([service.tick(at('08:30')), service.tick(at('08:30'))]);
    expect(sends).toHaveLength(1);
  });

  test('already logged is left alone; another meal, day or person’s is not it', async () => {
    await device();
    await turnOn({ meals: { breakfast: { on: true }, dinner: { on: true } } });
    await eat('breakfast');
    await eat('dinner', '2026-12-27');
    await eat('dinner', DAY, BOB);
    await service.tick(at('08:30'));
    // 7pm in Chicago is already the 29th in UTC.
    await service.tick(at('19:00'));
    expect(titles()).toEqual(['Dinner']);
  });

  test('half an hour late is too late, and is not sent when it comes back', async () => {
    await device();
    await breakfastOn();
    await service.tick(at('09:00'));
    await service.tick(at('14:00'));
    expect(sends).toEqual([]);
    await service.tick(at('08:59', '2026-12-29'));
    expect(sends).toHaveLength(1);
  });
});

describe('whose clock', () => {
  test('one instant is breakfast in Chicago and not yet in Los Angeles', async () => {
    await device(ALICE, CHICAGO);
    await device(BOB, LA);
    await breakfastOn(ALICE);
    await breakfastOn(BOB);
    await service.tick(at('08:30'));
    expect(sends.map((s) => s.endpoint)).toEqual([`https://push.example/${ALICE}/phone`]);
    await service.tick(at('10:30'));
    expect(sends.map((s) => s.endpoint)).toEqual([`https://push.example/${ALICE}/phone`, `https://push.example/${BOB}/phone`]);
  });

  test('the day is the local one, across the date line and a clock change', () => {
    expect(localClock(new Date('2026-12-29T03:00:00Z'), CHICAGO)).toEqual({ date: '2026-12-28', minutes: 21 * 60 });
    expect(localClock(new Date('2026-12-29T06:00:00Z'), CHICAGO)).toEqual({ date: '2026-12-29', minutes: 0 });
    expect(localClock(new Date('2026-07-01T13:30:00Z'), CHICAGO)).toEqual({ date: '2026-07-01', minutes: 8 * 60 + 30 });
  });

  test('two devices in two zones: the one saved last keeps the time, and it goes once', async () => {
    await device(ALICE, LA, 'old laptop');
    await device(ALICE, CHICAGO, 'phone');
    await breakfastOn();
    await service.tick(at('08:30'));
    expect(sends).toHaveLength(2);
    await service.tick(at('10:30')); // 8:30 where the laptop was
    expect(sends).toHaveLength(2);
  });
});

describe('medication', () => {
  test('a slot not all ticked is reminded, and no name is in what is sent', async () => {
    await device();
    await turnOn({ meds: { morning: { on: true }, evening: { on: true } } });
    const one = await pill();
    await pill({ display_name: 'Ozempic', brand_name: 'Ozempic', times_of_day: [] });
    await tickOff(one);
    await service.tick(at('08:00'));
    await service.tick(at('19:00')); // nothing is due in the evening
    expect(sends.map((s) => s.payload)).toEqual([
      { title: 'Morning medication', body: 'Tap to tick it off.', url: '/', tag: 'fitnessgeek-meds-morning' },
    ]);
    expect(sends[0].raw).not.toMatch(/lisinopril|ozempic/i);
  });

  test('all ticked is left alone, until one is unticked', async () => {
    await device();
    await turnOn({ meds: { morning: { on: true } } });
    const med = await pill();
    await tickOff(med, { when: at('07:00') });
    await service.tick(at('08:00'));
    expect(sends).toEqual([]);
    await tickOff(med, { taken: false, when: at('08:05') });
    await service.tick(at('08:06'));
    expect(titles()).toEqual(['Morning medication']);
  });

  test('yesterday’s tick does not count, and one not due, stopped or removed is not asked for', async () => {
    await device();
    await turnOn({ meds: { morning: { on: true } } });
    await pill({ schedule_kind: 'some_days', schedule_days: ['tue'] });
    await pill({ display_name: 'Stopped', stopped_on: DAY });
    await pill({ display_name: 'Removed', deleted_at: new Date() });
    await service.tick(at('08:00'));
    expect(sends).toEqual([]);
    const daily = await pill({ display_name: 'Daily' });
    await tickOff(daily, { ymd: '2026-12-27' });
    await service.tick(at('08:01'));
    expect(sends).toHaveLength(1);
  });
});

describe('who is asked', () => {
  test('nothing is on until it is turned on, whatever the old notification switches say', async () => {
    await device();
    await pill();
    // As every row is before this: written straight in, with no `reminders`.
    await UserSettings.collection.insertOne({ user_id: ALICE, notifications: { enabled: true, daily_reminder: true, goal_reminders: true } });
    for (let h = 0; h < 24; h += 1) {
      for (const m of ['00', '30']) await service.tick(at(`${String(h).padStart(2, '0')}:${m}`));
    }
    expect(sends).toEqual([]);
    const { meals, meds } = await Q.fitnessReminders(null, {}, ctx(ALICE));
    expect(meals).toEqual({ breakfast: { on: false, at: '08:30' }, lunch: { on: false, at: '12:30' }, dinner: { on: false, at: '19:00' } });
    expect(meds).toEqual({
      morning: { on: false, at: '08:00' }, afternoon: { on: false, at: '13:00' }, evening: { on: false, at: '19:00' }, bedtime: { on: false, at: '22:00' },
    });
  });

  test('a phone that asked for TodoGeek’s gets none of these', async () => {
    await TodoSubscription.create({ createdBy: ALICE, endpoint: 'https://push.example/todo', keys: { p256dh: 'p', auth: 'a' } });
    await breakfastOn();
    await service.tick(at('08:30'));
    expect(sends).toEqual([]);
  });

  test('a gone device is forgotten; a push that merely failed is not', async () => {
    await device();
    await breakfastOn();
    failWith = Object.assign(new Error('try later'), { statusCode: 503 });
    expect(await service.tick(at('08:30'))).toMatchObject({ failed: 1 });
    expect(await Subscription.countDocuments({})).toBe(1);
    failWith = Object.assign(new Error('gone'), { statusCode: 410 });
    expect(await service.tick(at('08:30', '2026-12-29'))).toMatchObject({ pruned: 1 });
    expect(await Subscription.countDocuments({})).toBe(0);
  });

  test('a push no device took is tried again in the window, and once taken is not sent again', async () => {
    await device();
    await device(ALICE, CHICAGO, 'tablet');
    await breakfastOn();
    failWith = Object.assign(new Error('try later'), { statusCode: 503 });
    await service.tick(at('08:30'));
    failWith = null;
    await service.tick(at('08:31'));
    expect(sends).toHaveLength(4);
    await service.tick(at('08:32'));
    expect(sends).toHaveLength(4);
  });

  test('one device took it and the other failed: it is not sent again', async () => {
    await device();
    await device(ALICE, CHICAGO, 'tablet');
    await breakfastOn();
    service.setTransport({
      sendNotification: async ({ endpoint }) => {
        sends.push({ endpoint });
        if (endpoint.endsWith('tablet')) throw Object.assign(new Error('try later'), { statusCode: 503 });
      },
    });
    await service.tick(at('08:30'));
    await service.tick(at('08:31'));
    expect(sends).toHaveLength(2);
  });

  test('one person’s broken row does not stop the next person’s', async () => {
    await device(ALICE);
    await device(BOB);
    await breakfastOn(ALICE);
    await breakfastOn(BOB);
    await Subscription.updateOne({ user_id: ALICE }, { $set: { timeZone: 'Mars/Olympus' } });
    await service.tick(at('08:30'));
    expect(sends.map((s) => s.endpoint)).toEqual([`https://push.example/${BOB}/phone`]);
  });
});

describe('the settings and the devices, over GraphQL', () => {
  test('only what is sent changes', async () => {
    await turnOn({ meals: { dinner: { on: true, at: '18:15' } } });
    const after = await turnOn({ meals: { dinner: { on: false } }, meds: { bedtime: { on: true } } });
    expect(after.meals.dinner).toEqual({ on: false, at: '18:15' });
    expect(after.meds.bedtime).toEqual({ on: true, at: '22:00' });
    expect(await Q.fitnessReminders(null, {}, ctx(ALICE))).toEqual(after);
    expect((await Q.fitnessReminders(null, {}, ctx(BOB))).meds.bedtime.on).toBe(false);
  });

  test('a changed time is the one used', async () => {
    await device();
    await turnOn({ meals: { breakfast: { on: true, at: '06:00' } } });
    await service.tick(at('08:30'));
    expect(sends).toEqual([]);
    await service.tick(at('06:00', '2026-12-29'));
    expect(sends).toHaveLength(1);
  });

  test('a time or a zone that isn’t one is refused, and so is an address that isn’t https', async () => {
    const refused = { extensions: { code: 'BAD_USER_INPUT' } };
    await expect(turnOn({ meals: { lunch: { at: '25:00' } } })).rejects.toMatchObject(refused);
    await expect(device(ALICE, 'Mars/Olympus')).rejects.toMatchObject(refused);
    await expect(M.saveFitnessPushSubscription(null, {
      endpoint: 'http://192.168.1.17/admin', keys: { p256dh: 'p', auth: 'a' }, timeZone: CHICAGO,
    }, ctx(ALICE))).rejects.toMatchObject(refused);
    expect(await Subscription.countDocuments({})).toBe(0);
  });

  test('saving a device again moves its zone; nobody else can see or remove it', async () => {
    const { endpoint } = await device(ALICE, CHICAGO);
    await device(ALICE, LA);
    const mine = await Q.fitnessPushSubscriptions(null, {}, ctx(ALICE));
    expect(mine.map((s) => s.timeZone)).toEqual([LA]);
    expect(await Q.fitnessPushSubscriptions(null, {}, ctx(BOB))).toEqual([]);
    expect(await M.removeFitnessPushSubscription(null, { endpoint }, ctx(BOB))).toBe(false);
    expect(await M.removeFitnessPushSubscription(null, { endpoint }, ctx(ALICE))).toBe(true);
    await expect(Q.fitnessReminders(null, {}, {})).rejects.toThrow('Unauthorized');
  });
});

test('a sweep that never finishes does not stop the ones after it', async () => {
  const kept = [process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY];
  process.env.VAPID_PUBLIC_KEY = 'pub';
  process.env.VAPID_PRIVATE_KEY = 'priv';
  const tick = jest.spyOn(service, 'tick').mockImplementation(() => new Promise(() => {}));
  try {
    service.start({ intervalMs: 10, deadlineMs: 30 });
    await new Promise((r) => { setTimeout(r, 300); });
    expect(tick.mock.calls.length).toBeGreaterThan(1);
  } finally {
    service.stop();
    ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'].forEach((name, i) => {
      if (kept[i] === undefined) delete process.env[name]; else process.env[name] = kept[i];
    });
  }
});

test('the sweep does not start without keys, starts once with them, and stops', () => {
  const kept = [process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY];
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  try {
    expect(service.start()).toBe(false);
    process.env.VAPID_PUBLIC_KEY = 'pub';
    process.env.VAPID_PRIVATE_KEY = 'priv';
    expect(service.start()).toBe(true);
    expect(service.start()).toBe(false);
    expect(service.stop()).toBe(true);
  } finally {
    ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'].forEach((name, i) => {
      if (kept[i] === undefined) delete process.env[name]; else process.env[name] = kept[i];
    });
  }
});
