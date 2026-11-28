// The typed-note editor's font size (Settings → Editor font size).
//
// 16px is a floor, not a taste: iOS zooms the page when a text field under
// 16px takes focus. The Settings slider once ran 10–24 with a default of 14,
// so most of its range did nothing (the editor clamped to 16). The slider now
// offers only the range that has an effect, and a value stored by the old
// slider reads as the floor.
export const EDITOR_FONT_MIN = 16;
export const EDITOR_FONT_MAX = 24;
export const EDITOR_FONT_DEFAULT = EDITOR_FONT_MIN;

export function editorFontSize(stored) {
    const n = Number(stored);
    if (stored == null || !Number.isFinite(n)) return EDITOR_FONT_DEFAULT;
    return Math.min(EDITOR_FONT_MAX, Math.max(EDITOR_FONT_MIN, Math.round(n)));
}
