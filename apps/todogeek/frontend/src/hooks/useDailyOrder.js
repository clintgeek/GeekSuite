/**
 * useDailyOrder — Today's saved manual order for one LOCAL day, and saving it
 * (DOCS/SORTING_RULES.md § "Manual order (Today)").
 *
 * `dateKey` is the page's "today" (`dayKey(pen.now)`), so a tab left open
 * overnight reads the new day's order — none, so it starts fresh by the rule —
 * as soon as PenContext moves `now` on (midnight, or the tab coming back).
 *
 * Saving is optimistic: `ids` changes at once and the list moves with it. If
 * the gateway refuses, the list goes back to what it was and a plain toast
 * says so. Only the latest save may roll back — an older one failing after a
 * newer one went through must not undo the newer one.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@apollo/client';
import { useToast } from '@geeksuite/ui';
import { GET_DAILY_TASK_ORDER } from '../graphql/queries';
import { SAVE_DAILY_TASK_ORDER } from '../graphql/mutations';
import { currentSavedCopy, savedOrderKey } from '../offline/savedCopy.js';
import { isQueueable, useChangeQueue } from '../context/TaskContext.jsx';

export const SAVE_FAILED = "Couldn't save the new order. Try again.";
const NONE = [];

export default function useDailyOrder(dateKey) {
  const { notify } = useToast();
  const { data, loading } = useQuery(GET_DAILY_TASK_ORDER, {
    variables: { dateKey },
    skip: !dateKey,
    fetchPolicy: 'cache-and-network',
  });
  const [mutate] = useMutation(SAVE_DAILY_TASK_ORDER);
  const { mustQueue, queueOrder } = useChangeQueue();
  // The optimistic list, for the day it was made on.
  const [local, setLocal] = useState(null);
  const seq = useRef(0);

  // The order as the server last gave it, kept on the device so Today opens
  // in the same order when the server can't be reached (OFFLINE_PLAN A3).
  const [saved, setSaved] = useState(null);
  const answered = data?.dailyTaskOrder;
  useEffect(() => {
    const copy = currentSavedCopy();
    if (!copy || !dateKey) return undefined;
    if (answered) {
      copy.put(savedOrderKey(dateKey), answered);
      return undefined;
    }
    let cancelled = false;
    copy.get(savedOrderKey(dateKey)).then((kept) => {
      if (!cancelled && Array.isArray(kept?.value)) setSaved({ dateKey, ids: kept.value });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [dateKey, answered]);

  const server = answered ?? (saved && saved.dateKey === dateKey ? saved.ids : NONE);
  const ids = local && local.dateKey === dateKey ? local.ids : server;
  const idsRef = useRef(ids);
  idsRef.current = ids;

  // A new day drops the old day's optimistic list.
  useEffect(() => { setLocal((cur) => (cur && cur.dateKey !== dateKey ? null : cur)); }, [dateKey]);

  const save = useCallback(async (nextIds) => {
    if (!dateKey) return false;
    const mine = ++seq.current;
    const previous = idsRef.current;
    setLocal({ dateKey, ids: nextIds });
    // The server can't be reached: the order stays as dragged, is kept on
    // the device (so a reload shows it), and is sent in its turn.
    const queueIt = async () => {
      if (!queueOrder || !(await queueOrder(dateKey, nextIds))) return false;
      currentSavedCopy()?.put(savedOrderKey(dateKey), nextIds);
      return true;
    };
    if (mustQueue?.() && await queueIt()) return true;
    try {
      await mutate({
        variables: { dateKey, orderedTaskIds: nextIds },
        update(cache) {
          cache.writeQuery({ query: GET_DAILY_TASK_ORDER, variables: { dateKey }, data: { dailyTaskOrder: nextIds } });
        },
      });
      return true;
    } catch (err) {
      if (isQueueable(err) && await queueIt()) return true;
      if (mine === seq.current) {
        setLocal({ dateKey, ids: previous });
        notify(SAVE_FAILED, { tone: 'error' });
      }
      return false;
    }
  }, [dateKey, mutate, notify, mustQueue, queueOrder]);

  return { ids, loaded: !loading || Boolean(data), save };
}
