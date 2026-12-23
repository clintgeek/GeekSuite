import React, { useEffect, useState } from 'react';
import { Alert, Box, Chip, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { googleHealthClient } from '../../services/googleHealthClient.js';
import { errorMessage } from '../../utils/errorMessage.js';

// One metric at a time: five numbers side by side do not fit a phone, and the
// question being asked is "does Google agree with my watch on X?".
export const METRICS = [
  { key: 'steps', label: 'Steps', fmt: (v) => Math.round(v).toLocaleString() },
  { key: 'distanceM', label: 'Distance', fmt: (v) => `${(v / 1609.344).toFixed(2)} mi` },
  { key: 'totalKcal', label: 'Calories', fmt: (v) => Math.round(v).toLocaleString() },
  { key: 'restingHr', label: 'Resting HR', fmt: (v) => `${Math.round(v)}` },
  // Round the total first: 419.6 min is 7h 00m, not "6h 60m" (Gemmy #3140).
  { key: 'sleepMin', label: 'Sleep', fmt: (v) => { const m = Math.round(v); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; } },
];

const GARMIN_REASON = {
  not_enabled: 'Garmin history (InfluxDB) is switched off for your account, so only the Google side is shown.',
  no_data: 'Garmin has nothing for these days, so only the Google side is shown.',
  unavailable: 'Garmin history couldn’t be read just now, so only the Google side is shown.',
};

const shortDate = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
};

/** "Close on 12 of 13 days" for one metric, counting only days with both readings. */
export function summarize(days, key) {
  const judged = days.filter((d) => d.agree?.[key] != null);
  return { close: judged.filter((d) => d.agree[key]).length, judged: judged.length };
}

/**
 * Google vs Garmin for the last two weeks, one metric at a time. Shown to the
 * user before they switch their numbers to Google (GOOGLE_HEALTH_PLAN.md
 * phase 2). It never hides a disagreement: both raw numbers are printed and
 * "differs" is said in words, not only in colour.
 */
export default function GoogleHealthCompare({ days = 14 }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [metric, setMetric] = useState('steps');

  useEffect(() => {
    let live = true;
    googleHealthClient.compare(days)
      .then((d) => { if (live) setData(d); })
      .catch((err) => { if (live) setError(errorMessage(err, 'Couldn’t load the comparison. Try again.')); });
    return () => { live = false; };
  }, [days]);

  if (error) return <Alert severity="error" role="alert" sx={{ mt: 1 }}>{error}</Alert>;
  if (!data) return <Typography sx={{ color: 'text.secondary', mt: 1 }}>Loading the comparison…</Typography>;

  const m = METRICS.find((x) => x.key === metric);
  const rows = [...data.days].reverse(); // newest first on a phone
  const { close, judged } = summarize(data.days, metric);

  return (
    <Box data-testid="google-health-compare" sx={{ mt: 2 }}>
      {!data.garmin?.available && (
        <Alert severity="info" sx={{ mb: 2 }}>{GARMIN_REASON[data.garmin?.reason] || GARMIN_REASON.unavailable}</Alert>
      )}
      <Box role="group" aria-label="Which number to compare" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        {METRICS.map((x) => (
          <Chip
            key={x.key}
            label={x.label}
            onClick={() => setMetric(x.key)}
            color={x.key === metric ? 'primary' : 'default'}
            variant={x.key === metric ? 'filled' : 'outlined'}
            aria-pressed={x.key === metric}
            sx={{ minHeight: 44, fontSize: '0.875rem' }}
          />
        ))}
      </Box>

      <Typography data-testid="google-health-compare-summary" sx={{ mt: 2, fontSize: '0.9375rem' }}>
        {judged
          ? `${m.label}: close on ${close} of ${judged} days with both readings.`
          : `${m.label}: no day has both a Google and a Garmin reading yet.`}
      </Typography>

      <Table size="small" sx={{ mt: 1, '& td, & th': { px: 1 } }}>
        <TableHead>
          <TableRow>
            <TableCell>Day</TableCell>
            <TableCell align="right">Google</TableCell>
            <TableCell align="right">Garmin</TableCell>
            <TableCell align="right"><Box component="span" sx={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Verdict</Box></TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((d) => {
            const g = d.google?.[metric];
            const w = d.garmin?.[metric];
            const verdict = d.agree?.[metric];
            return (
              <TableRow key={d.date} data-testid={`compare-row-${d.date}`}>
                <TableCell>{shortDate(d.date)}{d.partial ? ' (so far)' : ''}</TableCell>
                <TableCell align="right">{g == null ? '—' : m.fmt(g)}</TableCell>
                <TableCell align="right">{w == null ? '—' : m.fmt(w)}</TableCell>
                <TableCell align="right" sx={{ color: verdict === false ? 'warning.main' : 'text.secondary', fontWeight: verdict === false ? 600 : 400 }}>
                  {verdict == null ? '' : verdict ? 'close' : 'differs'}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <Typography sx={{ color: 'text.secondary', fontSize: '0.8125rem', mt: 1 }}>
        Google counts calories as everything you burned (resting plus activity), so the Garmin column shows the same total. A dash means that side has no reading for the day.
      </Typography>
    </Box>
  );
}
