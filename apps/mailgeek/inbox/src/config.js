// Inbox configuration (INBOX_SPEC §4.5, §7). Fails closed: no owner pin, no
// start. The IMAP password is read from a file (mode 600, created by Chef),
// never from an env value that `docker inspect` would show, never logged.

import fs from 'node:fs';

export class ConfigError extends Error {}

function readSecretFile(path, label) {
  if (!path) throw new ConfigError(`${label} file path is not set`);
  let stat;
  try {
    stat = fs.statSync(path);
  } catch {
    throw new ConfigError(`${label} file is missing`);
  }
  // Group/other may not read it. Inside the container the mount keeps the mode.
  if ((stat.mode & 0o077) !== 0) throw new ConfigError(`${label} file must be mode 600`);
  const value = fs.readFileSync(path, 'utf8').replace(/\r?\n$/, '');
  if (!value) throw new ConfigError(`${label} file is empty`);
  return value;
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {{ readSecret?: typeof readSecretFile }} [deps]
 */
export function loadConfig(env = process.env, deps = {}) {
  const readSecret = deps.readSecret || readSecretFile;
  const ownerUserId = String(env.MAILGEEK_OWNER_USER_ID || '').trim();
  if (!ownerUserId) throw new ConfigError('MAILGEEK_OWNER_USER_ID is not set; refusing to start');

  const imapUser = String(env.IMAP_USER || '').trim();
  if (!imapUser) throw new ConfigError('IMAP_USER is not set');

  const port = Number(env.PORT || 1860);
  const push = loadPushConfig(env, readSecret);
  const mirror = loadMirrorConfig(env);
  const imapPort = Number(env.IMAP_PORT || 993);
  return {
    port,
    host: env.HOST || '127.0.0.1',
    ownerUserId,
    baseGeekUrl: (env.BASEGEEK_URL || 'http://basegeek:8987').replace(/\/+$/, ''),
    publicOrigin: (env.PUBLIC_ORIGIN || 'https://mail.clintgeek.com').replace(/\/+$/, ''),
    allowedOrigins: String(env.ALLOWED_ORIGINS || env.PUBLIC_ORIGIN || 'https://mail.clintgeek.com')
      .split(',').map((s) => s.trim()).filter(Boolean),
    staticDir: env.STATIC_DIR || '',
    dataDir: env.DATA_DIR || '/data',
    // Local mirror + FTS5 search (INBOX_SPEC §5). Off unless MIRROR=on; it
    // needs Node 22.5+ (node:sqlite) and a private DATA_DIR on local disk.
    mirror,
    // Where lists and letters are read from (READING_SPEC R1): 'imap' (the
    // mail server, every time) or 'mirror' (the local copy, the mail server
    // only when it cannot answer).
    reads: loadReadsConfig(env, mirror),
    // Conversations (READING_SPEC R2): letters grouped by their reply headers. Needs the mirror.
    threads: loadThreadsConfig(env, mirror),
    push,
    imap: {
      host: env.IMAP_HOST || 'imap.ionos.com',
      port: imapPort,
      secure: imapPort === 993,
      user: imapUser,
      // Read lazily so a bad file is a clear startup error, not a leaked value.
      pass: readSecret(env.IMAP_PASS_FILE, 'IMAP password'),
    },
  };
}

/**
 * Push is optional: no VAPID_KEYS_FILE → push off (routes answer 503
 * push_not_configured, no watcher). With it, the inbox service key is
 * required too: a push that can't check for signed-out devices never starts.
 */
function loadPushConfig(env, readSecret) {
  if (!env.VAPID_KEYS_FILE) return null;
  let keys;
  try {
    keys = JSON.parse(readSecret(env.VAPID_KEYS_FILE, 'VAPID keys'));
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    throw new ConfigError('VAPID keys file is not JSON');
  }
  if (typeof keys?.publicKey !== 'string' || typeof keys?.privateKey !== 'string' || !keys.publicKey || !keys.privateKey) {
    throw new ConfigError('VAPID keys file needs publicKey and privateKey');
  }
  if (!env.INBOX_SERVICE_KEY_FILE) throw new ConfigError('INBOX_SERVICE_KEY_FILE is required when push is on');
  return {
    vapid: { publicKey: keys.publicKey, privateKey: keys.privateKey, subject: env.VAPID_SUBJECT || 'https://mail.clintgeek.com' },
    serviceKey: readSecret(env.INBOX_SERVICE_KEY_FILE, 'Inbox service key'),
  };
}

export { readSecretFile };

/** MIRROR=on → { dir }; unset/off → null; anything else is a startup error. */
export function loadMirrorConfig(env) {
  const v = String(env.MIRROR || '').trim().toLowerCase();
  if (!v || v === 'off') return null;
  if (v !== 'on') throw new ConfigError('MIRROR must be "on" or "off"');
  if (!env.DATA_DIR) throw new ConfigError('MIRROR=on needs DATA_DIR (a local-disk data directory)');
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 5)) throw new ConfigError('MIRROR=on needs Node 22.5+ (node:sqlite)');
  return { dir: `${String(env.DATA_DIR).replace(/\/+$/, '')}/mirror` };
}

/** READS=mirror → 'mirror' (needs MIRROR=on); unset/imap → 'imap'; anything else is a startup error. */
export function loadReadsConfig(env, mirror) {
  const v = String(env.READS || '').trim().toLowerCase();
  if (!v || v === 'imap') return 'imap';
  if (v !== 'mirror') throw new ConfigError('READS must be "mirror" or "imap"');
  if (!mirror) throw new ConfigError('READS=mirror needs MIRROR=on');
  return 'mirror';
}

/** THREADS=on → true (needs MIRROR=on); unset/off → false; anything else is a startup error. */
export function loadThreadsConfig(env, mirror) {
  const v = String(env.THREADS || '').trim().toLowerCase();
  if (!v || v === 'off') return false;
  if (v !== 'on') throw new ConfigError('THREADS must be "on" or "off"');
  if (!mirror) throw new ConfigError('THREADS=on needs MIRROR=on');
  return true;
}
