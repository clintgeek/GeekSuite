/**
 * The Red Pen headings: Today's desk-calendar date, and the plain section
 * captions every view uses.
 */
import { Box, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { format } from 'date-fns';
import { penOf } from '../../theme/pen';
import { srOnly } from './penMarks';

/**
 * Today's header is a desk calendar (Identity item 8): a huge day number,
 * "Sunday · September" beside it, and one plain line of counts.
 */
export function DeskDate({ date, toDo, done, loading = false, compact = false }) {
  const theme = useTheme();
  const p = penOf(theme);
  // Before the list has loaded there is nothing to count: "0 to do · 0 done"
  // read as "you are finished".
  const counts = loading ? '\u00a0' : [`${toDo} to do`, `${done} done`].join(' · ');
  if (compact) {
    // A phone: one line, "Sat 28 Nov · 9 to do · 2 done". The desk calendar
    // took 63px of a 663px screen that showed three and a half tasks (UX
    // review 2026-11-29 §2); the big numeral stays where there is room.
    return (
      <Box component="header" data-desk-date="compact" sx={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 3, pt: 3, pb: 2 }}>
        <Typography component="h1" sx={{ fontSize: '1.375rem', lineHeight: 1.2, fontWeight: 700, letterSpacing: '-0.03em', color: p.ink }}>
          <Box component="span" sx={srOnly}>Today, {format(date, 'EEEE d MMMM')}</Box>
          <span aria-hidden>{format(date, 'EEE d MMM')}</span>
        </Typography>
        <Typography data-desk-counts sx={{ fontSize: '0.9375rem', color: p.grey }}>{counts}</Typography>
      </Box>
    );
  }
  return (
    <Box component="header" sx={{ display: 'flex', alignItems: 'center', gap: 4, pt: { xs: 2, md: 8 }, pb: { xs: 3, md: 5 } }}>
      <Typography
        component="h1"
        sx={{ fontSize: { xs: '3.5rem', md: '5.5rem' }, lineHeight: 0.9, fontWeight: 700, letterSpacing: '-0.055em', color: p.ink, minWidth: '1.2em' }}
      >
        <Box component="span" sx={srOnly}>
          Today, {format(date, 'EEEE d MMMM')}
        </Box>
        <span aria-hidden>{format(date, 'd')}</span>
      </Typography>
      <Box>
        <Typography aria-hidden sx={{ fontSize: { xs: '1.125rem', md: '1.25rem' }, fontWeight: 650, letterSpacing: '-0.01em', color: p.ink, lineHeight: 1.25 }}>
          {format(date, 'EEEE')} · {format(date, 'MMMM')}
        </Typography>
        <Typography data-desk-counts sx={{ fontSize: '0.9375rem', color: p.grey, mt: 1 }}>{counts}</Typography>
      </Box>
    </Box>
  );
}

/** A page title for the views that are not Today. */
export function PageTitle({ children, aside }) {
  const theme = useTheme();
  const p = penOf(theme);
  return (
    <Box component="header" sx={{ display: 'flex', alignItems: 'baseline', gap: 3, pt: { xs: 3, md: 8 }, pb: { xs: 3, md: 4 } }}>
      <Typography component="h1" sx={{ fontSize: { xs: '2rem', md: '2.5rem' }, fontWeight: 700, letterSpacing: '-0.035em', color: p.ink, lineHeight: 1.05 }}>
        {children}
      </Typography>
      {aside && <Typography sx={{ fontSize: '0.9375rem', color: p.grey }}>{aside}</Typography>}
    </Box>
  );
}

/** A quiet section caption over a hairline: "Later", a day on Done. */
export function SectionCaption({ children, aside, id, sx }) {
  const theme = useTheme();
  const p = penOf(theme);
  return (
    <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 2, pt: 6, pb: 2, borderBottom: `1px solid ${p.ink}`, ...sx }}>
      <Typography id={id} component="h2" sx={{ fontSize: '0.9375rem', fontWeight: 700, color: p.ink }}>
        {children}
      </Typography>
      {aside && <Typography sx={{ fontSize: '0.875rem', color: p.grey }}>{aside}</Typography>}
    </Box>
  );
}

export function EmptyLine({ children }) {
  const theme = useTheme();
  const p = penOf(theme);
  return <Typography sx={{ py: 4, pl: 5, fontSize: '1rem', color: p.grey }}>{children}</Typography>;
}
