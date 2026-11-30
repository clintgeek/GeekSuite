import { useEffect, useState } from 'react';
import { useReachable } from '@geeksuite/offline/react';

/**
 * Can the server be reached, as far as this page knows?
 *
 * `navigator.onLine` (kept current by the online/offline events) AND the
 * suite's reachability signal, which the shared Apollo client feeds from
 * every request's outcome. `navigator.onLine` alone stays true when the home
 * server is off or restarting, so the editor used to say nothing was wrong
 * while every save failed (DOCS/OFFLINE_PLAN.md A1/A2, 2026-11-30). False
 * only once a request has actually failed to get through; unknown counts as
 * online.
 */
export default function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const reachable = useReachable();
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online && reachable !== false;
}
