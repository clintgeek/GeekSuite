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

export { readSecretFile };
