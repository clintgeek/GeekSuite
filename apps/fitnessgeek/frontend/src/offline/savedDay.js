/**
 * The last copy of each day, as Today drew it: what opens when there is no
 * network. One value per day, so its age is one time.
 */
import { device, recall, remember } from './device.js';

const PREFIX = 'day:';
/** About two weeks of days stay on the phone. */
const KEEP_DAYS = 14;

export const dayKey = (date) => `${PREFIX}${date}`;

export async function saveDay(date, value) {
  if (!device()) return;
  await remember(dayKey(date), value);
  const keys = (await device()?.keys(PREFIX).catch(() => [])) || [];
  for (const key of keys.sort().slice(0, -KEEP_DAYS)) device()?.remove(key);
}

/** `{ value, savedAt }` or null. */
export const savedDay = (date) => recall(dayKey(date));
