/**
 * AddDock — the add box pinned at the bottom of the screen on a phone and a
 * portrait tablet (beside the rail), above the tab bar and the keyboard.
 * Today has had it since wave 3; Upcoming uses it too since 2026-11-29 (UX
 * review §11: "you can only add from Today"). Moved here from TodayPage.
 */
import { useLayoutEffect, useRef } from 'react';
import { Box } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { GeekContentColumn, useGeekShell, useGeekToastClearance } from '@geeksuite/ui';
import { penOf } from '../../theme/pen';
import { usePenColumnWidth } from './PenPage';
import useKeyboardInset from '../../hooks/useKeyboardInset';

/**
 * The dock's height from the bottom of the screen, as `--pen-dock-clear` on
 * <html>, for AppShell's toast stack. `useGeekToastClearance` computes the
 * same number, but from 600 px wide MUI's Snackbar has its own
 * `@media (min-width:600px) { bottom: 24px }`, which beats the provider's
 * plain `bottom`: on a portrait tablet the toast sat ON the add box. AppShell
 * re-applies it inside that media query (see TOAST_SX there).
 */
export const DOCK_CLEAR_VAR = '--pen-dock-clear';
function useDockClearanceVar(ref, keyboard) {
  useLayoutEffect(() => {
    const el = ref.current;
    const root = typeof document !== 'undefined' ? document.documentElement : null;
    if (!el || !root) return undefined;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const clear = rect.height ? Math.max(0, window.innerHeight - rect.top) + 8 : 0;
      root.style.setProperty(DOCK_CLEAR_VAR, `${Math.round(clear)}px`);
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      root.style.removeProperty(DOCK_CLEAR_VAR);
    };
  }, [ref, keyboard]);
}

export default function AddDock({ children }) {
  const { bottomInset, leftInset } = useGeekShell();
  const column = usePenColumnWidth();
  const keyboard = useKeyboardInset();
  const theme = useTheme();
  const p = penOf(theme);
  const ref = useRef(null);
  // Toasts ("Done. Undo", "Added for tomorrow.") rise above the box instead of
  // sitting on it, and above the keyboard with it (3.13).
  useGeekToastClearance(ref, true);
  useDockClearanceVar(ref, keyboard);
  return (
    <Box
      ref={ref}
      data-add-dock
      sx={{
        position: 'fixed',
        // Beside the tablet's rail, never under it (0 on a phone).
        left: leftInset ? `${leftInset}px` : 0,
        right: 0,
        bottom: keyboard ? `${keyboard}px` : `calc(${bottomInset}px + env(safe-area-inset-bottom, 0px))`,
        zIndex: (t) => t.zIndex.appBar - 1,
        px: 4,
        py: 2,
        backgroundColor: p.paper,
        borderTop: `1px solid ${p.rule}`,
      }}
    >
      {/* As wide as the page's column, centred over it (a phone: full width). */}
      <GeekContentColumn maxWidth={column} data-add-dock-column sx={{ maxWidth: column, mx: 'auto', px: { xs: 0, sm: 2 } }}>{children}</GeekContentColumn>
    </Box>
  );
}
