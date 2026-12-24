/**
 * secondFactor.js — passkeys, recovery codes and the device list
 * (PASSKEY_GATE_SPEC §5–§7). Mounted at /api/auth/second-factor, so it sits
 * under /api/auth/* and is exempt from the gate it serves.
 *
 * Every route needs a signed-in session (access token). "Verified" below
 * means the session's device has passed a passkey or recovery-code check
 * right now (authService.hasLiveSecondFactor).
 */
import express from 'express';
import rateLimit from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { authenticateToken, sendAuthUnavailable } from '../middleware/auth.js';
import { User } from '../models/user.js';
import authService from '../services/authService.js';
import * as refreshTokenStore from '../services/refreshTokenStore.js';
import {
  RP_NAME,
  CHALLENGE_TTL_SECONDS,
  rpId,
  allowedPasskeyOrigins,
  signCountRegressed,
  regenerateRecoveryCodes,
  consumeRecoveryCode,
  remainingRecoveryCodes,
  markFamilyVerified,
  sendPasskeyAddedNotice,
  Passkey,
} from '../services/secondFactorService.js';
import { setAccessCookie } from './auth.js';

const router = express.Router();

// Rate limits (§9, Gemmy #3359). Two separate counters on every attempt that
// checks a secret — one per user, one per IP — so rotating IPs doesn't buy an
// attacker fresh tries against one account, and one IP can't sweep many
// accounts. Starting a ceremony (/options) checks nothing, so it gets its own,
// looser counter and doesn't eat the attempt budget: enrolling phone, tablet
// and desktop is three attempts, not six. Off in tests unless asked for.
const WINDOW_MS = 15 * 60 * 1000;
const limitMessage = { message: 'Too many attempts, try again later', code: 'SECOND_FACTOR_RATE_LIMIT' };

export function createCeremonyLimiters({
  skip = () => process.env.NODE_ENV === 'test' && process.env.SECOND_FACTOR_RATE_LIMITS_IN_TESTS !== 'on',
} = {}) {
  const make = (max, keyGenerator) => rateLimit({
    windowMs: WINDOW_MS,
    max,
    keyGenerator,
    standardHeaders: true,
    legacyHeaders: false,
    message: limitMessage,
    skip,
  });
  const byUser = (req) => `user:${req.user?.id || 'anon'}`;
  const byIp = (req) => `ip:${req.ip}`;
  return {
    /** Starting a ceremony: 30 per user and 30 per IP per 15 minutes. */
    start: [make(30, byUser), make(30, byIp)],
    /** Any attempt that checks a passkey or a code: 10 per user and 10 per IP. */
    attempt: [make(10, byUser), make(10, byIp)],
  };
}

const limits = createCeremonyLimiters();

const fail = (res, status, code, message) => res.status(status).json({ error: code, code, message });

/** Wrap a handler so a Redis outage is a 503, never a 401/403/500. */
const guarded = (fn) => async (req, res, next) => {
  try {
    await fn(req, res, next);
  } catch (err) {
    if (err?.code === 'REDIS_UNAVAILABLE' || /redis|ECONNREFUSED|socket/i.test(String(err?.message))) {
      req.log?.warn?.({ err }, 'second-factor: session store unavailable');
      return sendAuthUnavailable(res);
    }
    req.log?.error?.({ err }, 'second-factor route error');
    return res.status(500).json({ message: 'Something went wrong', code: 'SECOND_FACTOR_ERROR' });
  }
};

router.use(authenticateToken);

/** The session must carry a family (tokens minted before this change don't). */
function requireFamily(req, res) {
  if (!req.user?.family) {
    fail(res, 401, 'session_too_old', 'Sign in again to set up a passkey');
    return false;
  }
  return true;
}

async function isVerified(req) {
  return authService.hasLiveSecondFactor(req.user);
}

/** Re-issue the access token for this family and hand it back both ways. */
async function issueVerifiedToken(req, res, user) {
  // The account was deleted mid-session: no token, the caller answers 401.
  if (!user) return null;
  const token = await authService.issueAccessToken(user, req.user.app || null, req.user.family);
  setAccessCookie(res, token);
  return token;
}

const toBase64Url = (bytes) => Buffer.from(bytes).toString('base64url');

function userAgentSummary(req) {
  return String(req.get('user-agent') || '').slice(0, 160);
}

// ── Status ──────────────────────────────────────────────────────────────────

router.get('/status', guarded(async (req, res) => {
  const [passkeys, codes, verified] = await Promise.all([
    Passkey.countDocuments({ userId: String(req.user.id) }),
    remainingRecoveryCodes(req.user.id),
    isVerified(req),
  ]);
  res.json({ passkeys, recoveryCodesLeft: codes, verified });
}));

// ── Passkeys: list, rename, delete ──────────────────────────────────────────

router.get('/passkeys', guarded(async (req, res) => {
  const rows = await Passkey.find({ userId: String(req.user.id) }).sort({ createdAt: 1 }).lean();
  res.json({
    passkeys: rows.map((p) => ({
      id: String(p._id),
      deviceName: p.deviceName,
      createdAt: p.createdAt,
      lastUsedAt: p.lastUsedAt,
    })),
  });
}));

router.patch('/passkeys/:id', guarded(async (req, res) => {
  if (!(await isVerified(req))) return fail(res, 403, 'second_factor_required', 'Confirm it is you first');
  const name = String(req.body?.deviceName || '').trim().slice(0, 60);
  if (!name) return fail(res, 400, 'bad_name', 'Give the passkey a name');
  const row = await Passkey.findOneAndUpdate(
    { _id: req.params.id, userId: String(req.user.id) },
    { $set: { deviceName: name } },
    { new: true }
  ).catch(() => null);
  if (!row) return fail(res, 404, 'not_found', 'No such passkey');
  res.json({ ok: true });
}));

router.delete('/passkeys/:id', guarded(async (req, res) => {
  if (!(await isVerified(req))) return fail(res, 403, 'second_factor_required', 'Confirm it is you first');
  const userId = String(req.user.id);
  // Same lock as enrollment: two parallel deletes must not both pass the
  // "not the last one" check (Gemmy #3359).
  const lockName = `enroll:${userId}`;
  if (!(await refreshTokenStore.acquireLock(lockName, 30))) {
    return fail(res, 409, 'passkeys_busy', 'Another passkey change is in progress. Try again in a moment.');
  }
  try {
    const count = await Passkey.countDocuments({ userId });
    if (count <= 1) return fail(res, 409, 'last_passkey', 'Add another passkey before deleting this one');
    const row = await Passkey.findOneAndDelete({ _id: req.params.id, userId }).catch(() => null);
    if (!row) return fail(res, 404, 'not_found', 'No such passkey');
    res.json({ ok: true });
  } finally {
    await refreshTokenStore.releaseLock(lockName).catch(() => {});
  }
}));

// ── Enrollment ──────────────────────────────────────────────────────────────
//
// First passkey: any signed-in session (§6.3, Chef #3311 — enroll first, no
// code). Every later passkey: a verified session (a passkey or a recovery
// code on this device).

router.post('/register/options', limits.start, guarded(async (req, res) => {
  if (!requireFamily(req, res)) return;
  const userId = String(req.user.id);
  const existing = await Passkey.find({ userId }).lean();
  if (existing.length > 0 && !(await isVerified(req))) {
    return fail(res, 403, 'second_factor_required', 'Confirm it is you with an existing passkey or a recovery code first');
  }
  const user = await User.findById(userId);
  if (!user) return fail(res, 401, 'user_not_found', 'Sign in again');

  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rpId(),
    userName: user.username || user.email,
    userDisplayName: user.profile?.displayName || user.username || user.email,
    userID: new TextEncoder().encode(userId),
    attestationType: 'none',
    excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: p.transports })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  });
  const challengeId = randomUUID();
  await refreshTokenStore.putChallenge(challengeId, {
    userId, family: req.user.family, purpose: 'enroll', challenge: options.challenge,
  }, CHALLENGE_TTL_SECONDS);
  res.json({ challengeId, options });
}));

router.post('/register/verify', limits.attempt, guarded(async (req, res) => {
  if (!requireFamily(req, res)) return;
  const userId = String(req.user.id);
  const { challengeId, response } = req.body || {};
  const deviceName = String(req.body?.deviceName || 'Passkey').trim().slice(0, 60) || 'Passkey';

  const record = challengeId ? await refreshTokenStore.takeChallenge(challengeId) : null;
  if (!record || record.purpose !== 'enroll' || record.userId !== userId || record.family !== req.user.family) {
    return fail(res, 400, 'bad_challenge', 'That request expired. Try again.');
  }

  // One enrollment at a time per account: the "is this the first passkey?"
  // check and the insert must not race (Gemmy #3321 contract 4).
  const lockName = `enroll:${userId}`;
  if (!(await refreshTokenStore.acquireLock(lockName, 30))) {
    return fail(res, 409, 'enroll_in_progress', 'Another passkey is being added. Try again in a moment.');
  }
  try {
    const count = await Passkey.countDocuments({ userId });
    if (count > 0 && !(await isVerified(req))) {
      return fail(res, 403, 'second_factor_required', 'Confirm it is you first');
    }

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: record.challenge,
        expectedOrigin: allowedPasskeyOrigins(),
        expectedRPID: rpId(),
        requireUserVerification: true,
      });
    } catch (err) {
      req.log?.warn?.({ userId, ip: req.ip, reason: err?.message }, 'passkey registration refused');
      return fail(res, 400, 'verification_failed', 'The passkey could not be verified');
    }
    if (!verification?.verified || !verification.registrationInfo) {
      req.log?.warn?.({ userId, ip: req.ip }, 'passkey registration not verified');
      return fail(res, 400, 'verification_failed', 'The passkey could not be verified');
    }

    const { credential } = verification.registrationInfo;
    await Passkey.create({
      userId,
      credentialId: credential.id,
      publicKey: toBase64Url(credential.publicKey),
      signCount: credential.counter || 0,
      transports: credential.transports || response?.response?.transports || [],
      deviceName,
      lastUsedAt: new Date(),
    });

    const first = count === 0;
    const recoveryCodes = first ? await regenerateRecoveryCodes(userId) : null;
    await markFamilyVerified(req.user.family, 'passkey', credential.id);

    const user = await User.findById(userId);
    const token = await issueVerifiedToken(req, res, user);
    if (!token) return fail(res, 401, 'user_not_found', 'Sign in again');
    // Not awaited: the notice never holds up or fails an enrollment.
    sendPasskeyAddedNotice(user, { deviceName, userAgent: userAgentSummary(req) });

    res.json({ ok: true, token, recoveryCodes });
  } finally {
    await refreshTokenStore.releaseLock(lockName).catch(() => {});
  }
}));

// ── Verify this device ──────────────────────────────────────────────────────

router.post('/verify/options', limits.start, guarded(async (req, res) => {
  if (!requireFamily(req, res)) return;
  const userId = String(req.user.id);
  const passkeys = await Passkey.find({ userId }).lean();
  if (passkeys.length === 0) return fail(res, 409, 'no_passkey', 'Set up a passkey first');
  const options = await generateAuthenticationOptions({
    rpID: rpId(),
    allowCredentials: passkeys.map((p) => ({ id: p.credentialId, transports: p.transports })),
    userVerification: 'required',
  });
  const challengeId = randomUUID();
  await refreshTokenStore.putChallenge(challengeId, {
    userId, family: req.user.family, purpose: 'verify', challenge: options.challenge,
  }, CHALLENGE_TTL_SECONDS);
  res.json({ challengeId, options });
}));

router.post('/verify/verify', limits.attempt, guarded(async (req, res) => {
  if (!requireFamily(req, res)) return;
  const userId = String(req.user.id);
  const { challengeId, response } = req.body || {};
  const record = challengeId ? await refreshTokenStore.takeChallenge(challengeId) : null;
  if (!record || record.purpose !== 'verify' || record.userId !== userId || record.family !== req.user.family) {
    return fail(res, 400, 'bad_challenge', 'That request expired. Try again.');
  }
  const passkey = response?.id ? await Passkey.findOne({ userId, credentialId: response.id }) : null;
  if (!passkey) return fail(res, 400, 'verification_failed', 'That passkey is not registered here');

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: record.challenge,
      expectedOrigin: allowedPasskeyOrigins(),
      expectedRPID: rpId(),
      credential: {
        id: passkey.credentialId,
        publicKey: Buffer.from(passkey.publicKey, 'base64url'),
        counter: passkey.signCount,
        transports: passkey.transports,
      },
      requireUserVerification: true,
    });
  } catch (err) {
    req.log?.warn?.({ userId, ip: req.ip, reason: err?.message }, 'passkey verification refused');
    return fail(res, 400, 'verification_failed', 'The passkey could not be verified');
  }
  if (!verification?.verified) {
    req.log?.warn?.({ userId, ip: req.ip }, 'passkey verification not verified');
    return fail(res, 400, 'verification_failed', 'The passkey could not be verified');
  }
  const newCount = verification.authenticationInfo?.newCounter ?? 0;
  if (signCountRegressed(passkey.signCount, newCount)) {
    req.log?.warn?.({ userId, ip: req.ip, credentialId: passkey.credentialId }, 'passkey sign counter went backwards: possible clone');
    return fail(res, 400, 'verification_failed', 'The passkey could not be verified');
  }
  passkey.signCount = newCount;
  passkey.lastUsedAt = new Date();
  await passkey.save();

  await markFamilyVerified(req.user.family, 'passkey', passkey.credentialId);
  const user = await User.findById(userId);
  const token = await issueVerifiedToken(req, res, user);
  if (!token) return fail(res, 401, 'user_not_found', 'Sign in again');
  res.json({ ok: true, token });
}));

// ── Recovery codes ──────────────────────────────────────────────────────────

router.post('/recovery/verify', limits.attempt, guarded(async (req, res) => {
  if (!requireFamily(req, res)) return;
  const userId = String(req.user.id);
  const ok = await consumeRecoveryCode(userId, req.body?.code);
  if (!ok) {
    req.log?.warn?.({ userId, ip: req.ip }, 'recovery code refused');
    return fail(res, 400, 'bad_code', 'That code did not work');
  }
  await markFamilyVerified(req.user.family, 'recovery');
  const user = await User.findById(userId);
  const token = await issueVerifiedToken(req, res, user);
  if (!token) return fail(res, 401, 'user_not_found', 'Sign in again');
  res.json({ ok: true, token, recoveryCodesLeft: await remainingRecoveryCodes(userId) });
}));

router.post('/recovery/regenerate', limits.attempt, guarded(async (req, res) => {
  if (!(await isVerified(req))) return fail(res, 403, 'second_factor_required', 'Confirm it is you first');
  const codes = await regenerateRecoveryCodes(req.user.id);
  res.json({ recoveryCodes: codes });
}));

// ── Signed-in devices ───────────────────────────────────────────────────────

router.get('/devices', guarded(async (req, res) => {
  const families = await refreshTokenStore.listFamilies(String(req.user.id));
  const rows = await Promise.all(families.map(async (f) => ({
    family: f.family,
    thisDevice: f.family === req.user.family,
    userAgent: f.userAgent || null,
    firstSeen: f.firstSeen || null,
    lastSeen: f.lastSeen || null,
    expiresAt: f.expiresAt,
    verified: Boolean(await refreshTokenStore.getMfa(f.family)),
  })));
  res.json({ devices: rows });
}));

// Sign out another device: verified session only, so a stolen password alone
// can't sign the owner out of everything. Signing out this device is plain
// logout (POST /api/auth/logout).
router.delete('/devices/:family', guarded(async (req, res) => {
  if (!(await isVerified(req))) return fail(res, 403, 'second_factor_required', 'Confirm it is you first');
  const userId = String(req.user.id);
  const mine = (await refreshTokenStore.listFamilies(userId)).some((f) => f.family === req.params.family);
  if (!mine) return fail(res, 404, 'not_found', 'No such device');
  await authService.endFamily(req.params.family, userId);
  res.json({ ok: true });
}));

export default router;
