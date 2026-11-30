/**
 * GeekSyncStatus — "Can't reach TodoGeek. Showing your list from 2:02 PM."
 *
 * Why it exists (2026-11-30, DOCS/OFFLINE_PLAN.md §3.1). An app that draws
 * the copy it kept on the device must say so, and say how old it is: a list
 * that looks current and is not is worse than an error. One line, in the
 * page, for as long as it is true. Not a toast, which goes away while the
 * list stays stale.
 *
 * The app decides when to render it (its load failed and it is showing what
 * it had). `waiting` is the number of changes not sent yet, for the write
 * queue (plan B1); zero says nothing.
 *
 * Styled only through theme tokens, so each app's identity carries it.
 */
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';

const DAY_MS = 24 * 60 * 60 * 1000;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/**
 * When the copy was saved, in the words a person would use: "2:02 PM" today,
 * "yesterday, 2:02 PM", then "Nov 28". Local time, the viewer's locale.
 */
export function savedAtWords(savedAt, now = Date.now(), locale = undefined) {
  if (!Number.isFinite(savedAt)) return '';
  const then = new Date(savedAt);
  const time = then.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((startOfDay(new Date(now)) - startOfDay(then)) / DAY_MS);
  if (days <= 0) return time;
  if (days === 1) return `yesterday, ${time}`;
  return then.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

/** The whole sentence, so it can be tested and reused (an aria-label, a title). */
export function syncStatusWords({ appName, what = 'a saved copy', savedAt, waiting = 0, now, locale }) {
  const when = savedAtWords(savedAt, now, locale);
  const parts = [`Can’t reach ${appName || 'the server'}.`];
  parts.push(when ? `Showing ${what} from ${when}.` : `Showing ${what}.`);
  if (waiting > 0) parts.push(waiting === 1 ? '1 change waiting.' : `${waiting} changes waiting.`);
  return parts.join(' ');
}

/**
 * @param {string} appName   – "TodoGeek"
 * @param {string} [what]    – what is on screen: "your list", "your notes"
 * @param {number} [savedAt] – when that copy was last read from the server (ms)
 * @param {number} [waiting] – changes not sent yet
 * @param {() => void} [onRetry] – shows "Try now"
 */
export function GeekSyncStatus({ appName, what, savedAt, waiting = 0, onRetry, now, locale, sx, ...rest }) {
  return (
    <Box
      role="status"
      aria-live="polite"
      data-testid="geek-sync-status"
      {...rest}
      sx={[
        {
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          columnGap: 3,
          rowGap: 1,
          py: 1,
          color: 'text.secondary',
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      <Typography component="span" sx={{ fontSize: '0.875rem', lineHeight: 1.4, flex: '1 1 16ch', minWidth: 0 }}>
        {syncStatusWords({ appName, what, savedAt, waiting, now, locale })}
      </Typography>
      {onRetry ? (
        <Button onClick={onRetry} variant="text" size="small" sx={{ minHeight: 44, minWidth: 44, px: 3, flex: 'none' }}>
          Try now
        </Button>
      ) : null}
    </Box>
  );
}
