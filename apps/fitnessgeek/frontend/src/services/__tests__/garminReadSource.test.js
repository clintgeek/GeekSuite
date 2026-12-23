/**
 * Where Today's and Activity's Garmin reads go (Gemmy #3140 finding 1).
 *
 * The gateway's garminDaily / garminSleep resolvers call Garmin directly, so
 * the garmin|google switch (fitnessgeek backend, healthSourceService) only
 * reaches the screens if a Google account's reads go to the backend's REST
 * routes. A Garmin account's reads must stay on the gateway, untouched.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const query = vi.fn();
vi.mock('@geeksuite/api-client', () => ({
  createApolloClient: () => ({ query, mutate: vi.fn() }),
}));
vi.mock('../restClient.js', () => ({
  restClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock('../googleHealthClient.js', () => ({
  googleHealthClient: { status: vi.fn() },
}));

const { restClient } = await import('../restClient.js');
const { googleHealthClient } = await import('../googleHealthClient.js');
const { forgetSource } = await import('../healthSource.js');
const { fitnessGeekService } = await import('../fitnessGeekService.js');

const status = (over) => ({ configured: true, connected: true, status: 'connected', source: 'garmin', ...over });

describe('Garmin daily/sleep reads follow the account source', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    forgetSource();
    query.mockResolvedValue({ data: { garminDaily: { date: '2026-12-20', steps: 1111 } } });
    restClient.get.mockResolvedValue({ data: { success: true, data: { date: '2026-12-20', steps: 2222, source: 'google' } } });
  });

  it('on google: daily goes to the backend REST seam, never the gateway', async () => {
    googleHealthClient.status.mockResolvedValue(status({ source: 'google' }));
    const d = await fitnessGeekService.getGarminDaily('2026-12-20');
    expect(restClient.get).toHaveBeenCalledWith('/fitness/garmin/daily/2026-12-20');
    expect(query).not.toHaveBeenCalled();
    expect(d).toMatchObject({ steps: 2222, source: 'google' });
  });

  it('on google: sleep goes to the backend REST seam too', async () => {
    googleHealthClient.status.mockResolvedValue(status({ source: 'google' }));
    restClient.get.mockResolvedValue({ data: { success: true, data: { totalSleepMinutes: 400 } } });
    const s = await fitnessGeekService.getGarminSleep('2026-12-20');
    expect(restClient.get).toHaveBeenCalledWith('/fitness/garmin/sleep/2026-12-20');
    expect(query).not.toHaveBeenCalled();
    expect(s).toEqual({ totalSleepMinutes: 400 });
  });

  it('on garmin: the gateway path, exactly as before', async () => {
    googleHealthClient.status.mockResolvedValue(status());
    const d = await fitnessGeekService.getGarminDaily('2026-12-20');
    expect(query).toHaveBeenCalledTimes(1);
    expect(restClient.get).not.toHaveBeenCalled();
    expect(d).toMatchObject({ steps: 1111 });
  });

  it('a failed status read, or a server without Google configured, means garmin', async () => {
    googleHealthClient.status.mockRejectedValue(new Error('down'));
    await fitnessGeekService.getGarminDaily('2026-12-20');
    forgetSource();
    googleHealthClient.status.mockResolvedValue(status({ configured: false, source: 'google' }));
    await fitnessGeekService.getGarminDaily('2026-12-20');
    expect(restClient.get).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('one status read serves the screens for a minute; forgetSource asks again', async () => {
    googleHealthClient.status.mockResolvedValue(status({ source: 'google' }));
    await fitnessGeekService.getGarminDaily('2026-12-20');
    await fitnessGeekService.getGarminSleep('2026-12-20');
    expect(googleHealthClient.status).toHaveBeenCalledTimes(1);
    forgetSource();
    googleHealthClient.status.mockResolvedValue(status());
    await fitnessGeekService.getGarminDaily('2026-12-20');
    expect(googleHealthClient.status).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('a status read that hangs falls back to garmin after 3 s, not forever', async () => {
    vi.useFakeTimers();
    try {
      googleHealthClient.status.mockReturnValue(new Promise(() => {}));
      const read = fitnessGeekService.getGarminDaily('2026-12-20');
      await vi.advanceTimersByTimeAsync(3000);
      await expect(read).resolves.toMatchObject({ steps: 1111 });
      expect(restClient.get).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

