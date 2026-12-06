/**
 * MeetingNow — on Home, the meeting that is on (or just ended) and what is
 * next today, from the calendar the Mac pushes (repo
 * DOCS/CALENDAR_PUSH_SPEC.md §9). One tap opens the note for it: already
 * titled, tagged and on the right sheet, or the one already started today.
 *
 * A meeting with one other person opens as that person's 1:1.
 * Draws nothing when there is nothing to offer.
 */
import { useNavigate } from 'react-router-dom';
import { Box, ButtonBase, Typography, useTheme } from '@mui/material';
import ArrowForward from '@mui/icons-material/ArrowForward';
import { graphiteTokens } from '../../theme/tokens';
import { ageLabel, whenLabel } from '../../utils/meetingNow';
import { useMeetingsNow } from './useMeetingsNow';

export default function MeetingNow({ sx }) {
  const navigate = useNavigate();
  const theme = useTheme();
  const g = graphiteTokens(theme);
  const { rows, stale, asOf } = useMeetingsNow();
  if (rows.length === 0) return null;

  return (
    <Box component="section" aria-label="Meetings" data-testid="meeting-now" sx={{ display: 'flex', flexDirection: 'column', gap: '6px', ...sx }}>
      {rows.map(({ meeting, when, plan, note }) => {
        const on = when === 'now';
        const what = plan.kind === 'oneOnOne' ? `1:1 with ${plan.who}` : meeting.title;
        const does = note ? 'Open note' : 'Start note';
        return (
          <ButtonBase
            key={meeting.id}
            onClick={() => navigate(note ? `/notes/${note.id}` : plan.path)}
            data-meeting-row={when}
            data-meeting-kind={plan.kind}
            aria-label={`${whenLabel({ meeting, when })}: ${what}. ${does}`}
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              minHeight: 52,
              px: '14px',
              py: '6px',
              borderRadius: '12px',
              textAlign: 'left',
              border: `1px solid ${on ? g.ink : g.border}`,
              bgcolor: on ? g.hl : g.sheet,
              color: on ? g.onHl : 'text.primary',
              '&:hover': { borderColor: g.ink },
              '&:focus-visible': { outline: `2px solid ${g.ink}`, outlineOffset: 2 },
            }}
          >
            <Box component="span" sx={{ flexShrink: 0, minWidth: 64, fontSize: '0.875rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
              {whenLabel({ meeting, when })}
            </Box>
            <Box component="span" sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
              <Box component="span" sx={{ fontSize: '1rem', fontWeight: 650, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {what}
              </Box>
              {plan.kind === 'oneOnOne' && meeting.title ? (
                <Box component="span" sx={{ fontSize: '0.875rem', color: on ? g.onHl : 'text.secondary', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {meeting.title}
                </Box>
              ) : null}
            </Box>
            <Box component="span" sx={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.875rem', fontWeight: 600, whiteSpace: 'nowrap' }}>
              {does}
              <ArrowForward aria-hidden sx={{ fontSize: 16 }} />
            </Box>
          </ButtonBase>
        );
      })}
      {stale && asOf ? (
        <Typography data-meeting-stale sx={{ px: '4px', fontSize: '0.875rem', color: 'text.secondary' }}>
          The calendar was last sent {ageLabel(asOf)} ago. It may have changed since.
        </Typography>
      ) : null}
    </Box>
  );
}
