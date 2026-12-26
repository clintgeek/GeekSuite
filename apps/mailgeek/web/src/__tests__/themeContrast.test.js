// The Airmail palette, measured. A ratio belongs to a PAIR (suite design
// language, "colour on a surface"), so every ink is checked against each
// ground it is really drawn on, tints composited over the paper first.
// Printed as a table with MAILGEEK_CONTRAST_TABLE=1 (the DESIGN.md numbers).
import { decomposeColor, getContrastRatio } from '@mui/material/styles';
import { airmail } from '../theme/airmail.js';
import { createMailTheme } from '../theme/theme.js';

const over = (ink, alpha, ground) => {
  const top = decomposeColor(ink).values;
  const under = decomposeColor(ground).values;
  return `rgb(${[0, 1, 2].map((i) => Math.round(top[i] * alpha + under[i] * (1 - alpha))).join(', ')})`;
};

function pairs(a) {
  const unread = over(a.accent, a.tint.unread, a.paper);
  const selected = over(a.accent, a.tint.selected, a.paper);
  const stamp = over(a.ink, a.tint.stamp, a.paper);
  const field = over(a.ink, a.tint.field, a.paper);
  const note = (tone) => over(tone, a.tint.note, a.paper);
  return [
    // [what, ink, ground, floor]
    ['ink on paper', a.ink, a.paper, 4.5],
    ['ink on desk', a.ink, a.desk, 4.5],
    ['ink on sheet', a.ink, a.sheet, 4.5],
    ['ink on unread row', a.ink, unread, 4.5],
    ['ink on selected row', a.ink, selected, 4.5],
    ['ink2 on paper', a.ink2, a.paper, 4.5],
    ['ink2 on desk', a.ink2, a.desk, 4.5],
    ['ink2 on sheet (attachment chip)', a.ink2, a.sheet, 4.5],
    ['ink2 on unread row', a.ink2, unread, 4.5],
    ['ink2 on selected row', a.ink2, selected, 4.5],
    ['ink2 on search field', a.ink2, field, 4.5],
    ['ink2 on read stamp', a.ink2, stamp, 4.5],
    ['accent on paper', a.accent, a.paper, 4.5],
    ['accent on desk', a.accent, a.desk, 4.5],
    ['accent on unread row (date)', a.accent, unread, 4.5],
    ['accent on selected row', a.accent, selected, 4.5],
    ['label on accent (button, unread stamp, count pill)', a.onAccent, a.accent, 4.5],
    ['label on pressed accent', a.onAccent, a.accentPress, 4.5],
    ['red on paper (flag)', a.red, a.paper, 4.5],
    ['red on unread row', a.red, unread, 4.5],
    ['red on selected row', a.red, selected, 4.5],
    ['warning on paper (draft status)', a.warning, a.paper, 4.5],
    ['ink on info note', a.ink, note(a.info), 4.5],
    ['ink on success note', a.ink, note(a.success), 4.5],
    ['ink on warning note', a.ink, note(a.warning), 4.5],
    ['ink on error note', a.ink, note(a.error), 4.5],
    ['ink2 on warning note', a.ink2, note(a.warning), 4.5],
    ['ink2 on error note', a.ink2, note(a.error), 4.5],
    ['ink2 on info note', a.ink2, note(a.info), 4.5],
    ['info icon on its note', a.info, note(a.info), 3],
    ['success icon on its note', a.success, note(a.success), 3],
    ['warning icon on its note', a.warning, note(a.warning), 3],
    ['error icon on its note', a.error, note(a.error), 3],
    ['label on error fill (toast)', a.onFill, a.error, 4.5],
    ['label on success fill (toast)', a.onFill, a.success, 4.5],
    ['label on warning fill (badge)', a.onFill, a.warning, 4.5],
    ['control edge on paper', a.border, a.paper, 3],
    ['control edge on desk', a.border, a.desk, 3],
    ['focus ring on paper', a.accent, a.paper, 3],
    ['focus ring on desk', a.accent, a.desk, 3],
  ];
}

describe.each(['light', 'dark'])('Airmail %s', (mode) => {
  const a = airmail[mode];
  const rows = pairs(a).map(([what, ink, ground, floor]) => [what, getContrastRatio(ink, ground), floor]);

  if (process.env.MAILGEEK_CONTRAST_TABLE) {
    console.log(`\n${mode}\n${rows.map(([what, ratio, floor]) => `${ratio.toFixed(2).padStart(6)}  (>= ${floor})  ${what}`).join('\n')}`);
  }

  it.each(rows)('%s', (_what, ratio, floor) => {
    expect(ratio).toBeGreaterThanOrEqual(floor);
  });

  it('the theme carries the palette: surfaces, text and the accent with its label', () => {
    const theme = createMailTheme(mode);
    expect(theme.palette.mode).toBe(mode);
    expect(theme.spacing(1)).toBe('4px');
    expect(theme.palette.background).toMatchObject({ default: a.desk, paper: a.paper });
    expect(theme.palette.text).toMatchObject({ primary: a.ink, secondary: a.ink2 });
    expect(theme.palette.primary).toMatchObject({ main: a.accent, contrastText: a.onAccent });
    for (const tone of ['error', 'warning', 'success', 'info']) {
      expect(getContrastRatio(theme.palette[tone].contrastText, theme.palette[tone].main)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(theme.palette[tone].main, a.paper)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('notes are solid: a suite toast is a standard Alert floating over the mail, so its wash must not be see-through', () => {
    const alert = createMailTheme(mode).components.MuiAlert.styleOverrides;
    for (const [slot, tone] of [['standardInfo', a.info], ['standardSuccess', a.success], ['standardWarning', a.warning], ['standardError', a.error]]) {
      const bg = decomposeColor(alert[slot].backgroundColor);
      expect(bg.values[3] ?? 1, `${slot} alpha`).toBe(1);
      // And it is the very colour the table above measures the ink against.
      expect(alert[slot].backgroundColor, slot).toBe(over(tone, a.tint.note, a.paper));
    }
  });
});
