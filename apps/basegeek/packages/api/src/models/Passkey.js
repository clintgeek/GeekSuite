import mongoose from 'mongoose';
import { userGeekConn } from './user.js';

/**
 * A passkey (WebAuthn credential) registered to a userGeek account.
 * PASSKEY_GATE_SPEC §6.2. A public key is not a secret; nothing here is
 * encrypted. `credentialId` and `publicKey` are base64url strings.
 */
const passkeySchema = new mongoose.Schema({
  userId:       { type: String, required: true, index: true },
  credentialId: { type: String, required: true, unique: true },
  publicKey:    { type: String, required: true },
  signCount:    { type: Number, default: 0 },
  transports:   { type: [String], default: [] },
  deviceName:   { type: String, default: 'Passkey', trim: true, maxlength: 60 },
  lastUsedAt:   { type: Date, default: null },
}, { timestamps: { createdAt: 'createdAt', updatedAt: false } });

export const Passkey = userGeekConn.models.Passkey || userGeekConn.model('Passkey', passkeySchema);
export default Passkey;
