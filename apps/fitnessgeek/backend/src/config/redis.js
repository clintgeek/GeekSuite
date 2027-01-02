/**
 * Redis Client Configuration
 * 
 * Provides a singleton Redis client for caching throughout the application.
 */

import { createClient } from 'redis';
import logger from './logger.js';

const MAX_RECONNECT_WAIT_MS = 30000;

class RedisClient {
  constructor() {
    this.client = null;
  }

  async connect() {
    if (this.isReady()) {
      return this.client;
    }

    try {
      const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
      
      this.client = createClient({
        url: redisUrl,
        // While Redis is away a command fails at once instead of waiting in a
        // queue: every caller treats the cache as optional.
        disableOfflineQueue: true,
        socket: {
          // Never give up: a Redis restart longer than a few seconds used to
          // leave caching off until the next deploy.
          reconnectStrategy: (retries) => Math.min(100 * 2 ** retries, MAX_RECONNECT_WAIT_MS)
        }
      });

      this.client.on('error', (err) => {
        logger.error({ error: err.message }, 'Redis Client Error');
      });

      this.client.on('connect', () => {
        logger.info('Redis client connecting...');
      });

      this.client.on('ready', () => {
        logger.info('Redis client connected and ready');
      });

      this.client.on('reconnecting', () => {
        logger.warn('Redis client reconnecting...');
      });

      this.client.on('end', () => {
        logger.info('Redis client disconnected');
      });

      await this.client.connect();
      return this.client;

    } catch (error) {
      logger.error({ error: error.message }, 'Failed to connect to Redis');
      // Don't throw - allow app to continue without cache
      return null;
    }
  }

  getClient() {
    return this.client;
  }

  isReady() {
    // The client's own answer: it turns false the moment the socket drops.
    return Boolean(this.client?.isReady);
  }

  async disconnect() {
    if (this.client?.isReady) {
      await this.client.quit();
    } else if (this.client?.isOpen) {
      // Mid-reconnect: QUIT would wait for a reply that never comes.
      await this.client.disconnect();
    }
  }
}

// Export singleton instance
const redisClient = new RedisClient();
export default redisClient;
