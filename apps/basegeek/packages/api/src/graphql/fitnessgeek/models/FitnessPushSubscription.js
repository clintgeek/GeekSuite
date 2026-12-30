import mongoose from 'mongoose';
import { getAppConnection } from '../../shared/appConnections.js';

/**
 * "This device has agreed to FitnessGeek's reminders." Its own collection, in
 * FitnessGeek's database: a phone saved in TodoGeek's would get TodoGeek's.
 *
 * The endpoint is the device's identity, so saving again updates the row.
 * `timeZone` is the device's own (IANA): this process runs in UTC and cannot
 * otherwise know when it is 8:30 there. A dead endpoint's row is deleted by
 * the sender.
 */
const schema = new mongoose.Schema(
  {
    user_id: { type: String, required: true, index: true },
    endpoint: { type: String, required: true, unique: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
    userAgent: { type: String, default: null },
    timeZone: { type: String, required: true },
  },
  { timestamps: true }
);

const conn = getAppConnection('fitnessgeek');
export default conn.models.FitnessPushSubscription || conn.model('FitnessPushSubscription', schema);
