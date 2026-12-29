/**
 * Medication schedules, stopping and undo, as real operations against the real
 * merged schema and a real (in-memory) Mongo, so a field strict mode would
 * drop shows up here.
 */
import mongoose from 'mongoose';
import { ApolloServer } from '@apollo/server';

const { typeDefs, resolvers } = await import('../graphql/index.js');
const { default: Medication } = await import('../graphql/fitnessgeek/models/Medication.js');

const HEATHER = String(new mongoose.Types.ObjectId());
const CHEF = String(new mongoose.Types.ObjectId());

let server;
const run = async (query, variables = {}, userId = HEATHER) => {
  const res = await server.executeOperation({ query, variables }, { contextValue: { user: { id: userId } } });
  const r = res.body.singleResult;
  return { data: r.data ?? null, errors: r.errors ?? null };
};
const ok = async (...a) => {
  const { data, errors } = await run(...a);
  if (errors) throw new Error(JSON.stringify(errors));
  return Object.values(data)[0];
};
const doseLogs = () => Medication.db.collection('medicationlogs');

beforeAll(async () => {
  await Medication.db.asPromise();
  server = new ApolloServer({ typeDefs, resolvers });
  await server.start();
}, 60000);

afterEach(async () => {
  await Promise.all([Medication.deleteMany({}), doseLogs().deleteMany({})]);
});

afterAll(async () => {
  await server.stop();
  await Medication.db.close();
  try {
    const { getAIGeekConnection } = await import('../config/database.js');
    await getAIGeekConnection().close();
  } catch { /* not opened */ }
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

const FIELDS = 'id display_name times_of_day schedule_kind schedule_days stopped_on past_schedules { until kind days times }';
const ADD = `mutation ($input: FitnessMedicationInput!) { addFitnessMedication(input: $input) { ${FIELDS} } }`;
const UPDATE = `mutation ($id: ID!, $input: FitnessMedicationInput!, $as_of: String) { updateFitnessMedication(id: $id, input: $input, as_of: $as_of) { ${FIELDS} } }`;
const STOP = `mutation ($id: ID!, $date: String!) { stopFitnessMedication(id: $id, date: $date) { ${FIELDS} } }`;
const RESTART = `mutation ($id: ID!, $date: String!) { restartFitnessMedication(id: $id, date: $date) { ${FIELDS} } }`;
const DELETE = 'mutation ($id: ID!) { deleteFitnessMedication(id: $id) }';
const RESTORE = `mutation ($id: ID!) { restoreFitnessMedication(id: $id) { ${FIELDS} } }`;
const LIST = `{ fitnessMedications { ${FIELDS} } }`;

describe('the app that has not been updated yet', () => {
  // Its exact operations: no schedule field, no as_of.
  const OLD = 'id display_name times_of_day suggested_indications user_indications notes';
  const payload = {
    display_name: 'Lisinopril', is_supplement: false, med_type: 'rx', rxcui: null, ingredient_name: null,
    strength: null, times_of_day: ['morning'], suggested_indications: [], user_indications: [],
  };

  test('add, edit and list work, and store no schedule', async () => {
    const med = await ok(`mutation ($input: FitnessMedicationInput!) { addFitnessMedication(input: $input) { ${OLD} } }`, { input: payload });
    const edited = await ok(
      `mutation ($id: ID!, $input: FitnessMedicationInput!) { updateFitnessMedication(id: $id, input: $input) { ${OLD} } }`,
      { id: med.id, input: { ...payload, display_name: 'Lisinopril 10' } },
    );
    expect(edited.display_name).toBe('Lisinopril 10');
    expect(await ok(LIST)).toEqual([expect.objectContaining({ schedule_kind: null, schedule_days: [], stopped_on: null, past_schedules: [] })]);
  });

  test('a medication stored before the fields existed reads and edits as before', async () => {
    const { insertedId } = await Medication.collection.insertOne({ user_id: HEATHER, display_name: 'Old', times_of_day: ['morning'] });
    const [read] = await ok(LIST);
    expect(read).toMatchObject({ id: String(insertedId), schedule_kind: null, stopped_on: null });
    expect(await ok(UPDATE, { id: read.id, input: { display_name: 'Older' } })).toMatchObject({ display_name: 'Older', schedule_kind: null });
  });

  test('its edit of a weekly medication leaves the schedule alone', async () => {
    const med = await ok(ADD, { input: { display_name: 'Ozempic', schedule_kind: 'some_days', schedule_days: ['mon'] } });
    await ok(UPDATE, { id: med.id, input: { ...payload, times_of_day: [] } });
    expect((await ok(LIST))[0]).toMatchObject({ schedule_kind: 'some_days', schedule_days: ['mon'], past_schedules: [] });
  });
});

describe('schedules', () => {
  test('a schedule survives the save and comes back', async () => {
    await ok(ADD, { input: { display_name: 'Ozempic', schedule_kind: 'some_days', schedule_days: ['mon'] } });
    expect((await ok(LIST))[0]).toMatchObject({ schedule_kind: 'some_days', schedule_days: ['mon'] });
  });

  test('a changed schedule keeps the old one, up to the day of the change', async () => {
    const med = await ok(ADD, { input: { display_name: 'Pill', times_of_day: ['morning'] } });
    const edited = await ok(UPDATE, { id: med.id, as_of: '2026-12-20', input: { display_name: 'Pill', times_of_day: [], schedule_kind: 'some_days', schedule_days: ['mon'] } });
    expect(edited.past_schedules).toEqual([{ until: '2026-12-20', kind: 'daily', days: [], times: ['morning'] }]);
    // Changed her mind the same day: the days before are already recorded.
    const again = await ok(UPDATE, { id: med.id, as_of: '2026-12-20', input: { display_name: 'Pill', schedule_kind: 'as_needed', schedule_days: [] } });
    expect(again.past_schedules).toHaveLength(1);
    // Renaming is not a schedule change.
    const renamed = await ok(UPDATE, { id: med.id, as_of: '2026-12-25', input: { display_name: 'Pill 2' } });
    expect(renamed.past_schedules).toHaveLength(1);
  });

  test.each([
    [{ schedule_kind: 'fortnightly' }],
    [{ schedule_kind: 'some_days', schedule_days: [] }],
    [{ schedule_kind: 'some_days', schedule_days: ['monday'] }],
  ])('refuses %j in words, on add and on edit', async (bad) => {
    const add = await run(ADD, { input: { display_name: 'X', ...bad } });
    expect(add.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    const med = await ok(ADD, { input: { display_name: 'Y' } });
    const edit = await run(UPDATE, { id: med.id, input: { display_name: 'Y', ...bad } });
    expect(edit.errors[0].extensions.code).toBe('BAD_USER_INPUT');
  });
});

describe('stopping and starting again', () => {
  test('stop keeps the record and its doses; start again records the gap', async () => {
    const med = await ok(ADD, { input: { display_name: 'Pill', times_of_day: ['evening'] } });
    await doseLogs().insertOne({ user_id: HEATHER, medication_id: new mongoose.Types.ObjectId(med.id), log_date: new Date('2026-12-01'), time_of_day: 'evening', taken: true });
    expect(await ok(STOP, { id: med.id, date: '2026-12-10' })).toMatchObject({ stopped_on: '2026-12-10', past_schedules: [] });
    expect(await ok(STOP, { id: med.id, date: '2026-12-12' })).toMatchObject({ stopped_on: '2026-12-10' });
    expect(await ok(LIST)).toHaveLength(1);
    expect(await doseLogs().countDocuments({})).toBe(1);

    expect(await ok(RESTART, { id: med.id, date: '2026-12-20' })).toMatchObject({
      stopped_on: null,
      past_schedules: [
        { until: '2026-12-10', kind: 'daily', days: [], times: ['evening'] },
        { until: '2026-12-20', kind: 'stopped', days: [], times: [] },
      ],
    });
  });

  test('stopped by mistake and undone the same day leaves no trace', async () => {
    const med = await ok(ADD, { input: { display_name: 'Pill' } });
    await ok(STOP, { id: med.id, date: '2026-12-10' });
    expect(await ok(RESTART, { id: med.id, date: '2026-12-10' })).toMatchObject({ stopped_on: null, past_schedules: [] });
  });

  test('a day that is not a day is refused, and so is somebody else’s medication', async () => {
    const med = await ok(ADD, { input: { display_name: 'Pill' } });
    expect((await run(STOP, { id: med.id, date: '2026-02-31' })).errors[0].extensions.code).toBe('BAD_USER_INPUT');
    for (const q of [STOP, RESTART]) {
      expect((await run(q, { id: med.id, date: '2026-12-10' }, CHEF)).errors[0].extensions.code).toBe('NOT_FOUND');
    }
    await ok(DELETE, { id: med.id });
    expect((await run(RESTORE, { id: med.id }, CHEF)).errors[0].extensions.code).toBe('NOT_FOUND');
  });
});

describe('undo of a remove', () => {
  test('brings back the same record with its ticks', async () => {
    const med = await ok(ADD, { input: { display_name: 'Pill' } });
    await doseLogs().insertOne({ user_id: HEATHER, medication_id: new mongoose.Types.ObjectId(med.id), log_date: new Date('2026-12-01'), time_of_day: 'morning', taken: true });
    expect(await ok(DELETE, { id: med.id })).toBe(true);
    expect(await ok(LIST)).toEqual([]);
    expect((await run(DELETE, { id: med.id })).errors[0].extensions.code).toBe('NOT_FOUND');
    expect(await ok(RESTORE, { id: med.id })).toMatchObject({ id: med.id });
    expect((await ok(LIST)).map((m) => m.id)).toEqual([med.id]);
    expect(await doseLogs().countDocuments({})).toBe(1);
  });
});
