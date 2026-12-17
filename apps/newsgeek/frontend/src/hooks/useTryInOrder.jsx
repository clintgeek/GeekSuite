import { useEffect, useSyncExternalStore } from 'react';
import { useQuery } from '@apollo/client';
import { newsApi } from '../bootstrapUser';
import { GET_NEWS_PUBLISHER_PREFS } from '../graphql/queries';
import { setTryInOrderRegistry, subscribeTryInOrder, tryInOrderVersion } from '../utils/tryInOrder';

/** Re-render when the paywalled-publisher registry changes. */
export const useTryInOrderVersion = () => useSyncExternalStore(subscribeTryInOrder, tryInOrderVersion);

/**
 * Fills the registry once, at the app root: the paywalled-publisher list
 * (GET /api/probe/domains) and the reader's own subscriptions. If either
 * fails, stories simply open as they always did.
 */
export default function TryInOrderLoader() {
  const prefs = useQuery(GET_NEWS_PUBLISHER_PREFS, { fetchPolicy: 'cache-and-network' });
  useEffect(() => {
    let live = true;
    newsApi
      .get('/probe/domains')
      .then((res) => live && Array.isArray(res.data?.domains) && setTryInOrderRegistry({ domains: res.data.domains }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const p = prefs.data?.newsPrefs;
  useEffect(() => {
    if (p) setTryInOrderRegistry({ subscribedDomains: p.subscribedDomains ?? [], subscribedSourceIds: p.subscribedSourceIds ?? [] });
  }, [p]);
  return null;
}
