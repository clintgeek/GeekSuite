import mongoose from 'mongoose';

// One document per (user, local calendar day, source). Daily FACTS, not a
// cache: Google's history depth is unproven, the app has to keep working when
// Google is slow, and phase 3 lands the Influx history here too
// (source 'garmin-influx').
//
// A field is ABSENT when the source had nothing for that day. Never 0. A day
// the watch sat on the charger is a missing day, and this app fails in the
// reassuring direction if an empty day can read as "0 steps".
const sleepSchema = new mongoose.Schema({
  asleepMin: Number,
  deepMin: Number,
  lightMin: Number,
  remMin: Number,
  awakeMin: Number,
  start: Date,
  end: Date,
}, { _id: false });

const schema = new mongoose.Schema({
  user_id: { type: String, required: true },
  date: { type: String, required: true }, // YYYY-MM-DD, the user's local day
  source: { type: String, required: true, enum: ['google', 'garmin-influx'] },
  steps: Number,
  distanceM: Number,
  totalKcal: Number,
  restingHr: Number,
  sleep: sleepSchema,
  fetchedAt: Date,
}, { timestamps: true });

schema.index({ user_id: 1, date: 1, source: 1 }, { unique: true });

export default mongoose.model('HealthDaily', schema);
