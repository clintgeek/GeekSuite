#!/usr/bin/env node
/**
 * resetSecondFactor.js — last resort when every passkey and recovery code is
 * lost (PASSKEY_GATE_SPEC §7). Run on Server, by Chef, from home.
 *
 *   node scripts/resetSecondFactor.js <username-or-email>
 *
 * It deletes the user's passkeys and recovery codes, signs out every device
 * (revokes every family in families:{userId}) and deletes their passkey
 * markers. The account then has no passkey: it is unprotected until a new one
 * is enrolled, so enroll straight away (§6.3).
 *
 * Env: USERGEEK_MONGODB_URI, REDIS_URL (same values the API uses).
 * Prints the username and counts only — never a credential.
 */

import 'dotenv/config';
import { User, userGeekConn } from '../src/models/user.js';
import { Passkey } from '../src/models/Passkey.js';
import { RecoveryCode } from '../src/models/RecoveryCode.js';
import * as refreshTokenStore from '../src/services/refreshTokenStore.js';
import { endFamily } from '../src/services/authService.js';

/**
 * @param {string} identifier username or email
 * @returns {Promise<{ username: string, passkeys: number, codes: number, devices: number }>}
 */
export async function resetSecondFactor(identifier) {
  const id = String(identifier || '').trim();
  if (!id) throw new Error('usage: resetSecondFactor.js <username-or-email>');
  const user = await User.findOne({ $or: [{ username: id }, { email: id.toLowerCase() }] });
  if (!user) throw new Error(`no such user: ${id}`);
  const userId = String(user._id);

  const passkeys = (await Passkey.deleteMany({ userId })).deletedCount || 0;
  const codes = (await RecoveryCode.deleteMany({ userId })).deletedCount || 0;
  const families = await refreshTokenStore.listFamilies(userId);
  for (const f of families) await endFamily(f.family, userId);

  return { username: user.username || user.email, passkeys, codes, devices: families.length };
}

async function main() {
  const arg = process.argv[2];
  if (!arg || arg === '--help' || arg === '-h') {
    console.log('usage: node scripts/resetSecondFactor.js <username-or-email>');
    process.exit(arg ? 0 : 1);
  }
  try {
    await refreshTokenStore.initRefreshTokenStore();
    const r = await resetSecondFactor(arg);
    console.log(`reset ${r.username}: ${r.passkeys} passkey(s), ${r.codes} recovery code(s) deleted; ${r.devices} device(s) signed out.`);
    console.log('The account has no passkey now. Enroll a new one straight away.');
  } catch (err) {
    console.error(`refused: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await refreshTokenStore.closeRefreshTokenStore();
    await userGeekConn.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
