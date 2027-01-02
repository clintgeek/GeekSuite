import mongoose from 'mongoose';
import { getAppConnection } from '../../shared/appConnections.js';
import { requireUser } from '../ownership.js';

// The field set lives in @geeksuite/schemas so that this model and
// fitnessgeek's REST copy (apps/fitnessgeek/backend/src/models/UserSettings.js)
// cannot drift. They write the same collection, and mongoose strict mode
// silently drops paths one side doesn't know about — that is how keto config
// vanished in April 2026. See the shared module's header and
// apps/fitnessgeek/DOCS/USER_SETTINGS_SCHEMA.md.
//
// Do NOT add fields here. Add them to the shared module (and to typeDefs.js if
// they should cross GraphQL); the tripwire tests in both suites fail if this
// model stops matching the shared definition.
//
// Default import + destructure: the shared module is CommonJS on purpose (no
// build step, consumable from any module system — both apps are ESM since
// 2026-09-05), and this is the interop form that works identically under Node
// ESM and jest's --experimental-vm-modules.
import userSettingsSchemaModule from '@geeksuite/schemas/fitnessgeek/userSettings';

const { createUserSettingsSchema } = userSettingsSchemaModule;

const fitnessConn = getAppConnection('fitnessgeek');

const userSettingsSchema = createUserSettingsSchema(mongoose);

// Get or create, in ONE atomic upsert. The old find-then-insert raced: the
// app's first load fires several settings reads at once, and each saw "no
// row" and inserted one — Heather had three, created in the same
// millisecond, and a household join landed on whichever findOne returned.
// The unique user_id index makes a lost race an E11000, answered by a read.
userSettingsSchema.statics.getOrCreate = async function(userId) {
  requireUser(userId);
  try {
    return await this.findOneAndUpdate(
      { user_id: userId },
      { $setOnInsert: { user_id: userId } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (err) {
    if (err?.code === 11000) return this.findOne({ user_id: userId });
    throw err;
  }
};

// Static method to update user settings. New Garmin credentials end the old
// session: the saved tokens would go on being used in their place.
userSettingsSchema.statics.updateSettings = async function(userId, updateData) {
  requireUser(userId);
  let newCredentials = updateData?.['garmin.password'] !== undefined;
  if (!newCredentials && updateData?.['garmin.username'] !== undefined) {
    const now = await this.findOne({ user_id: userId }).select('garmin.username').lean();
    newCredentials = (now?.garmin?.username || '') !== (updateData['garmin.username'] || '');
  }
  const stale = newCredentials
    ? ['garmin.oauth1_token', 'garmin.oauth2_token'].filter((path) => updateData[path] === undefined)
    : [];
  // An empty $set is a MongoDB error, so fall back to a plain upsert.
  const update = Object.keys(updateData || {}).length
    ? { $set: updateData, ...(stale.length ? { $unset: Object.fromEntries(stale.map((path) => [path, 1])) } : {}) }
    : { $setOnInsert: { user_id: userId } };
  const settings = await this.findOneAndUpdate(
    { user_id: userId },
    update,
    { upsert: true, new: true }
  );

  return settings;
};

// The other members of the caller's household, as user ids — [] when the
// caller has no household. Read-only; used by the food read scope
// (ownership.js `foodReadFilter`) so a household member's food can be logged.
userSettingsSchema.statics.householdMemberIds = async function(userId) {
  requireUser(userId);
  const own = await this.findOne({ user_id: userId }).select('household.household_id').lean();
  const householdId = own?.household?.household_id;
  if (!householdId) return [];
  const members = await this.find({ 'household.household_id': householdId, user_id: { $ne: userId } })
    .select('user_id')
    .lean();
  return members.map((m) => String(m.user_id)).filter(Boolean);
};

// Whose saved meals the caller may see and log: the other members of their
// household whose "Share my saved meals" is on, as Map(user id -> display
// name). Empty with no household. On unless it is false, which is what that
// person's own switch shows. Reading and logging only: changing a meal stays
// with its owner.
userSettingsSchema.statics.mealSharers = async function(userId) {
  requireUser(userId);
  const own = await this.findOne({ user_id: userId }).select('household.household_id').lean();
  const householdId = own?.household?.household_id;
  if (!householdId) return new Map();
  const members = await this.find({
    'household.household_id': householdId,
    'household.share_meals': { $ne: false },
    user_id: { $ne: userId },
  }).select('user_id household.display_name').lean();
  return new Map(members
    .filter((m) => m.user_id)
    .map((m) => [String(m.user_id), m.household.display_name || 'Household Member']));
};

export default fitnessConn.model('UserSettings', userSettingsSchema);
