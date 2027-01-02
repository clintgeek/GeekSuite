// Whose watch is in InfluxDB?
//
// The points there carry no user: every query filters on time alone, so any
// account that could ask got the one person's heart rate, sleep and stress.
// `influxEnabled` is no guard, because each person sets it on their own
// settings. INFLUX_OWNER_USER_ID names the account the data belongs to, and
// this is the only place that decides. Unset means nobody.

/** The id of the account whose watch writes to InfluxDB, or null. */
export const influxOwnerId = () => (process.env.INFLUX_OWNER_USER_ID || '').trim() || null;

/** May this person read InfluxDB? They must own the data AND have it switched on. */
export function mayReadInflux(userId, settings) {
  const owner = influxOwnerId();
  return Boolean(owner && userId && String(userId) === owner && settings?.influxEnabled);
}

/** Said once, at boot. */
export function warnIfInfluxHasNoOwner(logger) {
  if (!influxOwnerId()) {
    logger.warn('INFLUX_OWNER_USER_ID is not set: InfluxDB watch data is off for everyone');
  }
}
