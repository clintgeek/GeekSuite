import crypto from 'node:crypto';
import { MailError } from './errors.js';

// A client is anything allowed to send: a suite app ("bookgeek"), another
// service on the box ("zulip"), a script ("box-alerts"). One key per client,
// good at both doors: `Authorization: Bearer <key>` over HTTP, and
// username = client name / password = key over SMTP.
//
// Keys are 32 random bytes, so a plain SHA-256 is enough to store them: there
// is nothing to brute-force. The key itself is returned once, at creation or
// rotation, and never stored.

export const CLIENT_NAME = /^[a-z0-9][a-z0-9-]{1,30}$/;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const hashKey = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');

const sameHash = (a, b) => {
  const x = Buffer.from(String(a), 'hex');
  const y = Buffer.from(String(b), 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};

/** What the admin API may show. Never the hash. */
export const publicClient = (c) => ({
  name: c.name,
  note: c.note || '',
  enabled: c.enabled !== false,
  createdAt: c.createdAt,
  lastUsedAt: c.lastUsedAt || null,
  hourlyLimit: c.hourlyLimit ?? null,
  dailyLimit: c.dailyLimit ?? null,
});

const limitOrNull = (value, field) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 100000) {
    throw new MailError(`${field} must be a whole number from 1 to 100000`, 'BAD_REQUEST', 400);
  }
  return n;
};

/**
 * @param {object} deps
 * @param {ReturnType<import('./store.js').createStore>} deps.store
 * @param {{ defaultHourlyLimit: number, defaultDailyLimit: number }} deps.config
 * @param {() => number} [deps.now]
 */
export function createClients({ store, config, now = Date.now }) {
  /** name -> timestamps of accepted sends in the last day */
  const sends = new Map();

  function newKey() {
    return `mg_${crypto.randomBytes(32).toString('base64url')}`;
  }

  function create({ name, note, hourlyLimit, dailyLimit }) {
    if (typeof name !== 'string' || !CLIENT_NAME.test(name)) {
      throw new MailError('name must be 2-31 characters: lowercase letters, digits and dashes', 'BAD_REQUEST', 400);
    }
    if (store.getClient(name)) throw new MailError(`client "${name}" already exists`, 'CLIENT_EXISTS', 409);
    const key = newKey();
    const client = store.putClient({
      name,
      note: String(note || '').slice(0, 200),
      enabled: true,
      keyHash: hashKey(key),
      createdAt: new Date(now()).toISOString(),
      lastUsedAt: null,
      hourlyLimit: limitOrNull(hourlyLimit, 'hourlyLimit'),
      dailyLimit: limitOrNull(dailyLimit, 'dailyLimit'),
    });
    return { client: publicClient(client), key };
  }

  function mustGet(name) {
    const c = store.getClient(name);
    if (!c) throw new MailError(`no client named "${name}"`, 'CLIENT_NOT_FOUND', 404);
    return c;
  }

  function rotate(name) {
    const c = mustGet(name);
    const key = newKey();
    store.putClient({ ...c, keyHash: hashKey(key) });
    return { client: publicClient(store.getClient(name)), key };
  }

  function update(name, patch = {}) {
    const c = { ...mustGet(name) };
    if (patch.enabled !== undefined) c.enabled = Boolean(patch.enabled);
    if (patch.note !== undefined) c.note = String(patch.note || '').slice(0, 200);
    if (patch.hourlyLimit !== undefined) c.hourlyLimit = limitOrNull(patch.hourlyLimit, 'hourlyLimit');
    if (patch.dailyLimit !== undefined) c.dailyLimit = limitOrNull(patch.dailyLimit, 'dailyLimit');
    store.putClient(c);
    return publicClient(c);
  }

  function remove(name) {
    mustGet(name);
    store.deleteClient(name);
    sends.delete(name);
  }

  /** HTTP door: the key alone names the client. Returns the client or null. */
  function byKey(key) {
    if (typeof key !== 'string' || !key) return null;
    const h = hashKey(key);
    for (const c of store.listClients()) {
      if (sameHash(c.keyHash, h)) return c.enabled === false ? null : c;
    }
    return null;
  }

  /** SMTP door: the username must be the client the key belongs to. */
  function byNameAndKey(name, key) {
    const c = store.getClient(String(name || ''));
    if (!c || c.enabled === false || typeof key !== 'string' || !key) return null;
    return sameHash(c.keyHash, hashKey(key)) ? c : null;
  }

  /** The client by name, if it still exists and may send. */
  function active(name) {
    const c = store.getClient(String(name || ''));
    return c && c.enabled !== false ? c : null;
  }

  /**
   * Count one message against the client's limits, or throw RATE_LIMITED.
   * A limit protects the one upstream mailbox from a loop in a caller: every
   * client sends as the same address, so one runaway burns it for all.
   */
  function admit(client) {
    const t = now();
    const list = (sends.get(client.name) || []).filter((at) => t - at < DAY);
    const hourly = client.hourlyLimit ?? config.defaultHourlyLimit;
    const daily = client.dailyLimit ?? config.defaultDailyLimit;
    const lastHour = list.filter((at) => t - at < HOUR).length;
    if (lastHour >= hourly) {
      sends.set(client.name, list);
      throw new MailError(`"${client.name}" has sent ${lastHour} messages in the last hour (limit ${hourly})`, 'RATE_LIMITED', 429);
    }
    if (list.length >= daily) {
      sends.set(client.name, list);
      throw new MailError(`"${client.name}" has sent ${list.length} messages in the last day (limit ${daily})`, 'RATE_LIMITED', 429);
    }
    list.push(t);
    sends.set(client.name, list);
    store.touchClient(client.name, new Date(t).toISOString());
  }

  return {
    create,
    rotate,
    update,
    remove,
    byKey,
    byNameAndKey,
    active,
    admit,
    list: () => store.listClients().map(publicClient),
  };
}
