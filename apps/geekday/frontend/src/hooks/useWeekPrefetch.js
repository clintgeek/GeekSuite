import { useEffect } from 'react';
import { useApolloClient } from '@apollo/client';
import { currentSavedCopy } from '../offline/savedCopy.js';
import { prefetchWeek } from '../offline/prefetchWeek.js';

/** Long enough that the page on screen has finished its own reads first. */
export const PREFETCH_DELAY_MS = 4000;

/**
 * Once the day on screen has loaded from the server (`ready`), quietly keep
 * the rest of this week on the device (offline/prefetchWeek.js). Runs again
 * when the day changes; each pass skips what the device already has.
 */
export function useWeekPrefetch(today, onScreen, ready) {
  const client = useApolloClient();
  useEffect(() => {
    if (!ready) return undefined;
    const copy = currentSavedCopy();
    if (!copy) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      prefetchWeek({ client, copy, today, skip: onScreen, cancelled: () => cancelled });
    }, PREFETCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, today, onScreen, ready]);
}
