import express from 'express';
import rateLimit from 'express-rate-limit';
import authService from '../services/authService.js';
import { authenticateToken } from '../middleware/auth.js';
import { User } from '../models/user.js';
import { VALID_APPS } from '../config/validApps.js';
import { setThemeCookie } from '../lib/themeCookie.js';
import { setCsrfCookie, clearCsrfCookie } from '../middleware/csrfToken.js';
import { appRequiresSecondFactor } from '../config/secondFactorPolicy.js';

// SSO Cookie Configuration
// In local/dev we omit domain so cookies apply to localhost redirects.
const SSO_COOKIE_DOMAIN =
    process.env.SSO_COOKIE_DOMAIN ||
    (process.env.NODE_ENV === 'production' ? '.clintgeek.com' : undefined);
const SSO_COOKIE_SECURE = process.env.NODE_ENV === 'production';
const SSO_COOKIE_SAMESITE = 'lax'; // 'lax' allows cookies on top-level navigations

/**
 * Set SSO cookies for cross-subdomain authentication
 * This enables gradual SSO rollout - apps can read from cookie OR localStorage
 * @param {Response} res - Express response object
 * @param {string} token - JWT access token
 * @param {string} refreshToken - JWT refresh token
 */
export function setSSOCookies(res, token, refreshToken) {
    const baseCookieOptions = {
        path: '/',
        httpOnly: true,
        secure: SSO_COOKIE_SECURE,
        sameSite: SSO_COOKIE_SAMESITE,
    };
    if (SSO_COOKIE_DOMAIN) baseCookieOptions.domain = SSO_COOKIE_DOMAIN;

    res.cookie('geek_token', token, {
        ...baseCookieOptions,
        maxAge: 60 * 60 * 1000 // 1 hour — matches JWT_EXPIRES_IN
    });
    res.cookie('geek_refresh_token', refreshToken, {
        ...baseCookieOptions,
        maxAge: 30 * 24 * 60 * 60 * 1000 // 30 days — matches REFRESH_TOKEN_EXPIRES_IN
    });
    // Double-submit CSRF token, rotated in lockstep with the refresh token so a
    // session can never end up holding a token older than its credentials.
    // Deliberately NOT HttpOnly — the page has to read it to echo it back in
    // X-CSRF-Token. See middleware/csrfToken.js.
    setCsrfCookie(res, { domain: SSO_COOKIE_DOMAIN });
}

/**
 * Replace only the access-token cookie (the passkey verify call re-issues the
 * access token for the same family; the refresh token is unchanged).
 */
export function setAccessCookie(res, token) {
    const opts = {
        path: '/',
        httpOnly: true,
        secure: SSO_COOKIE_SECURE,
        sameSite: SSO_COOKIE_SAMESITE,
        maxAge: 60 * 60 * 1000,
    };
    if (SSO_COOKIE_DOMAIN) opts.domain = SSO_COOKIE_DOMAIN;
    res.cookie('geek_token', token, opts);
}

/**
 * Clear SSO cookies on logout
 * @param {Response} res - Express response object
 */
export function clearSSOCookies(res) {
    const cookieOptions = {
        path: '/',
        httpOnly: true,
        secure: SSO_COOKIE_SECURE,
        sameSite: SSO_COOKIE_SAMESITE
    };
    if (SSO_COOKIE_DOMAIN) cookieOptions.domain = SSO_COOKIE_DOMAIN;
    res.clearCookie('geek_token', cookieOptions);
    res.clearCookie('geek_refresh_token', cookieOptions);
    clearCsrfCookie(res, { domain: SSO_COOKIE_DOMAIN });
}

const router = express.Router();

// Rate limiting
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5, // 5 attempts
    message: {
        message: 'Too many login attempts, please try again later',
        code: 'AUTH_RATE_LIMIT'
    },
    // Disable in test environment so test suites aren't capped at 5 logins.
    skip: () => process.env.NODE_ENV === 'test',
});

// Registration is public, unauthenticated and creates a durable row in the
// shared userGeek collection. Login has been rate-limited since it shipped;
// register was not, so anything that could reach it could fill the suite's one
// user collection at line speed. Looser than the login cap on purpose — a real
// person mistyping a password retries far more often than they sign up.
const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hour
    max: 10,
    message: {
        message: 'Too many registration attempts, please try again later',
        code: 'REGISTER_RATE_LIMIT'
    },
    skip: () => process.env.NODE_ENV === 'test',
});

// @desc    Login user
// @route   POST /api/auth/login
// @access  Public
router.post('/login', authLimiter, async (req, res) => {
    try {
        req.log.info({ ip: req.ip, app: req.body.app }, 'Login request received');

        const { identifier, password, app } = req.body;

        // Validate required fields
        if (!identifier || !password) {
            req.log.warn({ hasIdentifier: !!identifier, hasPassword: !!password }, 'Missing credentials');
            return res.status(400).json({
                message: 'Missing credentials',
                code: 'LOGIN_ERROR'
            });
        }

        // Validate app
        if (!app || !VALID_APPS.includes(app.toLowerCase())) {
            req.log.warn({ app }, 'Invalid app');
            return res.status(400).json({
                message: 'Invalid app',
                code: 'LOGIN_ERROR'
            });
        }

        req.log.info({ identifier, app: app.toLowerCase() }, 'Attempting login');

        const result = await authService.login(identifier, password, app.toLowerCase(), authService.sessionInfo(req));

        req.log.info({ identifier, app: app.toLowerCase(), userId: result.user.id }, 'Login successful');

        // Track last login; grab the user's theme preference in the same round
        // trip so we can seed the geek_theme cookie without an extra lookup.
        let themePref;
        try {
            const updated = await User.findByIdAndUpdate(
                result.user.id,
                { lastLogin: new Date() },
                { new: true, projection: { 'preferences.theme': 1 } }
            ).lean();
            themePref = updated?.preferences?.theme;
        } catch (loginTrackErr) {
            req.log.warn({ err: loginTrackErr }, 'Failed to update lastLogin');
        }

        // Set SSO cookies for cross-subdomain auth (backward compatible)
        setSSOCookies(res, result.token, result.refreshToken);
        // Seed the shared theme cookie so the next GeekSuite app the user
        // visits can paint the right theme before React mounts.
        setThemeCookie(res, themePref);

        res.json(result);
    } catch (error) {
        req.log.error({ err: error, identifier: req.body.identifier, app: req.body.app }, 'Login error');

        // Determine appropriate status code
        const statusCode = error.message.includes('Invalid credentials') ? 401 : 500;

        res.status(statusCode).json({
            message: error.message,
            code: 'LOGIN_ERROR'
        });
    }
});

// @desc    Validate token (for other backends, e.g. mailgeek-inbox)
// @route   POST /api/auth/validate   body: { token, app? }
// @access  Public
//
// Answers (PASSKEY_GATE_SPEC §5, Gemmy #3321 contract 1):
//   200 { valid: true, user, family, secondFactor }
//   401 { valid: false }                       bad, expired, signed-out token
//   403 { error: 'second_factor_required' }    `app` is gated and the family
//                                              has not passed a passkey check
//   503 AUTH_UNAVAILABLE + Retry-After: 5      a store did not answer; never
//                                              401, which would log the user out
router.post('/validate', async (req, res) => {
    const { token, app } = req.body || {};
    let result;
    try {
        result = await authService.validateToken(token);
    } catch (error) {
        if (error?.code === 'AUTH_UNAVAILABLE') {
            req.log?.warn({ err: error.cause || error }, 'validate: store unavailable');
            res.set('Retry-After', '5');
            return res.status(503).json({
                message: 'Sign-in service is busy. Try again in a moment.',
                code: 'AUTH_UNAVAILABLE',
            });
        }
        return res.status(401).json({
            message: error.message,
            code: 'TOKEN_VALIDATION_ERROR',
            valid: false
        });
    }

    if (app !== undefined && app !== null && app !== '' && appRequiresSecondFactor(app) && !result.secondFactor) {
        return res.status(403).json({
            error: 'second_factor_required',
            message: 'Confirm it is you with your passkey',
            code: 'SECOND_FACTOR_REQUIRED',
        });
    }

    res.json({
        valid: true,
        user: {
            id: result.id,
            username: result.username,
            email: result.email,
            app: result.app
        },
        userId: result.id,
        family: result.family,
        secondFactor: result.secondFactor
    });
});

// @desc    Refresh token
// @route   POST /api/auth/refresh
// @access  Public
router.post('/refresh', async (req, res) => {
    try {
        const bodyRefreshToken = req.body?.refreshToken;
        const cookieRefreshToken = req.cookies?.geek_refresh_token;
        const incomingRefreshToken = bodyRefreshToken || cookieRefreshToken;
        const app = req.body?.app;

        if (!incomingRefreshToken) {
            return res.status(400).json({
                message: 'Refresh token is required',
                code: 'TOKEN_REFRESH_ERROR'
            });
        }

        const result = await authService.rotateRefreshToken(incomingRefreshToken, app, authService.sessionInfo(req));

        if (result.reuse) {
            req.log.warn({ family: result.family }, 'Refresh-token reuse detected');
            clearSSOCookies(res);
            return res.status(401).json({
                message: 'Refresh token has already been used',
                code: 'REFRESH_REUSE'
            });
        }

        // Successful rotation — set new cookies
        setSSOCookies(res, result.token, result.refreshToken);

        res.json({
            token: result.token,
            refreshToken: result.refreshToken,
            user: result.user
        });
    } catch (error) {
        req.log.error({ err: error }, 'Token refresh error');
        // Clients end the session only on 400/401/403. A database or Redis
        // blip is not the token's fault: answer 503 so they keep the session
        // and retry. Only a problem with the token itself (bad signature,
        // expired, malformed, unknown user) is a 401.
        const tokenProblem = ['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error?.name)
            || error?.code === 'USER_NOT_FOUND';
        if (!tokenProblem) {
            return res.status(503).json({
                message: 'Sign-in service is busy. Try again in a moment.',
                code: 'REFRESH_UNAVAILABLE'
            });
        }
        res.status(401).json({
            message: error.message,
            code: 'TOKEN_REFRESH_ERROR'
        });
    }
});

// @desc    Get user profile
// @route   GET /api/auth/profile
// @access  Private
router.get('/profile', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const profile = await authService.getUserProfile(userId);
        res.json(profile);
    } catch (error) {
        res.status(404).json({
            message: error.message,
            code: 'PROFILE_ERROR'
        });
    }
});

// Public sign-up is CLOSED unless REGISTRATION_MODE=open (DOCS/REGISTRATION_GATE_PLAN.md).
// BookGeek and GameGeek are shared by every account in the household, so an
// open door let any stranger read and delete the family's libraries. The
// default is deliberately closed: this setting arrives through .env.production,
// which Watchtower never re-reads — a forgotten `compose up -d` must leave the
// door shut, not open. Accounts are created by an admin via POST /api/users.
export function registrationMode(env = process.env) {
    const raw = String(env.REGISTRATION_MODE || '').trim().toLowerCase();
    return raw === 'open' ? 'open' : 'closed';
}

// @desc    Register new user
// @route   POST /api/auth/register
// @access  Public when REGISTRATION_MODE=open; otherwise 403
router.post('/register', registerLimiter, async (req, res) => {
    if (registrationMode() !== 'open') {
        req.log.warn({ ip: req.ip }, 'Registration attempt while registration is closed');
        return res.status(403).json({
            message: 'Registration is closed. Ask the household admin for an account.',
            code: 'REGISTRATION_CLOSED'
        });
    }
    try {
        const { username, email, password, app } = req.body;

        // An `app` that is present but not one of ours mints a token whose
        // `app` claim `authenticateToken` refuses (403 "Invalid app token") —
        // i.e. registration "succeeded" and handed back a session that every
        // route rejects. Reject it here instead, with the same 400 /login
        // gives. An *absent* app is still allowed: several consumer proxies
        // and notegeek's frontend omit it, and a token with no app claim is
        // valid by design (see middleware/auth.js).
        if (app !== undefined && app !== null && app !== '') {
            if (typeof app !== 'string' || !VALID_APPS.includes(app.toLowerCase())) {
                req.log.warn({ app }, 'Register with invalid app');
                return res.status(400).json({
                    message: 'Invalid app',
                    code: 'REGISTER_ERROR'
                });
            }
        }

        // Check if user already exists
        const existingUser = await User.findOne({
            $or: [{ username }, { email }]
        });

        if (existingUser) {
            return res.status(400).json({
                message: 'User already exists',
                code: 'USER_EXISTS'
            });
        }

        // Create new user
        const user = new User({
            username,
            email,
            passwordHash: password, // Model expects passwordHash, not password
            profile: {},
            lastLogin: new Date()
        });

        await user.save();

        // Generate tokens — fresh family for new registration
        const { token, refreshToken } = await authService.startSession(user, app, authService.sessionInfo(req));

        const responseData = {
            token,
            refreshToken,
            user: {
                id: user._id,
                username: user.username,
                email: user.email,
                profile: user.profile,
                app
            }
        };

        // Set SSO cookies for cross-subdomain auth (backward compatible)
        setSSOCookies(res, token, refreshToken);
        setThemeCookie(res, user.preferences?.theme);

        res.status(201).json(responseData);
    } catch (error) {
        req.log.error({ err: error }, 'Registration error');
        res.status(400).json({
            message: error.message,
            code: 'REGISTER_ERROR'
        });
    }
});


// @desc    Reset authenticated user's own password
// @route   POST /api/auth/reset-password
// @access  Private
router.post('/reset-password', authenticateToken, async (req, res) => {
    try {
        const { newPassword } = req.body;

        if (!newPassword) {
            return res.status(400).json({
                message: 'New password is required',
                code: 'MISSING_DATA'
            });
        }

        const user = await User.findById(req.user.id);

        if (!user) {
            return res.status(404).json({
                message: 'User not found',
                code: 'USER_NOT_FOUND'
            });
        }

        // Update password. The model's hashing hook stamps `passwordChangedAt`,
        // and refresh-token rotation refuses any token minted before that
        // instant — so this ends every OTHER live session (see
        // services/authService.js rotateRefreshToken).
        user.passwordHash = newPassword;
        await user.save();

        // ...and re-issues this one, so the person who just changed their own
        // password is not logged out by their own action. Without this the
        // caller's own refresh token also predates the stamp and they would be
        // bounced to the login screen on its next rotation.
        const { token, refreshToken } = await authService.startSession(user, req.user.app || null, authService.sessionInfo(req));
        setSSOCookies(res, token, refreshToken);

        res.json({
            message: 'Password updated successfully',
            code: 'PASSWORD_UPDATED',
            token,
            refreshToken
        });
    } catch (error) {
        req.log.error({ err: error }, 'Password reset error');
        res.status(500).json({
            message: error.message,
            code: 'RESET_ERROR'
        });
    }
});

// @desc    Logout user (revokes refresh-token family + clears SSO cookies)
// @route   POST /api/auth/logout
// @access  Public
router.post('/logout', async (req, res) => {
    const refreshToken = req.cookies?.geek_refresh_token || req.body?.refreshToken;

    // Revoke the family server-side (best-effort; always 200)
    try {
        await authService.revokeRefreshTokenFromCookie(refreshToken);
    } catch (err) {
        req.log.warn({ err }, 'Failed to revoke refresh-token family on logout');
    }

    clearSSOCookies(res);

    res.json({
        message: 'Logged out successfully',
        code: 'LOGOUT_SUCCESS'
    });
});

export default router;
