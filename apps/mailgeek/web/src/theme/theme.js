/**
 * MailGeek theme: the suite theme (spacing 4, 44px targets, focus rings, 8px
 * controls) with the Airmail identity laid over it. Restyling happens here
 * and in this app's components, never in packages/ui.
 */
import { alpha, decomposeColor } from '@mui/material/styles';
import { createGeekSuiteTheme } from '@geeksuite/ui';
import { airmail, SANS, SERIF } from './airmail.js';

// A tint flattened onto its ground: the colour you would see, as a solid rgb().
// The contrast test measures notes the same way.
const over = (ink, amount, ground) => {
  const top = decomposeColor(ink).values;
  const under = decomposeColor(ground).values;
  return `rgb(${[0, 1, 2].map((i) => Math.round(top[i] * amount + under[i] * (1 - amount))).join(', ')})`;
};

export function createMailTheme(mode) {
  const a = airmail[mode === 'dark' ? 'dark' : 'light'];
  const filled = (tone) => ({ backgroundColor: tone, color: a.onFill, fontWeight: 500 });
  // A note, not a coloured box: the paper's own ink on a faint wash of the
  // severity, which is carried by the icon and the edge. The wash is solid
  // (tint pre-mixed onto the paper), because suite toasts are standard Alerts
  // floating over the list and the message: a see-through wash let the rows
  // show through the text. On paper it looks exactly as the alpha did.
  const note = (tone) => ({
    backgroundColor: over(tone, a.tint.note, a.paper),
    color: a.ink,
    border: `1px solid ${alpha(tone, 0.35)}`,
    '& .MuiAlert-icon': { color: tone },
  });

  return createGeekSuiteTheme({
    mode,
    accent: { main: a.accent, light: a.accentPress, dark: a.accentPress, contrastText: a.onAccent },
    overrides: {
      palette: {
        background: { default: a.desk, paper: a.paper },
        text: { primary: a.ink, secondary: a.ink2, muted: a.ink2 },
        divider: a.rule,
        success: { main: a.success, contrastText: a.onFill },
        warning: { main: a.warning, contrastText: a.onFill },
        error: { main: a.error, contrastText: a.onFill },
        info: { main: a.info, contrastText: a.onFill },
      },
      typography: {
        fontFamily: SANS,
        h1: { fontFamily: SERIF, fontWeight: 700, fontSize: '1.625rem', lineHeight: 1.2, letterSpacing: '-0.01em' },
        h2: { fontFamily: SERIF, fontWeight: 700, fontSize: '1.375rem', lineHeight: 1.25, letterSpacing: '-0.01em' },
        h3: { fontFamily: SERIF, fontWeight: 700, fontSize: '1.25rem', lineHeight: 1.3 },
        h6: { fontFamily: SERIF, fontWeight: 700, fontSize: '1.25rem', lineHeight: 1.3 },
        body1: { fontSize: '0.9375rem', lineHeight: 1.5 },
        body2: { fontSize: '0.875rem', lineHeight: 1.5 },
        caption: { fontSize: '0.75rem', lineHeight: 1.4 },
        subtitle2: { fontSize: '0.75rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', lineHeight: 1.4 },
      },
      components: {
        MuiCssBaseline: {
          styleOverrides: {
            'html, body, #root': { height: '100%' },
            body: {
              WebkitFontSmoothing: 'antialiased',
              WebkitTapHighlightColor: 'transparent',
              overscrollBehaviorY: 'none',
            },
            '::selection': { backgroundColor: alpha(a.accent, 0.28) },
            // Motion is a courtesy. Asked not to move, nothing does.
            '@media (prefers-reduced-motion: reduce)': {
              '*, *::before, *::after': {
                animationDuration: '0.01ms !important',
                animationIterationCount: '1 !important',
                transitionDuration: '0.01ms !important',
                scrollBehavior: 'auto !important',
              },
            },
          },
        },
        MuiAppBar: {
          styleOverrides: { root: { backgroundColor: a.paper, color: a.ink, borderBottom: 0, minHeight: 0 } },
        },
        MuiAlert: {
          styleOverrides: {
            root: { borderRadius: 8, fontSize: '0.875rem', lineHeight: 1.45, alignItems: 'center' },
            message: { paddingTop: 6, paddingBottom: 6 },
            action: { paddingTop: 0, alignItems: 'center' },
            standardInfo: note(a.info),
            standardSuccess: note(a.success),
            standardWarning: note(a.warning),
            standardError: note(a.error),
            filledInfo: filled(a.info),
            filledSuccess: filled(a.success),
            filledWarning: filled(a.warning),
            filledError: filled(a.error),
          },
        },
        MuiBackdrop: {
          styleOverrides: {
            root: { '&:not(.MuiBackdrop-invisible)': { backgroundColor: mode === 'dark' ? 'rgba(4,7,12,0.66)' : 'rgba(26,36,51,0.38)' } },
          },
        },
        MuiDialog: {
          styleOverrides: {
            paper: { borderRadius: 12, boxShadow: a.shadow, border: `1px solid ${a.rule}` },
            paperFullScreen: { borderRadius: 0, border: 0 },
          },
        },
        MuiDialogTitle: {
          styleOverrides: { root: { fontFamily: SERIF, fontWeight: 700, fontSize: '1.25rem', lineHeight: 1.3 } },
        },
        MuiDialogContent: {
          styleOverrides: { dividers: { borderColor: a.rule } },
        },
        MuiMenu: {
          styleOverrides: { paper: { border: `1px solid ${a.rule}`, boxShadow: a.shadow, borderRadius: 12 } },
        },
        MuiMenuItem: {
          styleOverrides: {
            root: {
              minHeight: 44,
              borderRadius: 8,
              margin: '0 4px',
              '&.Mui-selected': { backgroundColor: alpha(a.accent, a.tint.selected) },
              '&.Mui-selected:hover, &.Mui-selected.Mui-focusVisible': { backgroundColor: alpha(a.accent, a.tint.selected + 0.04) },
            },
          },
        },
        // The edge of a control is `border` (3:1 on paper and desk), not the row hairline (F29, DESIGN.md).
        MuiButton: {
          styleOverrides: {
            outlined: { borderColor: a.border },
            outlinedPrimary: { borderColor: a.border, '&:hover': { borderColor: a.accent } },
          },
        },
        MuiOutlinedInput: {
          styleOverrides: { notchedOutline: { borderColor: a.border } },
        },
        MuiBadge: {
          styleOverrides: { badge: { fontWeight: 700, fontSize: '0.6875rem' } },
        },
        MuiFab: {
          styleOverrides: {
            root: { borderRadius: 16, boxShadow: a.shadow, '&:active': { boxShadow: a.shadow, transform: 'scale(0.96)' } },
            primary: { '&:hover': { backgroundColor: a.accentPress } },
          },
        },
        MuiSkeleton: {
          styleOverrides: { root: { backgroundColor: alpha(a.ink, mode === 'dark' ? 0.1 : 0.07) } },
        },
      },
    },
  });
}
