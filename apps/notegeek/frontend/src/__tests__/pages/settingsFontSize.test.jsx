import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { EDITOR_FONT_MIN, EDITOR_FONT_MAX, EDITOR_FONT_DEFAULT, editorFontSize } from '../../utils/editorFontSize';

// The font slider used to run 10–24 (default 14) while the editor never drew
// under 16px (the iOS focus-zoom floor), so most of its range did nothing.

let prefs = {};
vi.mock('@geeksuite/user', () => ({
    useAppPreferences: () => ({ preferences: prefs, updateAppPreferences: vi.fn() }),
    useUser: () => ({ reset: vi.fn() }),
}));
vi.mock('../../store/authStore', () => ({
    default: () => ({ logout: vi.fn(), user: null }),
}));
vi.mock('../../theme/ThemeModeProvider', () => ({
    useThemeMode: () => ({ mode: 'light', toggleMode: vi.fn() }),
}));

import Settings from '../../pages/Settings';

describe('editorFontSize', () => {
    it('floors at 16 (iOS zooms on focus below it) and defaults to the floor', () => {
        expect(EDITOR_FONT_MIN).toBe(16);
        expect(EDITOR_FONT_DEFAULT).toBe(16);
        expect(editorFontSize(undefined)).toBe(16);
        expect(editorFontSize(null)).toBe(16);
        expect(editorFontSize(10)).toBe(16);
        expect(editorFontSize(14)).toBe(16);
        expect(editorFontSize(18)).toBe(18);
        expect(editorFontSize(30)).toBe(EDITOR_FONT_MAX);
        expect(editorFontSize('nope')).toBe(16);
    });
});

describe('Settings: editor font size', () => {
    beforeEach(() => { prefs = {}; });

    it('offers only the range that has an effect', () => {
        render(<Settings />);
        const slider = screen.getByRole('slider');
        expect(slider).toHaveAttribute('aria-valuemin', String(EDITOR_FONT_MIN));
        expect(slider).toHaveAttribute('aria-valuemax', String(EDITOR_FONT_MAX));
    });

    it('with nothing stored, shows the size the editor actually uses', () => {
        render(<Settings />);
        expect(screen.getByText('Editor font size: 16px')).toBeInTheDocument();
        expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '16');
    });

    it('a value stored by the old slider (below the floor) shows as the floor', () => {
        prefs = { editorFontSize: 12 };
        render(<Settings />);
        expect(screen.getByText('Editor font size: 16px')).toBeInTheDocument();
        expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '16');
    });

    it('a value in range is shown as stored', () => {
        prefs = { editorFontSize: 20 };
        render(<Settings />);
        expect(screen.getByText('Editor font size: 20px')).toBeInTheDocument();
    });
});

// Overnight 2026-11-29: two rows that did nothing are gone, and the 1:1 tag
// (a raw tag path set once) is one tap away instead of shown to everyone.
describe('Settings: only what someone would change', () => {
    beforeEach(() => { prefs = {}; });

    it('has no "Security" or version rows', () => {
        render(<Settings />);
        expect(screen.queryByText('Security')).toBeNull();
        expect(screen.queryByText(/Managed by GeekSuite/)).toBeNull();
        expect(screen.queryByText(/NoteGeek v1/)).toBeNull();
    });

    it('keeps the 1:1 tag behind "More settings", and it still works', () => {
        prefs = { oneOnOneTag: 'work/1on1' };
        render(<Settings />);
        expect(screen.queryByTestId('one-on-one-tag')).toBeNull();
        const more = screen.getByRole('button', { name: 'More settings' });
        expect(more).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(more);
        expect(more).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByTestId('one-on-one-tag')).toHaveValue('work/1on1');
    });
});

// The harness (axe `label`, `list`) failed this page on 2026-11-29: the Dark
// mode switch and the font slider had no name a screen reader could say.
describe('Settings: every control has a name', () => {
    beforeEach(() => { prefs = {}; });

    it('names the Dark mode switch and the font size slider', () => {
        render(<Settings />);
        expect(screen.getByRole('checkbox', { name: 'Dark mode' })).toBeInTheDocument();
        expect(screen.getByRole('slider', { name: 'Editor font size' })).toBeInTheDocument();
    });

    it('does not wrap the lone "More settings" button in a list', () => {
        render(<Settings />);
        expect(screen.getByRole('button', { name: 'More settings' }).closest('ul')).toBeNull();
    });
});
