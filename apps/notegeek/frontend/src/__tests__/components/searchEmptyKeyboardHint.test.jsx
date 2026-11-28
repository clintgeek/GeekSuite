import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../testUtils';
import SearchResults from '../../components/SearchResults';

/**
 * Search's empty state used to tell everyone to "Press / from anywhere",
 * phones included, where there is no "/" to press. It now follows the suite's
 * keyboard rule (GeekSlashHint: hidden unless hover + fine pointer).
 */

vi.mock('../../store/noteStore', () => {
  const state = {
    searchResults: [],
    isSearching: false,
    searchError: null,
    searchNotes: vi.fn(),
    clearSearchResults: vi.fn(),
  };
  const useStore = (selector) => (selector ? selector(state) : state);
  useStore.getState = () => state;
  return { default: useStore };
});

const KEYBOARD_MEDIA = '(hover: hover) and (pointer: fine)';

function cssText() {
  return [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');
}

describe('search empty state: the "/" hint', () => {
  it('is hidden by default and shown only under hover + fine pointer', () => {
    renderWithProviders(<SearchResults />, { route: '/search' });
    const hint = screen.getByText('Press / from anywhere to focus search');
    // jsdom applies no @media rule, so this is what a phone gets.
    expect(getComputedStyle(hint).display).toBe('none');
    // And the rule that brings it back is the keyboard one, on this element.
    const cls = [...hint.classList].find((c) => c.startsWith('css-'));
    const css = cssText().replace(/\s+/g, ' ');
    const rule = new RegExp(`@media ${KEYBOARD_MEDIA.replace(/[()]/g, '\\$&')} ?\\{ ?\\.${cls}\\{display:block;\\}`);
    expect(css).toMatch(rule);
  });
});
