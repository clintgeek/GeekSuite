/**
 * useQuickLog — log today's harvest in one tap (overnight pass 2026-11-29).
 *
 * The core job of this app is "record today's eggs", done standing in a run
 * with one hand free. The harvest sheet made it three taps (FAB → count →
 * Log). Home's Today line now shows the counts themselves; a tap on one IS
 * the log, and the toast that confirms it carries Undo.
 *
 * Everything the sheet would have prefilled is decided the same way here:
 *   - the pen: `defaultPen` (last pen logged on this device, or the only pen);
 *   - the counts: `usualCounts` around the usual count at that pen, from the
 *     same 14-day read Home already makes (answered from Apollo's cache);
 *   - the days covered: days since the last harvest at that pen, from the
 *     same `lastEggProduction` read the sheet makes. Until that read has
 *     answered, `ready` is false and the counts stay disabled, so a tap can
 *     never log "1 day" for a pen that was last collected three days ago.
 *
 * Undo deletes the record it just made (`deleteFlockEntity`, a soft delete on
 * the gateway). It is the undo of a create, so no restore is needed.
 */
import { useCallback } from 'react';
import { useMutation, useQuery } from '@apollo/client';
import { Button } from '@mui/material';
import { localDateString, startOfLocalDay } from '@geeksuite/utils';
import { useToast } from '@geeksuite/ui';
import { GET_EGG_PRODUCTIONS, GET_LAST_EGG_PRODUCTION } from '../graphql/queries';
import { DELETE_ENTITY, RECORD_EGG_PRODUCTION } from '../graphql/mutations';
import { rollingWindow } from './useHomeData';
import { daysSinceHarvest, rememberPen, usualCounts } from '../utils/harvestDefaults';

const REFETCH = ['GetEggProductions', 'GetLastEggProduction'];

export const eggsText = (n) => `${n} egg${n !== 1 ? 's' : ''}`;

export default function useQuickLog({ locationId = '', penName = null } = {}) {
  const { notify, dismiss } = useToast();
  const { todayStr, rollingStartStr } = rollingWindow();

  const { data: recentData } = useQuery(GET_EGG_PRODUCTIONS, {
    variables: { startDate: rollingStartStr, endDate: todayStr },
  });
  const { data: lastData, loading: lastLoading, error: lastError } = useQuery(GET_LAST_EGG_PRODUCTION, {
    variables: { locationId },
    skip: !locationId,
    fetchPolicy: 'cache-and-network',
  });

  const last = locationId ? lastData?.lastEggProduction ?? null : null;
  const days = daysSinceHarvest(last?.date, startOfLocalDay());
  const { counts, usual } = usualCounts(recentData?.eggProductions || [], locationId);
  // Days covered must be known before a tap can log. A failed read is not
  // "known": the counts stay off and the sheet (which shows its own state)
  // is still one tap away.
  const ready = !locationId || (!lastLoading && !lastError && lastData !== undefined);

  const [recordEggProduction, { loading: saving }] = useMutation(RECORD_EGG_PRODUCTION, {
    refetchQueries: REFETCH,
    awaitRefetchQueries: true,
  });
  const [deleteEntity] = useMutation(DELETE_ENTITY, { refetchQueries: REFETCH, awaitRefetchQueries: true });

  const undo = useCallback(async (id, toastId, count) => {
    dismiss(toastId);
    try {
      const res = await deleteEntity({ variables: { type: 'eggproduction', id } });
      if (res?.errors?.length) throw res.errors[0];
      notify(`Removed the ${eggsText(count)}`, { tone: 'info' });
    } catch (err) {
      notify(err?.message || "Couldn't undo that harvest", { tone: 'error' });
    }
  }, [deleteEntity, dismiss, notify]);

  /** Log `count` eggs for today. Resolves true when it landed. */
  const log = useCallback(async (count) => {
    if (!ready || saving || !(count > 0)) return false;
    try {
      const res = await recordEggProduction({
        variables: {
          date: localDateString(new Date()),
          eggsCount: count,
          daysObserved: days,
          ...(locationId ? { locationId } : {}),
        },
      });
      if (res?.errors?.length) throw res.errors[0];
      rememberPen(locationId);
      const id = res?.data?.recordEggProduction?.id;
      const where = penName ? ` · ${penName}` : '';
      const over = days > 1 ? ` (${days} days)` : '';
      let toastId = null;
      toastId = notify(`Logged ${eggsText(count)}${over}${where}`, {
        tone: 'success',
        action: id ? (
          <Button color="inherit" size="small" sx={{ minHeight: 44, fontWeight: 600 }}
            onClick={() => undo(id, toastId, count)}>
            Undo
          </Button>
        ) : undefined,
      });
      return true;
    } catch (err) {
      notify(err?.message || "Couldn't log the eggs", { tone: 'error' });
      return false;
    }
  }, [ready, saving, recordEggProduction, days, locationId, penName, notify, undo]);

  return { counts, usual, days, last, ready, saving, log };
}
