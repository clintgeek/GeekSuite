/**
 * A describe always ends: after DESCRIBE_TIMEOUT_MS, or when the person taps
 * Cancel. The deadline is the call's own, not only the XHR's: the auth layer
 * can hold a request (a token refresh) where the XHR timer never starts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const post = vi.fn();
vi.mock('../restClient.js', () => ({ restClient: { post: (...a) => post(...a) } }));
vi.mock('../apiService.js', () => ({ apiService: {} }));

const { foodService, DESCRIBE_TIMEOUT_MS } = await import('../foodService.js');

const send = (extra = {}) => foodService.describe('two eggs', { date: '2026-10-16', hour: 8, idempotencyKey: 'key-12345678', ...extra });
/** A request that never answers, whatever it is told. */
const hang = () => new Promise(() => {});

beforeEach(() => { vi.useFakeTimers(); post.mockReset(); });
afterEach(() => vi.useRealTimers());

describe('foodService.describe deadline', () => {
  it('gives up after 30 s, says it timed out, and aborts the request', async () => {
    post.mockImplementation(hang);
    const outcome = send().catch((e) => e);
    await vi.advanceTimersByTimeAsync(DESCRIBE_TIMEOUT_MS - 1);
    expect(post.mock.calls[0][2].signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toMatchObject({ name: 'TimeoutError' });
    expect(post.mock.calls[0][2].signal.aborted).toBe(true);
    expect(DESCRIBE_TIMEOUT_MS).toBe(30000);
    expect(post.mock.calls[0][2].timeout).toBe(DESCRIBE_TIMEOUT_MS);
  });

  it('Cancel ends it at once and aborts the request', async () => {
    post.mockImplementation(hang);
    const controller = new AbortController();
    const outcome = send({ signal: controller.signal }).catch((e) => e);
    controller.abort();
    expect(await outcome).toMatchObject({ name: 'CanceledError' });
    expect(post.mock.calls[0][2].signal.aborted).toBe(true);
  });

  it('an answer in time is returned, and leaves no timer behind', async () => {
    post.mockResolvedValue({ data: { data: { logged: [] } } });
    await expect(send()).resolves.toEqual({ logged: [] });
    expect(vi.getTimerCount()).toBe(0);
  });
});
