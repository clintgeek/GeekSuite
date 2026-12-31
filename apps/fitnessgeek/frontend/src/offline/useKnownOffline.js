import { useSyncExternalStore } from 'react';
import { knownOffline, reach } from './unreachable.js';

const subscribe = (listener) => {
  const off = reach.subscribe(listener);
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    off();
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
};

/** No signal, or a signal that doesn't get to FitnessGeek: what is logged now will wait. */
export const useKnownOffline = () => useSyncExternalStore(subscribe, knownOffline, () => false);
