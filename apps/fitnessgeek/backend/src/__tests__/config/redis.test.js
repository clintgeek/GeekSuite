// Redis is optional, so it must never cost the app anything while it is away:
// keep trying to get it back, answer "not ready" at once, and never queue.
const mod = (p) => new URL(p, import.meta.url).pathname;
import { describe, test, expect, jest, beforeEach } from '@jest/globals';
import { EventEmitter } from 'node:events';

let options;
let client;
jest.unstable_mockModule(mod('../../config/logger.js'), () => ({
  __esModule: true, default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.unstable_mockModule('redis', () => ({
  createClient: (opts) => {
    options = opts;
    client = Object.assign(new EventEmitter(), {
      isReady: false,
      isOpen: false,
      connect: jest.fn(async () => { client.isOpen = true; client.isReady = true; client.emit('ready'); }),
      quit: jest.fn(async () => {}),
      disconnect: jest.fn(async () => {}),
    });
    return client;
  },
}));
const { default: redis } = await import('../../config/redis.js');

beforeEach(async () => { redis.client = null; await redis.connect(); });

test('never gives up reconnecting, and waits 30 seconds at most', () => {
  const { reconnectStrategy } = options.socket;
  const waits = [0, 1, 5, 10, 11, 100, 100000].map(reconnectStrategy);
  waits.forEach((ms) => { expect(typeof ms).toBe('number'); expect(ms).toBeGreaterThan(0); expect(ms).toBeLessThanOrEqual(30000); });
  expect(waits[0]).toBeLessThan(1000);
  expect(waits.at(-1)).toBe(30000);
});

test('commands fail fast instead of queueing while disconnected', () => {
  expect(options.disableOfflineQueue).toBe(true);
});

test('a dropped connection is not "ready", and is again once it is back', () => {
  expect(redis.isReady()).toBe(true);
  client.isReady = false; // node-redis says only 'reconnecting' here, never 'end'
  client.emit('reconnecting');
  expect(redis.isReady()).toBe(false);
  client.isReady = true;
  expect(redis.isReady()).toBe(true);
});

describe('disconnect', () => {
  test('says goodbye on a live connection', async () => {
    await redis.disconnect();
    expect(client.quit).toHaveBeenCalledTimes(1);
  });
  test('does not wait for a goodbye nobody will answer', async () => {
    client.isReady = false;
    await redis.disconnect();
    expect(client.quit).not.toHaveBeenCalled();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });
  test('does nothing when there is nothing open', async () => {
    client.isReady = false;
    client.isOpen = false;
    await redis.disconnect();
    expect(client.disconnect).not.toHaveBeenCalled();
  });
});
