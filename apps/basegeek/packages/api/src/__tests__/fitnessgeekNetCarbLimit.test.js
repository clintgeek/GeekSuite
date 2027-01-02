/** `derivedMacros.rules` carries a keto plan's own net-carb limit, so Trends can hold a day to 20 g and not to the split's 23. */
import mongoose from 'mongoose';
import { ApolloServer } from '@apollo/server';

const { typeDefs, resolvers } = await import('../graphql/index.js');
const { default: UserSettings } = await import('../graphql/fitnessgeek/models/UserSettings.js');

const ME = String(new mongoose.Types.ObjectId());
let server;

beforeAll(async () => {
  await UserSettings.db.asPromise();
  server = new ApolloServer({ typeDefs, resolvers });
  await server.start();
}, 60000);
afterEach(() => UserSettings.deleteMany({}));
afterAll(async () => {
  await server.stop();
  await UserSettings.db.close();
  try {
    const { getAIGeekConnection } = await import('../config/database.js');
    await getAIGeekConnection().close();
  } catch { /* not opened */ }
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

const PLAN = { enabled: true, daily_calorie_target: 1800, goal_weight_lbs: 150 };

test.each([
  ['keto with its own limit', { ...PLAN, mode: 'keto', keto: { net_carb_limit_g: 30 } }, 30],
  ['keto, nothing chosen', { ...PLAN, mode: 'keto' }, 20],
  ['not keto', { ...PLAN, mode: 'standard' }, null],
])('%s', async (_name, nutrition_goal, limit) => {
  await UserSettings.create({ user_id: ME, nutrition_goal });
  const res = await server.executeOperation(
    { query: '{ derivedMacros(date: "2026-10-15") { rules { keto net_carb_limit_g } } }' },
    { contextValue: { user: { id: ME } } },
  );
  const { data, errors } = res.body.singleResult;
  expect(errors).toBeUndefined();
  expect(data.derivedMacros.rules.net_carb_limit_g).toBe(limit);
});
