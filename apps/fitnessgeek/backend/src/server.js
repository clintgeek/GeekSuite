import mongoose from 'mongoose';
import { installShutdownHooks } from '@geeksuite/logger';
import connectDB from './config/database.js';
import redisClient from './config/redis.js';
import logger from './config/logger.js';
// Imported before ./app.js only for readability — app.js runs dotenv.config()
// at import time, so process.env is populated by the time start() runs.
import { assertKeyVaultSecret } from './config/keyVault.js';
import { installCrashHandlers } from './lib/crashHandlers.js';
import { warnIfInfluxHasNoOwner } from './lib/influxOwner.js';
import app from './app.js';
import { startBodyCompFolderImport } from './services/bodyCompFolderImportService.js';
import { startGoogleHealthSync } from './services/googleHealthService.js';

const PORT = process.env.PORT || 3001;

// Boot sequence
async function start() {
  installCrashHandlers(logger);

  // Refuse to boot without the key that decrypts the Garmin password.
  // Garmin is a core feature here, so a missing key is a broken app, not a
  // degraded one — see src/config/keyVault.js for the reasoning.
  assertKeyVaultSecret(logger);
  warnIfInfluxHasNoOwner(logger);

  // Connect to MongoDB — fail fast on error
  try {
    await connectDB();
  } catch (err) {
    logger.error({ err }, 'MongoDB connection failed — aborting boot');
    process.exit(1);
  }

  // Connect to Redis (non-blocking — app continues if Redis fails). The
  // status line waits for the attempt to settle: it used to be logged at
  // `listen` time, before the connection had a chance to finish, so every
  // boot announced "Redis caching: disabled" one line before "Redis client
  // connected and ready" (REVIEW_2026-10 §2).
  redisClient.connect()
    .then(() => {
      logger.info(`Redis caching: ${ redisClient.isReady() ? 'enabled' : 'disabled' }`);
    })
    .catch(err => {
      logger.warn({ err: err.message }, 'Redis connection failed — caching disabled');
    });

  // Arboleaf exports dropped into Nextcloud — DOCS/BODY_COMPOSITION_INTAKE.md
  // §11. After Mongo, because the boot scan writes; off unless configured.
  const folderImport = startBodyCompFolderImport();

  // Google Health -> HealthDaily every 30 min. A no-op without
  // GOOGLE_HEALTH_CLIENT_ID/SECRET, so merging this changes nothing until set.
  const googleHealthSync = startGoogleHealthSync();

  const server = app.listen(PORT, '0.0.0.0', () => {
    logger.info(`FitnessGeek API server running on port ${ PORT }`);
    logger.info(`Health check available at http://localhost:${ PORT }/health`);
    logger.info(`Environment: ${ process.env.NODE_ENV || 'development' }`);
  });

  // Graceful shutdown: close the server, then each cleanup step on its own so
  // one failure never skips the next.
  installShutdownHooks(logger, server, {
    onClose: async () => {
      try {
        await folderImport.stop();
      } catch (err) {
        logger.error({ err }, 'Error stopping the body-comp folder import');
      }
      try {
        await googleHealthSync.stop();
      } catch (err) {
        logger.error({ err }, 'Error stopping the Google Health sync');
      }
      try {
        await mongoose.disconnect();
      } catch (err) {
        logger.error({ err }, 'Error disconnecting mongoose');
      }
      try {
        await redisClient.disconnect();
      } catch (err) {
        logger.error({ err }, 'Error closing Redis client');
      }
    },
  });
}

start();

export default app;
