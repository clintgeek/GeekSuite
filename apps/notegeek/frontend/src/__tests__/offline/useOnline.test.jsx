/**
 * "Online" means the server can be reached, not that the device has a
 * network: navigator.onLine stays true while the home server is down.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import useOnline from '../../hooks/useOnline';

afterEach(() => act(() => globalThis.reportReachability(true)));

describe('useOnline', () => {
  it('a request that could not get through means not online, though the device has a network', () => {
    const { result } = renderHook(() => useOnline());
    expect(navigator.onLine).toBe(true);
    expect(result.current).toBe(true);
    act(() => globalThis.reportReachability(false));
    expect(result.current).toBe(false);
    act(() => globalThis.reportReachability(true));
    expect(result.current).toBe(true);
  });

  it('the browser going offline still counts', () => {
    const { result } = renderHook(() => useOnline());
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(result.current).toBe(false);
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(result.current).toBe(true);
  });
});
