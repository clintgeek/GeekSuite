import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { resolveAllowedOrigins } from '../lib/corsOrigins.js';
import { Passkey } from '../models/Passkey.js';
import { RecoveryCode } from '../models/RecoveryCode.js';
import * as refreshTokenStore from './refreshTokenStore.js';
import { parseTokenTtlSeconds } from './authService.js';
import logger from '../lib/logger.js';

// Pure pieces of the passkey gate, kept out of the router so they can be
// tested on their own (PASSKEY_GATE_SPEC §6, §7).

export const RP_NAME = 'GeekSuite';
export const CHALLENGE_TTL_SECONDS = 5 * 60;
export const RECOVERY_CODE_COUNT = 10;
// 32 letters, no I/O/0/1 to misread. 10 characters = 50 bits per code.
export const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const RECOVERY_CODE_LENGTH = 10;

export function rpId(env = process.env) {
  return String(env.WEBAUTHN_RP_ID || 'clintgeek.com').trim().toLowerCase();
}

/**
 * Origins a passkey ceremony may come from: the CORS allow-list, narrowed to
 * exact `https://` origins on the RP ID or a subdomain of it. Never read from
 * the app registry (App.url is admin-writable data). Gemmy #3279.
 */
export function allowedPasskeyOrigins(env = process.env) {
  const id = rpId(env);
  const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^https://([a-z0-9-]+\\.)*${esc}$`);
  const { origins } = resolveAllowedOrigins(env);
  return origins.filter((o) => re.test(o));
}

/** How long a passkey marker lives: the refresh-token life (30 days). */
export function mfaTtlSeconds(env = process.env) {
  return parseTokenTtlSeconds(env.REFRESH_TOKEN_EXPIRES_IN || '30d');
}

/**
 * Should a new sign counter be refused as a possible clone?
 * Synced passkeys (iCloud Keychain, Google Password Manager) always report 0,
 * so 0 → 0 is fine. Refuse only when a counter is in use and did not go up.
 */
export function signCountRegressed(storedCount, newCount) {
  const stored = Number(storedCount) || 0;
  const next = Number(newCount) || 0;
  return (next > 0 || stored > 0) && next <= stored;
}

export function generateRecoveryCode() {
  let out = '';
  for (let i = 0; i < RECOVERY_CODE_LENGTH; i++) out += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

export function normalizeRecoveryCode(input) {
  return String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Replace the user's recovery codes with a fresh set. Returns plain codes, once. */
export async function regenerateRecoveryCodes(userId) {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
  const docs = await Promise.all(codes.map(async (c) => ({
    userId: String(userId),
    codeHash: await bcrypt.hash(normalizeRecoveryCode(c), 10),
  })));
  await RecoveryCode.deleteMany({ userId: String(userId) });
  await RecoveryCode.insertMany(docs);
  return codes;
}

/**
 * Spend one recovery code. Atomic: the code is marked used by a
 * findOneAndUpdate that only matches it while unused.
 * @returns {Promise<boolean>}
 */
export async function consumeRecoveryCode(userId, input) {
  const code = normalizeRecoveryCode(input);
  if (code.length !== RECOVERY_CODE_LENGTH) return false;
  const unused = await RecoveryCode.find({ userId: String(userId), usedAt: null });
  for (const row of unused) {
    if (await bcrypt.compare(code, row.codeHash)) {
      const spent = await RecoveryCode.findOneAndUpdate(
        { _id: row._id, usedAt: null },
        { $set: { usedAt: new Date() } },
        { new: true }
      );
      return Boolean(spent);
    }
  }
  return false;
}

export async function remainingRecoveryCodes(userId) {
  return RecoveryCode.countDocuments({ userId: String(userId), usedAt: null });
}

/** Mark a device (family) as verified. */
export async function markFamilyVerified(family, method, credentialId = null) {
  await refreshTokenStore.setMfa(family, { at: new Date().toISOString(), method, credentialId }, mfaTtlSeconds());
}

/**
 * Tell the account owner a passkey was added (PASSKEY_GATE_SPEC §6.3). Best
 * effort: never throws, never blocks enrollment. Needs MAILGEEK_URL and
 * MAILGEEK_KEY (a MailGeek client key); without them it logs and skips.
 */
export async function sendPasskeyAddedNotice(user, { deviceName, userAgent }, mailer = null) {
  try {
    if (!user?.email) return { sent: false, reason: 'no_email' };
    const send = mailer || (await import('@geeksuite/mail')).sendMail;
    const when = new Date().toUTCString();
    const result = await send({
      to: user.email,
      subject: 'A passkey was added to your GeekSuite account',
      text: [
        `A passkey named "${deviceName}" was added to your GeekSuite account on ${when}.`,
        userAgent ? `Device: ${userAgent}` : null,
        '',
        'If this was you, there is nothing to do.',
        'If it was not: run scripts/resetSecondFactor.js on Server. It removes every passkey and recovery code',
        'and signs out every device at once. (Signing devices out from basegeek → Account → Security needs a',
        'passkey check, which someone else\'s passkey would pass and yours would not.) Then change your password.',
      ].filter((l) => l !== null).join('\n'),
      tag: 'passkey-added',
    });
    if (!result?.sent) logger.warn({ reason: result?.reason }, 'Passkey notice not sent');
    return result;
  } catch (err) {
    logger.warn({ err }, 'Passkey notice failed');
    return { sent: false, reason: 'error' };
  }
}

export { Passkey, RecoveryCode };
