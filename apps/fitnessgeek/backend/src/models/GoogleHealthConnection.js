import mongoose from 'mongoose';

// One row per user who connected Google Health. The refresh token is the only
// secret; it is stored as @geeksuite/crypto-vault ciphertext (same
// KEY_VAULT_SECRET as the Garmin password) and never leaves the backend.
//
// Kept out of UserSettings on purpose: that schema is shared with basegeek's
// GraphQL gateway (a field added there ships to both apps), and a credential
// has no business riding along in settings reads.
const schema = new mongoose.Schema({
  user_id: { type: String, required: true, unique: true, index: true },
  refresh_token_enc: { type: String, required: true },
  scopes: { type: [String], default: [] },
  // 'connected' | 'needs_reconnect'. needs_reconnect = Google refused the
  // refresh token (revoked, password change, long idle) or a scope was
  // unticked at consent. The UI must show it; stale numbers are never
  // presented as current.
  status: { type: String, enum: ['connected', 'needs_reconnect'], default: 'connected' },
  status_reason: { type: String, default: null },
  connected_at: { type: Date, default: Date.now },
  last_sync_at: { type: Date, default: null },
  last_sync_error: { type: String, default: null },
  // Earliest day a backfill has covered, so a re-run resumes instead of repeating.
  backfilled_from: { type: String, default: null },
  // Which source the daily screens read: 'garmin' (the old path) or 'google'
  // (HealthDaily rows). Connecting does NOT switch; switching is its own step,
  // and switching back is one write. Users with no connection are on garmin.
  health_source: { type: String, enum: ['garmin', 'google'], default: 'garmin' },
}, { timestamps: true });

export default mongoose.model('GoogleHealthConnection', schema);
