import { useContext } from 'react';
import { getApolloContext, useMutation } from '@apollo/client';
import { ACTION_TIMEOUT_MS, runOrQueue } from '../offline/noteActions.js';
import { getDeviceLibrary } from '../offline/deviceLibrary.js';
import { SET_NOTE_PINNED } from '../graphql/pinNote';
import { onNotePinned } from '../graphql/cacheUpdates';

/**
 * Pin or unpin a note.
 *
 * `setPinned(id, pinned)` fires the mutation and returns its promise. An
 * optimistic response flips the badge instantly; `onNotePinned` then evicts
 * cached `notes` lists so their order catches up to the server (pinned
 * notes sort first) on next read.
 *
 * This hook owns the network call and cache consequence ONLY — it renders
 * nothing. The pin control itself (button/badge in the row and editor
 * chrome) is built by whoever owns those components; wire this hook in
 * there rather than duplicating the mutation.
 */
export function usePinNote() {
  const [mutate, { loading, error }] = useMutation(SET_NOTE_PINNED, {
    update: onNotePinned,
  });

  // Tolerant of a screen drawn without a provider (tests): the queue keeps the client it was given at sign-in.
  const client = useContext(getApolloContext())?.client || null;

  /**
   * With the server unreachable the pin shows at once, waits on the device
   * and is sent later (offline/noteActions.js); the newest pin or unpin of a
   * note replaces one still waiting. Rejects only when the server refuses.
   */
  const setPinned = async (id, pinned) => {
    const at = pinned ? new Date().toISOString() : null;
    const result = await runOrQueue(client, {
      send: () => mutate({
        variables: { id, pinned },
        optimisticResponse: { setNotePinned: { __typename: 'Note', id, pinned, pinnedAt: at } },
        // A limit: a server that hangs must end in "waiting on this device", not a disabled button.
        context: { timeoutMs: ACTION_TIMEOUT_MS },
      }),
      entry: {
        op: 'setNotePinned', vars: { id, pinned }, mergeKey: `pin:${id}`,
        label: getDeviceLibrary()?.rows?.find((row) => row.id === id)?.title || null,
        local: { at },
      },
    });
    if (result.queued) {
      // The optimistic layer went with the failed request: say it in the cache.
      try {
        client?.cache.modify({
          id: client.cache.identify({ __typename: 'Note', id }),
          fields: { pinned: () => pinned, pinnedAt: () => at },
        });
      } catch { /* no cache entry: the device library carries it */ }
    }
    return result;
  };

  return [setPinned, { loading, error }];
}

export default usePinNote;
