/**
 * MailGeek's palette: "Airmail".
 *
 * A letter on a desk. Warm airmail paper, navy fountain-pen ink, one airmail
 * blue for everything that can be pressed, and the airmail red kept for the
 * flag and the envelope-edge stripe. At night the same letter under a lamp:
 * ink-navy desk, lifted blue, softened red. See apps/mailgeek/DOCS/DESIGN.md.
 *
 * This is a plain module, not only a theme entry, on purpose: components read
 * it through `useAirmail()`, so they draw correctly under any MUI theme (the
 * tests render without ours). Every text pair below is measured in
 * __tests__/themeContrast.test.js.
 */
import { useTheme } from '@mui/material/styles';

export const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", "Noto Serif", Georgia, serif';
export const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

export const airmail = {
  light: {
    desk: '#F1EEE6', // the page behind everything
    paper: '#FFFDF9', // lists, the letter, dialogs
    sheet: '#F7F4EC', // a quieter paper: notes, the search field
    ink: '#1A2433',
    ink2: '#4F5B6B', // secondary copy; clears 4.5:1 on every ground below
    accent: '#1F4E8C', // airmail blue
    accentPress: '#173B6B',
    onAccent: '#FFFFFF',
    red: '#B3261E', // airmail red: the flag, the stripe
    rule: '#E3DED2', // hairlines between rows
    border: '#8C8474', // the edge of a control: 3:1 on paper and desk
    success: '#2E7D32',
    warning: '#A35F00',
    error: '#B00020',
    info: '#01639C',
    onFill: '#FFFFFF', // label on a filled semantic colour
    stripeBlue: '#1F4E8C',
    stripeRed: '#C8372D',
    // Tints are drawn as alpha over the paper; the contrast test composites them.
    tint: { unread: 0.06, selected: 0.12, stamp: 0.07, field: 0.05, note: 0.08 },
    shadow: '0 1px 2px rgba(26,36,51,0.06), 0 8px 24px rgba(26,36,51,0.08)',
  },
  dark: {
    desk: '#0E131B',
    paper: '#161D28',
    sheet: '#1E2735',
    ink: '#EEF1F5',
    ink2: '#AAB4C2',
    accent: '#8FB8F2',
    accentPress: '#A9C9F6',
    onAccent: '#0E131B',
    red: '#F28B82',
    rule: '#263142',
    border: '#6B7A90',
    success: '#66BB6A',
    warning: '#FFB74D',
    error: '#F27C74',
    info: '#4FC3F7',
    onFill: '#0E131B',
    stripeBlue: '#6C9BDB',
    stripeRed: '#D9665C',
    tint: { unread: 0.06, selected: 0.12, stamp: 0.1, field: 0.08, note: 0.14 },
    shadow: '0 1px 2px rgba(0,0,0,0.4), 0 8px 24px rgba(0,0,0,0.45)',
  },
};

/** The palette for the current mode. Safe under any theme. */
export function useAirmail() {
  const theme = useTheme();
  return airmail[theme.palette.mode === 'dark' ? 'dark' : 'light'];
}

/** The envelope edge: red and blue chevrons on paper. Decorative; never carries meaning alone. */
export function stripe(a) {
  return `repeating-linear-gradient(135deg, ${a.stripeRed} 0 8px, ${a.paper} 8px 14px, ${a.stripeBlue} 14px 22px, ${a.paper} 22px 28px)`;
}
