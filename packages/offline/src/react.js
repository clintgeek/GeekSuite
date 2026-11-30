/** React bindings, kept out of the core so it can be tested without React. */
import { useSyncExternalStore } from 'react';
import { reachability as shared } from './reachability.js';

/**
 * Is the server answering? true, false, or null before the first request
 * finishes. Re-renders when it changes.
 */
export function useReachable(source = shared) {
  return useSyncExternalStore(source.subscribe, source.get, () => null);
}
