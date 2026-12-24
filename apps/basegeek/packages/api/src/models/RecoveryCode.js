import mongoose from 'mongoose';
import { userGeekConn } from './user.js';

/**
 * One single-use recovery code (PASSKEY_GATE_SPEC §7), stored only as a
 * bcrypt hash. `usedAt` is set atomically on use, so two requests can't both
 * spend one code. A regenerated set replaces the whole previous set.
 */
const recoveryCodeSchema = new mongoose.Schema({
  userId:   { type: String, required: true, index: true },
  codeHash: { type: String, required: true },
  usedAt:   { type: Date, default: null },
}, { timestamps: { createdAt: 'createdAt', updatedAt: false } });

export const RecoveryCode = userGeekConn.models.RecoveryCode || userGeekConn.model('RecoveryCode', recoveryCodeSchema);
export default RecoveryCode;
