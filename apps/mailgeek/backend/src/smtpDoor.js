import net from 'node:net';
import { SMTPServer } from 'smtp-server';
import { MailError, smtpCodeFor } from './errors.js';

// Door B: plain SMTP for anything that only knows SMTP (Zulip, Nextcloud, a
// backup script, another box on the LAN).
//
// Who can reach it is decided in two places, on purpose:
//   1. compose publishes the port on the box's LAN address only, never on
//      0.0.0.0 and never through nginx or the router;
//   2. this file refuses any peer whose address is not private, so a later
//      port-forward or a changed bind does not quietly make an open relay.
// And every sender signs in (username = client name, password = its key),
// LAN or not: a misbehaving device must not be able to spend the one upstream
// mailbox's reputation.
//
// There is no TLS on this listener. The key crosses the LAN in the clear,
// which is the trade for clients that cannot be given a certificate to trust.
// Do not publish this port anywhere a stranger can listen.

/** Loopback, RFC 1918, and their IPv6 counterparts. */
export function isPrivateAddress(address) {
  let ip = String(address || '');
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return lower === '::1' || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower);
  }
  return false;
}

const smtpError = (message, code) => Object.assign(new Error(message), { responseCode: code });

/**
 * @param {object} deps
 * @param {ReturnType<import('./config.js').loadConfig>} deps.config
 * @param {ReturnType<import('./clients.js').createClients>} deps.clients
 * @param {ReturnType<import('./core.js').createCore>} deps.core
 * @param {object} deps.logger
 */
export function createSmtpDoor({ config, clients, core, logger }) {
  const server = new SMTPServer({
    name: 'mailgeek',
    banner: 'MailGeek',
    authMethods: ['PLAIN', 'LOGIN'],
    authOptional: false,
    // No certificate, so no STARTTLS to offer; AUTH is allowed without it.
    allowInsecureAuth: true,
    disabledCommands: ['STARTTLS'],
    size: config.maxMessageBytes,
    disableReverseLookup: true,
    logger: false,

    onConnect(session, callback) {
      if (!isPrivateAddress(session.remoteAddress)) {
        logger.warn({ remote: session.remoteAddress }, 'smtp: refused a peer that is not on a private network');
        return callback(smtpError('This relay is for the local network', 554));
      }
      return callback();
    },

    onAuth(auth, session, callback) {
      const client = clients.byNameAndKey(auth.username, auth.password);
      if (!client) {
        logger.warn({ remote: session.remoteAddress, username: String(auth.username || '').slice(0, 40) }, 'smtp: sign-in refused');
        return callback(smtpError('Invalid username or password', 535));
      }
      return callback(null, { user: client.name });
    },

    // The sender address is ours to set, so whatever the client offers is fine.
    onMailFrom(address, session, callback) {
      callback();
    },

    onRcptTo(address, session, callback) {
      if (session.envelope.rcptTo.length >= config.maxRecipients) {
        return callback(smtpError(`At most ${config.maxRecipients} recipients per message`, 452));
      }
      return callback();
    },

    onData(stream, session, callback) {
      const chunks = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('error', (err) => callback(err));
      stream.on('end', async () => {
        try {
          if (stream.sizeExceeded) throw new MailError('The message is too large', 'TOO_LARGE', 413);
          // Re-read the client: it may have been disabled since this
          // connection signed in.
          const live = clients.active(session.user);
          if (!live) throw new MailError('This client is no longer allowed to send', 'CLIENT_DISABLED', 403);
          const result = await core.sendRaw(live, {
            raw: Buffer.concat(chunks),
            recipients: session.envelope.rcptTo.map((r) => r.address),
          });
          callback(null, `Accepted and relayed${result.messageId ? ` ${result.messageId}` : ''}`);
        } catch (err) {
          callback(smtpError(err instanceof MailError ? err.message : 'Temporary relay failure', smtpCodeFor(err)));
        }
      });
    },
  });

  server.on('error', (err) => logger.error({ err }, 'smtp listener error'));

  let listening = false;
  return {
    server,
    isListening: () => listening,
    listen(port = config.smtpPort, host = '0.0.0.0') {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          listening = true;
          server.off('error', reject);
          resolve(server.server.address());
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        listening = false;
        server.close(() => resolve());
      });
    },
  };
}
