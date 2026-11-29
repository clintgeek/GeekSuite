/**
 * Settings (2026-11-29): the one real setting and the account first, the
 * identifier rules after them; no card of links that More / the sidebar
 * already hold.
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import SettingsView from '../../views/settings/SettingsView';
import { renderWithProviders } from '../testUtils';

vi.mock('@geeksuite/user', () => ({
  useThemeMode: () => ({ theme: 'light', themePreference: 'auto', setThemePreference: () => {}, toggleTheme: () => {} }),
}));

const before = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('Settings', () => {
  it('leads with Appearance, then the identifier rules', () => {
    renderWithProviders(<SettingsView user={{ username: 'heather' }} onSignOut={() => {}} />);
    const appearance = screen.getByRole('group', { name: 'Theme' });
    const rules = screen.getByText('How identifiers are kept');
    expect(before(appearance, rules)).toBe(true);
  });

  it('has no second set of links to Types, Where, Insurance and Trash', () => {
    renderWithProviders(<SettingsView user={{ username: 'heather' }} onSignOut={() => {}} />);
    expect(screen.queryByText("The household's setup")).toBeNull();
    for (const name of ['Types & their fields', 'Where things are', 'Insurance report', 'Trash']) {
      expect(screen.queryByRole('link', { name })).toBeNull();
    }
  });
});
