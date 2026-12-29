import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Typography } from '@mui/material';
import { useToast } from '@geeksuite/ui';
import CheckIcon from '@mui/icons-material/Check';
import medsService from '../../services/medsService.js';
import PremiumDialog from '../primitives/PremiumDialog.jsx';
import { dayRange, shortDay, weekdayDay } from '../../utils/dates.js';
import { daysUpTo, doseHistory, HISTORY_DAYS, historySummary, medIdOf, medName, WEEKDAYS, weekdayIndex } from '../../utils/medSchedule.js';
import { doseHistoryCsv, EXPORT_DAYS, saveCsv } from '../../utils/medExport.js';

const STATE_WORDS = {
  taken: 'Taken',
  some: 'Some of the doses',
  missed: 'Not ticked',
  waiting: 'Today, not done yet',
  not_due: 'Not due',
};

const hiddenText = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' };

/** One day's mark: a filled tick, a part count, an empty ring, or a dash. */
function Mark({ state, taken, total }) {
  if (state === 'before') return <Box sx={{ height: 30 }} />;
  if (state === 'not_due') {
    return <Box sx={{ height: 30, display: 'grid', placeItems: 'center', color: 'text.secondary' }}>–</Box>;
  }
  const done = state === 'taken';
  return (
    <Box
      sx={{
        width: 30,
        height: 30,
        borderRadius: '50%',
        display: 'grid',
        placeItems: 'center',
        fontSize: '0.75rem',
        fontWeight: 700,
        bgcolor: done ? 'primary.main' : 'transparent',
        color: done ? 'primary.contrastText' : 'text.primary',
        border: '2px solid',
        borderStyle: state === 'waiting' ? 'dashed' : 'solid',
        borderColor: done || state === 'some' ? 'primary.main' : 'text.secondary',
      }}
    >
      {done && <CheckIcon sx={{ fontSize: 20 }} />}
      {(state === 'some' || state === 'waiting') && taken > 0 && `${taken}/${total}`}
    </Box>
  );
}

/**
 * The last 30 days of one medication: a line in words, then a calendar.
 * A dose log that could not be read says so and draws no calendar: a month of
 * empty rings would read as a month of missed doses.
 */
export default function MedHistoryDialog({ open, med, today, onClose }) {
  const { notify } = useToast();
  const [logs, setLogs] = useState(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const medId = medIdOf(med);

  useEffect(() => {
    if (!open || !medId) return undefined;
    let cancelled = false;
    setLogs(null);
    setFailed(false);
    medsService.getLogsRange(daysUpTo(today, HISTORY_DAYS)[0], today, medId)
      .then((rows) => { if (!cancelled) setLogs(rows); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [open, medId, today, attempt]);

  const saveHistory = useCallback(async () => {
    setSaving(true);
    try {
      const rows = await medsService.getLogsRange(daysUpTo(today, EXPORT_DAYS)[0], today, medId);
      const file = medName(med).toLowerCase().replace(/[^a-z0-9]+/g, '-');
      saveCsv(doseHistoryCsv([med], rows, today), `dose-history-${file}-${today}.csv`);
    } catch (_) {
      notify('Couldn’t read the dose history, so nothing was saved. Try again.', { tone: 'error' });
    } finally {
      setSaving(false);
    }
  }, [med, medId, today, notify]);

  const history = med && logs ? doseHistory(med, logs, today) : null;
  const shown = history ? Object.keys(STATE_WORDS).filter((s) => history.some((d) => d.state === s)) : [];
  const some = history?.find((d) => d.state === 'some');

  return (
    <PremiumDialog open={open} onClose={onClose} title={medName(med)} maxWidth="xs">
      {failed && (
        <Alert
          severity="warning"
          data-testid="med-history-failed"
          action={<Button color="inherit" onClick={() => setAttempt((n) => n + 1)} sx={{ minHeight: 44, fontWeight: 700 }}>Try again</Button>}
        >
          Couldn’t check the last {HISTORY_DAYS} days, so this can’t say what was taken.
        </Alert>
      )}
      {!failed && !history && <Typography role="status" sx={{ color: 'text.secondary', fontSize: '1rem' }}>Checking the last {HISTORY_DAYS} days…</Typography>}
      {history && (
        <>
          <Typography data-testid="med-history-summary" sx={{ fontSize: '1.125rem', fontWeight: 700, lineHeight: 1.35 }}>
            {historySummary(history)}
          </Typography>
          <Typography sx={{ fontSize: '0.9375rem', color: 'text.secondary', mt: 1, mb: 4 }}>
            {dayRange(history[0].day, today, today)}
            {med.stopped_on ? `. Stopped ${shortDay(med.stopped_on, today)}.` : ''}
          </Typography>
          <Box aria-hidden sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', textAlign: 'center', mb: 1 }}>
            {WEEKDAYS.map((d) => (
              <Typography key={d.value} sx={{ fontSize: '0.75rem', fontWeight: 600, color: 'text.secondary' }}>{d.short}</Typography>
            ))}
          </Box>
          <Box component="ul" data-testid="med-history-days" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', rowGap: 2 }}>
            {history.map((d, i) => (
              <Box
                component="li"
                key={d.day}
                sx={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.5, ...(i === 0 ? { gridColumnStart: weekdayIndex(d.day) + 1 } : {}) }}
              >
                <Box component="span" sx={hiddenText}>
                  {`${weekdayDay(d.day, today)}: ${STATE_WORDS[d.state]?.toLowerCase() || 'before you added it'}`}
                </Box>
                <Typography aria-hidden sx={{ fontSize: '0.8125rem', fontWeight: d.day === today ? 700 : 400, color: d.day === today ? 'text.primary' : 'text.secondary' }}>
                  {Number(d.day.slice(8))}
                </Typography>
                <Box aria-hidden><Mark {...d} /></Box>
              </Box>
            ))}
          </Box>
          <Box data-testid="med-history-key" sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 5, rowGap: 2, mt: 5 }}>
            {shown.map((state) => (
              <Box key={state} sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <Box aria-hidden sx={{ minWidth: 30 }}><Mark state={state} taken={state === 'some' ? some.taken : 0} total={some?.total} /></Box>
                <Typography sx={{ fontSize: '0.9375rem' }}>{STATE_WORDS[state]}</Typography>
              </Box>
            ))}
          </Box>
          <Button variant="outlined" onClick={saveHistory} disabled={saving} sx={{ mt: 6, minHeight: 44 }}>
            Save the last {EXPORT_DAYS} days as a spreadsheet
          </Button>
        </>
      )}
    </PremiumDialog>
  );
}
