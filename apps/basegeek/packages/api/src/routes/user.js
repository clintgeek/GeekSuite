import express from 'express';
import { authenticateToken, requireAdmin } from '../middleware/auth.js';
import { hasLiveSecondFactor } from '../services/authService.js';
import { User } from '../models/user.js';
import logger from '../lib/logger.js';
import { setThemeCookie } from '../lib/themeCookie.js';
import {
    appPreferencesToObject,
    getAppPreferences,
    setAppPreferences,
} from '../lib/appPreferences.js';

const router = express.Router();

// ────────────────────────────────────────────
// Helper: format user identity for responses
// ────────────────────────────────────────────
/**
 * Turn a mongo duplicate-key error on the users collection into the 409 the
 * caller can act on. `username` and `email` are both `unique`, so a profile
 * PATCH that collides with another account used to surface as a 500 carrying
 * the raw driver message (index name and the colliding value included) —
 * wrong status, and more of the schema than a client needs.
 * @returns {boolean} true when the error was handled and a response sent
 */
function handleDuplicateKey(res, err) {
    if (err?.code !== 11000) return false;
    const field = Object.keys(err.keyPattern || err.keyValue || {})[0] || 'field';
    res.status(409).json({
        message: `That ${ field } is already taken`,
        code: 'DUPLICATE_IDENTITY',
        field,
    });
    return true;
}

function formatIdentity(user) {
    return {
        id: user._id,
        username: user.username,
        email: user.email,
        createdAt: user.createdAt,
        lastLogin: user.lastLogin,
    };
}

// ════════════════════════════════════════════
//  BOOTSTRAP — the one call every app makes
// ════════════════════════════════════════════

// @desc    Bootstrap payload — identity + profile + preferences + appPreferences
// @route   GET /api/users/bootstrap
// @access  Private
router.get('/bootstrap', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });
        }
        // Refresh the shared theme cookie on every bootstrap so a pref
        // change made in another device/browser propagates to this one.
        setThemeCookie(res, user.preferences?.theme);
        res.json({
            identity: formatIdentity(user),
            profile: user.profile,
            preferences: user.preferences,
            appPreferences: appPreferencesToObject(user),
        });
    } catch (err) {
        req.log.error({ err }, 'Bootstrap error');
        res.status(500).json({ message: err.message, code: 'BOOTSTRAP_ERROR' });
    }
});

// ════════════════════════════════════════════
//  IDENTITY
// ════════════════════════════════════════════

// @desc    Get current user identity
// @route   GET /api/users/me
// @access  Private
router.get('/me', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });
        }
        // Additive (PASSKEY_GATE_SPEC §3.2): has this device passed a passkey
        // check? null when the session store didn't answer: /me must keep
        // working (it is exempt from the gate), so "unknown" is not "no".
        let secondFactor = null;
        try {
            secondFactor = await hasLiveSecondFactor(req.user);
        } catch (sfErr) {
            req.log.warn({ err: sfErr }, 'secondFactor lookup failed');
        }
        res.json({
            user: {
                ...formatIdentity(user),
                // Additive: lets frontends gate admin UI without a second call.
                role: user.role || 'user',
                profile: user.profile,
                preferences: user.preferences,
            },
            secondFactor
        });
    } catch (err) {
        req.log.error({ err }, 'Get user error');
        res.status(500).json({ message: err.message, code: 'GET_USER_ERROR' });
    }
});

// ════════════════════════════════════════════
//  PROFILE (human-facing info)
// ════════════════════════════════════════════

// @desc    Get profile
// @route   GET /api/users/profile
// @access  Private
router.get('/profile', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });
        res.json({ profile: user.profile });
    } catch (err) {
        res.status(500).json({ message: err.message, code: 'GET_PROFILE_ERROR' });
    }
});

// @desc    Update profile (partial merge)
// @route   PATCH /api/users/profile
// @access  Private
router.patch('/profile', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });

        const { username, email, ...profileFields } = req.body;

        // Identity-level fields (username/email) can be patched here too
        if (username !== undefined) user.username = username;
        if (email !== undefined) user.email = email.toLowerCase();

        // Merge profile fields
        const allowedProfileFields = ['displayName', 'avatarUrl', 'bio', 'timezone', 'locale', 'country'];
        for (const key of allowedProfileFields) {
            if (profileFields[key] !== undefined) {
                user.profile[key] = profileFields[key];
            }
        }
        user.markModified('profile');

        await user.save();
        res.json({
            identity: formatIdentity(user),
            profile: user.profile,
        });
    } catch (err) {
        if (handleDuplicateKey(res, err)) return;
        req.log.error({ err }, 'Update profile error');
        res.status(500).json({ message: err.message, code: 'UPDATE_PROFILE_ERROR' });
    }
});

// Backward compat: PUT /profile still works
router.put('/profile', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });

        const { username, email, profile, preferences } = req.body;
        if (username) user.username = username;
        if (email) user.email = email.toLowerCase();
        if (profile) {
            Object.assign(user.profile, profile);
            user.markModified('profile');
        }
        if (preferences) {
            Object.assign(user.preferences, preferences);
            user.markModified('preferences');
        }
        await user.save();
        res.json({
            user: {
                ...formatIdentity(user),
                profile: user.profile,
                preferences: user.preferences,
            }
        });
    } catch (err) {
        if (handleDuplicateKey(res, err)) return;
        res.status(500).json({ message: err.message, code: 'UPDATE_PROFILE_ERROR' });
    }
});

// ════════════════════════════════════════════
//  PREFERENCES (cross-app global settings)
// ════════════════════════════════════════════

// @desc    Get global preferences
// @route   GET /api/users/preferences
// @access  Private
router.get('/preferences', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });
        res.json({ preferences: user.preferences });
    } catch (err) {
        res.status(500).json({ message: err.message, code: 'GET_PREFERENCES_ERROR' });
    }
});

// @desc    Update global preferences (partial merge)
// @route   PATCH /api/users/preferences
// @access  Private
router.patch('/preferences', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });

        const allowedFields = ['theme', 'accentColor', 'defaultApp', 'dateFormat', 'timeFormat', 'startOfWeek'];
        for (const key of allowedFields) {
            if (req.body[key] !== undefined) {
                user.preferences[key] = req.body[key];
            }
        }
        user.markModified('preferences');
        await user.save();
        // Keep the shared theme cookie in lockstep when theme changes here.
        if (req.body.theme !== undefined) {
            setThemeCookie(res, user.preferences?.theme);
        }
        res.json({ preferences: user.preferences });
    } catch (err) {
        req.log.error({ err }, 'Update preferences error');
        res.status(500).json({ message: err.message, code: 'UPDATE_PREFERENCES_ERROR' });
    }
});

// ════════════════════════════════════════════
//  APP PREFERENCES (namespaced per-app)
// ════════════════════════════════════════════

// @desc    Get all app preferences
// @route   GET /api/users/preferences/apps
// @access  Private
router.get('/preferences/apps', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });
        res.json({ appPreferences: appPreferencesToObject(user) });
    } catch (err) {
        res.status(500).json({ message: err.message, code: 'GET_APP_PREFS_ERROR' });
    }
});

// @desc    Get app preferences for a specific app
// @route   GET /api/users/preferences/:app
// @access  Private
router.get('/preferences/:app', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });
        const appName = req.params.app.toLowerCase();
        const prefs = getAppPreferences(user, appName);
        res.json({ app: appName, preferences: prefs });
    } catch (err) {
        res.status(500).json({ message: err.message, code: 'GET_APP_PREFS_ERROR' });
    }
});

// @desc    Update app preferences for a specific app (partial merge)
// @route   PATCH /api/users/preferences/:app
// @access  Private
router.patch('/preferences/:app', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });

        const appName = req.params.app.toLowerCase();
        const merged = await setAppPreferences(user, appName, req.body);
        res.json({ app: appName, preferences: merged });
    } catch (err) {
        req.log.error({ err }, 'Update app preferences error');
        res.status(500).json({ message: err.message, code: 'UPDATE_APP_PREFS_ERROR' });
    }
});

// ════════════════════════════════════════════
//  ADMIN — list, create, delete
// ════════════════════════════════════════════

// @desc    Get all users
// @route   GET /api/users
// @access  Admin
router.get('/', requireAdmin, async (req, res) => {
    try {
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
        const skip = Math.max(parseInt(req.query.skip, 10) || 0, 0);

        const [users, total] = await Promise.all([
            User.find({}, '-passwordHash').skip(skip).limit(limit).lean(),
            User.countDocuments({}),
        ]);

        res.json({
            users: users.map(user => ({
                ...formatIdentity(user),
                role: user.role || 'user',
                profile: user.profile,
                preferences: user.preferences,
            })),
            limit,
            skip,
            total,
        });
    } catch (err) {
        req.log.error({ err }, 'Get all users error');
        res.status(500).json({ message: err.message, code: 'GET_ALL_USERS_ERROR' });
    }
});

// @desc    Create user
// @route   POST /api/users
// @access  Admin
router.post('/', requireAdmin, async (req, res) => {
    try {
        const { username, email, password, profile, preferences } = req.body;
        if (!username || !email || !password) {
            return res.status(400).json({ message: 'username, email, and password are required', code: 'VALIDATION_ERROR' });
        }

        const existing = await User.findOne({ $or: [{ username }, { email: email.toLowerCase() }] });
        if (existing) {
            return res.status(400).json({ message: 'User already exists', code: 'USER_EXISTS' });
        }

        const user = new User({
            username,
            email: email.toLowerCase(),
            passwordHash: password,
            profile: profile || {},
            preferences: preferences || {},
        });
        await user.save();

        res.status(201).json({
            identity: formatIdentity(user),
            profile: user.profile,
            preferences: user.preferences,
        });
    } catch (err) {
        if (handleDuplicateKey(res, err)) return;
        req.log.error({ err }, 'Create user error');
        res.status(500).json({ message: err.message, code: 'CREATE_USER_ERROR' });
    }
});

// @desc    Delete user
// @route   DELETE /api/users/:id
// @access  Admin
router.delete('/:id', requireAdmin, async (req, res) => {
    try {
        const user = await User.findById(req.params.id);
        if (!user) {
            return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });
        }
        await user.deleteOne();
        res.json({ message: 'User deleted successfully' });
    } catch (err) {
        req.log.error({ err }, 'Delete user error');
        res.status(500).json({ message: err.message, code: 'DELETE_USER_ERROR' });
    }
});

export default router;