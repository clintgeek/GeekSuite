// Everything MailGeek reads from the environment, in one place. Read when
// called (not at import) so tests and tools/boot-smoke.mjs can import the
// app without a real environment.

const int = (value, fallback) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const MB = 1024 * 1024;

/**
 * @param {NodeJS.ProcessEnv} [env]
 */
export function loadConfig(env = process.env) {
  const upstream = {
    host: env.UPSTREAM_SMTP_HOST || '',
    port: int(env.UPSTREAM_SMTP_PORT, 587),
    secure: String(env.UPSTREAM_SMTP_SECURE || '').toLowerCase() === 'true',
    user: env.UPSTREAM_SMTP_USER || '',
    pass: env.UPSTREAM_SMTP_PASS || '',
  };
  const fromAddress = (env.MAIL_FROM_ADDRESS || '').trim();
  return {
    port: int(env.PORT, 1850),
    smtpPort: int(env.SMTP_PORT, 2525),
    // The one mailbox the upstream will accept as a sender. Every message
    // leaves as this address, whatever the caller put in From.
    fromAddress,
    fromName: (env.MAIL_FROM_NAME || '').trim(),
    upstream,
    upstreamConfigured: Boolean(upstream.host && upstream.user && upstream.pass && fromAddress),
    adminKey: env.MAILGEEK_ADMIN_KEY || '',
    dataDir: env.MAILGEEK_DATA_DIR || '',
    maxMessageBytes: int(env.MAX_MESSAGE_MB, 40) * MB,
    maxRecipients: int(env.MAX_RECIPIENTS, 20),
    defaultHourlyLimit: int(env.DEFAULT_HOURLY_LIMIT, 60),
    defaultDailyLimit: int(env.DEFAULT_DAILY_LIMIT, 300),
    logKeep: int(env.SEND_LOG_KEEP, 2000),
  };
}
