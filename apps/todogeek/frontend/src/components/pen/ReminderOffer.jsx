/**
 * ReminderOffer — one quiet line, once per device: "Turn on reminders for
 * this phone" (2026-11-29, UX review §4).
 *
 * The rule stays "a task with a time reminds you at that time", with no
 * per-task switch. What was missing is that reminders are per DEVICE and off
 * until turned on in the account menu, which nothing said. So the first time
 * a task is given a time while this device has them off, the add box (after
 * the add) or the editor (under the time) shows this line. "Turn on" asks
 * the browser; "Not now" puts it away. Either answer is remembered on this
 * device (localStorage) and the line never comes back. A browser that cannot
 * push, or a person who blocked notifications, is never offered it.
 */
import { useCallback, useState } from 'react';
import { Box, ButtonBase } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { Bell } from 'lucide-react';
import { penOf } from '../../theme/pen';
import useTodoLayout from '../../hooks/useTodoLayout';
import { answerOffer, offerAnswered, useReminderStatus } from '../../hooks/reminderStatus';

/** Should the offer show for a trigger that has happened? */
export function useReminderOffer() {
  const { status, enable } = useReminderStatus();
  const [answered, setAnswered] = useState(offerAnswered);
  const open = status === 'off' && !answered && typeof enable === 'function';
  const answer = useCallback(() => { answerOffer(); setAnswered(true); }, []);
  const turnOn = useCallback(() => { answer(); enable?.(); }, [answer, enable]);
  return { open, turnOn, dismiss: answer };
}

export default function ReminderOffer({ offer, sx }) {
  const theme = useTheme();
  const p = penOf(theme);
  const { phone, tablet } = useTodoLayout();
  if (!offer?.open) return null;
  const device = phone ? 'phone' : tablet ? 'tablet' : 'computer';
  const link = {
    minHeight: 44, px: 1, borderRadius: '4px', fontSize: '0.875rem', fontWeight: 600,
    textDecoration: 'underline', textUnderlineOffset: '3px',
    '&.Mui-focusVisible': { outline: `2px solid ${p.ink}`, outlineOffset: -2 },
  };
  return (
    <Box
      data-reminder-offer
      role="group"
      aria-label="Reminders"
      sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 1, color: p.grey, fontSize: '0.875rem', ...sx }}
    >
      <Bell size={14} strokeWidth={2} aria-hidden style={{ flexShrink: 0 }} />
      <ButtonBase onClick={offer.turnOn} sx={{ ...link, color: p.ink }}>
        Turn on reminders for this {device}
      </ButtonBase>
      <ButtonBase onClick={offer.dismiss} sx={{ ...link, color: p.grey, fontWeight: 500 }}>
        Not now
      </ButtonBase>
    </Box>
  );
}
