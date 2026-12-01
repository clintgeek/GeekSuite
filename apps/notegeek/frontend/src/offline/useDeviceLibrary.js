import { useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { getApolloContext } from '@apollo/client';
import { GET_NOTE_BY_ID } from '../graphql/queries';
import { getDeviceLibrary, subscribeDeviceLibrary } from './deviceLibrary.js';
import { noteKey, rememberOpened } from './noteLibrary.js';
import { currentSavedCopy } from './savedCopy.js';
import { waitingPinFor } from './noteActions.js';

/** The library kept on this device (`{ rows, tags, kept, readAt }`), or null. */
export function useDeviceLibrary() {
  return useSyncExternalStore(subscribeDeviceLibrary, getDeviceLibrary, () => null);
}

/**
 * Before a note's page asks for it: if Apollo does not have the whole note,
 * put the device's copy into the cache, so the page opens from it at once
 * and still has it when the request fails (DOCS/OFFLINE_PLAN.md A5).
 *
 * Returns true once that has been tried for `id`; the page holds its query
 * until then (a few milliseconds). True at once when there is no device
 * store, no Apollo client, or nothing to open.
 */
export function useDeviceNote(id) {
  const client = useContext(getApolloContext())?.client || null;
  const copy = currentSavedCopy();
  const wanted = Boolean(client && copy && id && id !== 'new' && id !== 'undefined');
  const [readyFor, setReadyFor] = useState(null);

  useEffect(() => {
    if (!wanted) return undefined;
    let cancelled = false;
    const done = () => { if (!cancelled) setReadyFor(id); };
    let cached = null;
    try {
      cached = client.readQuery({ query: GET_NOTE_BY_ID, variables: { id } });
    } catch {
      cached = null;
    }
    rememberOpened(copy, id).catch(() => {});
    if (cached?.note) {
      done();
      return undefined;
    }
    copy.get(noteKey(id)).then((kept) => {
      if (cancelled) return;
      if (kept?.value?.id === id) {
        try {
          // With a pin still waiting to be sent applied: the note's own menu
          // said "Pin" after a reload while the list showed it pinned.
          client.writeQuery({ query: GET_NOTE_BY_ID, variables: { id }, data: { note: { ...kept.value, ...(waitingPinFor(id) || {}) } } });
        } catch {
          // A copy the cache will not take is the same as no copy.
        }
      }
      done();
    }).catch(done);
    return () => { cancelled = true; };
  }, [wanted, client, copy, id]);

  return !wanted || readyFor === id;
}
