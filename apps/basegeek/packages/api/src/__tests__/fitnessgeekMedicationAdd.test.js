/**
 * Adding a medication twice because the first answer was lost makes one.
 */
import mongoose from 'mongoose';

const { default: Medication } = await import('../graphql/fitnessgeek/models/Medication.js');
const { resolvers } = await import('../graphql/fitnessgeek/resolvers.js');

const ALICE = String(new mongoose.Types.ObjectId());
const BOB = String(new mongoose.Types.ObjectId());
const PILL = { display_name: 'Lisinopril', strength: '10 mg', times_of_day: ['morning', 'evening'] };
const add = (input = {}, user = ALICE) => resolvers.Mutation.addFitnessMedication(null, { input: { ...PILL, ...input } }, { user: { id: user } });

beforeAll(async () => { await Medication.db.asPromise(); }, 60000);
afterEach(() => Medication.deleteMany({}));
afterAll(async () => {
  await Medication.db.close();
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

test('the same one again returns the first', async () => {
  const first = await add();
  const again = await add({ display_name: ' lisinopril ', times_of_day: ['evening', 'morning'] });
  expect(String(again._id)).toBe(String(first._id));
  expect(await Medication.countDocuments({})).toBe(1);
});

test.each([
  ['another name', { display_name: 'Lisinopril HCT' }],
  ['another strength', { strength: '20 mg' }],
  ['another time of day', { times_of_day: ['morning'] }],
  ['some days only', { schedule_kind: 'some_days', schedule_days: ['mon'] }],
])('%s is its own medication', async (_, input) => {
  await add();
  await add(input);
  expect(await Medication.countDocuments({})).toBe(2);
});

test.each([
  ['somebody else’s', {}, BOB],
  ['a removed one', { deleted_at: new Date() }],
  ['a stopped one', { stopped_on: '2026-12-28' }],
  ['one from three minutes ago', { created_at: new Date(Date.now() - 180000) }],
])('%s is not the same one', async (_, change, user = ALICE) => {
  const first = await add({}, user);
  await Medication.collection.updateOne({ _id: first._id }, { $set: { user_id: user, ...change } });
  await add();
  expect(await Medication.countDocuments({})).toBe(2);
});
