import { createApolloClient } from '@geeksuite/api-client';

/**
 * The Apollo client for todogeek.
 *
 * The task list is fetched `no-cache` by `context/TaskContext.jsx` and held in
 * React state (it expands recurring occurrences into synthetic
 * `virtual_<master>_<epoch>` rows that are not stable entities, so it is not
 * normalised). Task mutations therefore patch that state themselves; there are
 * no cache `update` functions because no screen reads task, collection, habit
 * or tag entries from the Apollo cache.
 *
 * What the cache does hold: the Today manual order (`hooks/useDailyOrder.js`,
 * which writes its own root field after a save) and the push VAPID key
 * (`hooks/usePushReminders.js`, cache-first).
 *
 * The client itself is the suite-standard one (auth link, 401 → logout,
 * `InMemoryCache`); todogeek adds no type policies.
 */
export const apolloClient = createApolloClient('todogeek');
