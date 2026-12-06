import mongoose from 'mongoose';
import { getAIGeekConnection } from '../config/database.js';
import crypto from 'crypto';
// Note: APIKey docs store only a SHA-256 *hash* of the raw key (keyHash field),
// never the plaintext.  The raw key is returned to the caller once at creation
// and is never persisted.  Therefore no AES encryption/decryption is applicable
// here — the model already satisfies "secrets at rest" by design.
// getDecryptedKey / setKey are included for interface parity per the hardening
// spec; they intentionally operate as no-ops / passthroughs on keyHash.

/**
 * The permission set a key is minted with when the caller names none. One
 * list, read by the schema default below, `routes/apiKeys.js`
 * (`DEFAULT_PERMISSIONS`), the `createAPIKey` GraphQL resolver and
 * `scripts/mint-api-key.js` — it used to be typed out in four places, and
 * they had already drifted (the resolver's copy lacked `ai:usage`).
 *
 * `ai:usage` joined on 2026-09-06 (Q49), in the same change that gated the
 * two /api/ai/usage routes — gate and default ship together or the gate
 * locks out every key that already exists. `ai:stats` joined on 2026-09-11:
 * a StartGeek glance card reads `GET /api/ai/status` and should not need a
 * special mint; the reach that adds is the `ai:stats` read family (`/status`,
 * `/stats`, `/capabilities`, `/admin/stats`, `/routing`) — all reads of what
 * the system is doing, for a key that already belongs to an app.
 *
 * It is also the ceiling for a non-admin mint (audit 2026-11-06, B2):
 * `services/apiKeyPolicy.js` lets a non-admin key holder mint only a subset of
 * this list, so `ai:director` stays out of the default deliberately — adding
 * it here would hand it to every key holder.
 */
export const DEFAULT_KEY_PERMISSIONS = ['ai:call', 'ai:models', 'ai:providers', 'ai:usage', 'ai:stats'];

const apiKeySchema = new mongoose.Schema({
  keyId: {
    type: String,
    required: true,
    unique: true,
    default: () => crypto.randomUUID()
  },
  keyHash: {
    type: String,
    required: true,
    unique: true
  },
  keyPrefix: {
    type: String,
    required: true,
    index: true
  },
  name: {
    type: String,
    required: true,
    trim: true
  },
  appName: {
    type: String,
    required: true,
    trim: true,
    index: true
  },
  description: {
    type: String,
    trim: true
  },
  permissions: {
    type: [String],
    // The default mint set — see DEFAULT_KEY_PERMISSIONS above.
    default: () => [...DEFAULT_KEY_PERMISSIONS],
    validate: {
      validator: function(permissions) {
        const validPermissions = [
          'ai:call',
          'ai:models',
          'ai:providers',
          'ai:stats',
          'ai:director',
          'ai:usage',
          // Not an AI permission, and never in the default set: a key with
          // this alone may push the owner's calendar and do nothing else
          // (routes/calendar.js, DOCS/CALENDAR_PUSH_SPEC.md).
          'calendar:push'
        ];
        return permissions.every(perm => validPermissions.includes(perm));
      },
      message: 'Invalid permission specified'
    }
  },
  rateLimit: {
    requestsPerMinute: {
      type: Number,
      default: 60,
      min: 1,
      max: 1000
    },
    requestsPerHour: {
      type: Number,
      default: 1000,
      min: 1,
      max: 10000
    },
    requestsPerDay: {
      type: Number,
      default: 10000,
      min: 1,
      max: 100000
    }
  },
  usage: {
    totalRequests: {
      type: Number,
      default: 0
    },
    lastUsed: {
      type: Date
    },
    requestsToday: {
      type: Number,
      default: 0
    },
    requestsThisHour: {
      type: Number,
      default: 0
    },
    requestsThisMinute: {
      type: Number,
      default: 0
    },
    lastResetDate: {
      type: Date,
      default: Date.now
    },
    lastResetHour: {
      type: Number,
      default: () => new Date().getHours()
    },
    lastResetMinute: {
      type: Number,
      default: () => new Date().getMinutes()
    }
  },
  isActive: {
    type: Boolean,
    default: true
  },
  expiresAt: {
    type: Date,
    default: null // null means no expiration
  },
  createdBy: {
    type: String,
    required: true
  },
  lastModifiedBy: {
    type: String
  }
}, {
  timestamps: true
});

// Index for efficient lookups
apiKeySchema.index({ keyPrefix: 1, isActive: 1 });
apiKeySchema.index({ appName: 1, isActive: 1 });
apiKeySchema.index({ createdBy: 1 });
apiKeySchema.index({ expiresAt: 1 });

// Static method to generate API key
apiKeySchema.statics.generateAPIKey = function() {
  const prefix = 'bg'; // baseGeek prefix
  const randomPart = crypto.randomBytes(32).toString('hex');
  const apiKey = `${prefix}_${randomPart}`;
  const keyPrefix = `${prefix}_${randomPart.substring(0, 8)}`;
  const keyHash = crypto.createHash('sha256').update(apiKey).digest('hex');

  return {
    apiKey,
    keyPrefix,
    keyHash
  };
};

// Static method to hash API key for comparison
apiKeySchema.statics.hashAPIKey = function(apiKey) {
  return crypto.createHash('sha256').update(apiKey).digest('hex');
};

// Method to check if API key is expired
apiKeySchema.methods.isExpired = function() {
  if (!this.expiresAt) return false;
  return new Date() > this.expiresAt;
};

// Method to check rate limits
apiKeySchema.methods.checkRateLimit = function() {
  const now = new Date();
  const currentMinute = now.getMinutes();
  const currentHour = now.getHours();
  const currentDate = now.toDateString();

  // Reset counters if needed
  if (this.usage.lastResetDate.toDateString() !== currentDate) {
    this.usage.requestsToday = 0;
    this.usage.requestsThisHour = 0;
    this.usage.requestsThisMinute = 0;
    this.usage.lastResetDate = now;
    this.usage.lastResetHour = currentHour;
    this.usage.lastResetMinute = currentMinute;
  } else if (this.usage.lastResetHour !== currentHour) {
    this.usage.requestsThisHour = 0;
    this.usage.requestsThisMinute = 0;
    this.usage.lastResetHour = currentHour;
    this.usage.lastResetMinute = currentMinute;
  } else if (this.usage.lastResetMinute !== currentMinute) {
    this.usage.requestsThisMinute = 0;
    this.usage.lastResetMinute = currentMinute;
  }

  // Check limits
  if (this.usage.requestsThisMinute >= this.rateLimit.requestsPerMinute) {
    return { allowed: false, reason: 'Rate limit exceeded: requests per minute' };
  }
  if (this.usage.requestsThisHour >= this.rateLimit.requestsPerHour) {
    return { allowed: false, reason: 'Rate limit exceeded: requests per hour' };
  }
  if (this.usage.requestsToday >= this.rateLimit.requestsPerDay) {
    return { allowed: false, reason: 'Rate limit exceeded: requests per day' };
  }

  return { allowed: true };
};

// Method to increment usage counters
apiKeySchema.methods.incrementUsage = function() {
  this.usage.totalRequests += 1;
  this.usage.requestsToday += 1;
  this.usage.requestsThisHour += 1;
  this.usage.requestsThisMinute += 1;
  this.usage.lastUsed = new Date();
};

// Method to check permissions
apiKeySchema.methods.hasPermission = function(permission) {
  return this.permissions.includes(permission);
};

// ---------------------------------------------------------------------------
// Interface-parity stubs (see comment at top of file)
// APIKey stores only a one-way SHA-256 hash; there is no recoverable plaintext.
// ---------------------------------------------------------------------------

/**
 * Returns null — the raw key is never stored and cannot be recovered from keyHash.
 * Exists for interface parity with AIConfig.getDecryptedKey().
 */
apiKeySchema.methods.getDecryptedKey = function() {
  return null;
};

/**
 * No-op — raw API key material is never persisted on this model.
 * The hash is set by generateAPIKey() + direct assignment to keyHash.
 * Exists for interface parity with AIConfig.setKey().
 */
apiKeySchema.methods.setKey = function(_plaintext) {
  // intentional no-op
};

// Use aiGeek database connection
const aiGeekConnection = getAIGeekConnection();
const APIKey = aiGeekConnection.model('APIKey', apiKeySchema);

export default APIKey;