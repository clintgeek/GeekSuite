import mongoose from 'mongoose';
import { getAppConnection } from '../../shared/appConnections.js';

/**
 * The last local day each reminder went out, one row per person and reminder.
 * Kept out of the settings document so that saving settings can't undo it.
 */
const schema = new mongoose.Schema({
  user_id: { type: String, required: true },
  key: { type: String, required: true }, // 'meals.breakfast', 'meds.morning'
  local_date: { type: String, required: true }, // 'YYYY-MM-DD'
});
schema.index({ user_id: 1, key: 1 }, { unique: true });

/**
 * Take today's sending of this reminder, or learn that it is taken. One atomic
 * write, so two sweeps can't both have it: with today's row already there the
 * filter misses, the upsert tries a second row, and the unique index refuses.
 * `$lt`, so a phone carried west into yesterday isn't reminded again.
 */
schema.statics.claim = async function claim(userId, key, localDate) {
  try {
    await this.updateOne(
      { user_id: userId, key, local_date: { $lt: localDate } },
      { $set: { local_date: localDate } },
      { upsert: true }
    );
    return true;
  } catch (err) {
    if (err?.code === 11000) return false;
    throw err;
  }
};

const conn = getAppConnection('fitnessgeek');
export default conn.models.FitnessReminderSent || conn.model('FitnessReminderSent', schema);
