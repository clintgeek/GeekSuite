/**
 * The detail sheet (/game/:id) as a whole — SUITE_REVIEW_2026-11 GameGeek:
 *   - S-D2: no hours and no sessions anywhere on it, and no Log session action;
 *   - finding 4's landmine: the sheet IS a route, so it must not take its own
 *     Back entry (backToClose={false}). With one, Back ran `close` — a push to
 *     the library — and every later Back landed on /game/:id again.
 *   - S-D1: the delete dialog says it is for everyone, that Playnite won't
 *     bring it back, and that Settings can restore it.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { MockedProvider } from '@apollo/client/testing';
import { InMemoryCache } from '@apollo/client';
import { Route, Routes } from 'react-router-dom';
import GameDetail from '../../views/detail/GameDetail';
import { GET_GAME } from '../../graphql/queries';
import { GAME_TYPE_POLICIES } from '../../graphql/cachePolicies';
import { makeDetailGame } from '../fixtures';
import { renderWithProviders } from '../testUtils';

vi.mock('../../api/rest', () => ({
  getGameMedia: vi.fn(() => new Promise(() => {})),
  applyMetadataCandidate: vi.fn(),
  deleteCover: vi.fn(),
  fetchCover: vi.fn(),
  refreshGameMetadata: vi.fn(),
  unlinkMetadata: vi.fn(),
  uploadCover: vi.fn(),
}));

const game = makeDetailGame({
  household: [{ __typename: 'GameHouseholdEntry', userId: 'u2', displayName: 'Heather', shelf: 'finished', rating: 5 }],
  me: {
    ...makeDetailGame().me,
    playthroughs: [
      { __typename: 'GamePlaythrough', id: 'p1', startedAt: '2026-01-01T00:00:00.000Z', finishedAt: null, platform: 'switch', difficulty: null, completion: null, notes: '' },
    ],
  },
});

function renderDetail() {
  const mocks = [{ request: { query: GET_GAME, variables: { id: 'g1' } }, result: { data: { game } }, maxUsageCount: 5 }];
  return renderWithProviders(
    <Routes>
      <Route path="/game/:id" element={<GameDetail />} />
    </Routes>,
    {
      initialEntries: ['/game/g1'],
      wrapper: ({ children }) => (
        <MockedProvider mocks={mocks} cache={new InMemoryCache({ typePolicies: GAME_TYPE_POLICIES })}>
          {children}
        </MockedProvider>
      ),
    }
  );
}

// The whole sheet mounts here (MUI, Apollo, every section): give it room on a
// loaded machine rather than the 1 s findBy default.
const SLOW = { timeout: 15000 };

describe('GameDetail', { timeout: 60000 }, () => {
  afterEach(() => vi.clearAllMocks());

  it('has no Log session action, no sessions section and no hours anywhere (S-D2)', async () => {
    renderDetail();
    const bar = await screen.findByTestId('detail-actions', {}, SLOW);
    expect(within(bar).getAllByRole('button')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /log session/i })).toBeNull();
    expect(screen.queryByRole('heading', { name: /sessions/i })).toBeNull();
    expect(screen.getByText('Heather')).toBeInTheDocument();
    const text = document.body.textContent;
    expect(text).not.toMatch(/\bhours?\b/i);
    expect(text).not.toMatch(/\d+(\.\d+)? h\b/);
  });

  it('takes no Back entry of its own: it is a route, so Back already closes it', async () => {
    renderDetail();
    await screen.findByTestId('detail-actions', {}, SLOW);
    expect(window.history.state?.__geekBack ?? []).toEqual([]);
  });

  it('the delete dialog says who loses it, that Playnite will not bring it back, and where to restore it', async () => {
    renderDetail();
    await screen.findByTestId('detail-actions', {}, SLOW);
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('button', { name: /delete/i }, SLOW));
    const dialog = await screen.findByRole('dialog', { name: /delete this game/i }, SLOW);
    expect(dialog).toHaveTextContent(/for everyone in the household/i);
    expect(dialog).toHaveTextContent(/Playnite won.t bring it back/i);
    expect(dialog).toHaveTextContent(/Settings → Deleted games/);
  });

  it('the Shelf button wears the shelf\'s own icon and the word Shelf, and clears the close button (review 2026-11-18 #2, #6)', async () => {
    renderDetail();
    const bar = await screen.findByTestId('detail-actions', {}, SLOW);
    const shelf = within(bar).getByRole('button', { name: 'Shelf: Playing. Change' });
    expect(shelf.querySelector('[data-shelf-icon]')).toHaveAttribute('data-shelf-icon', 'playing');
    // Pinned, the bar runs under the sheet's 44px close at the top right.
    expect(bar).toHaveStyle({ paddingRight: '56px' });
    // One shelf control on the sheet: the bar's. The old "My shelf" panel's
    // Change button was a second one a screen below (2026-11-29).
    expect(screen.queryByRole('heading', { name: 'My shelf' })).toBeNull();
    expect(screen.queryByRole('button', { name: /change shelf/i })).toBeNull();
    expect(screen.getAllByRole('button', { name: /shelf/i })).toHaveLength(1);
  });

  it('on a phone your take (rating, favourite, progress) and notes come before the media strip (review 2026-11-18 #5)', async () => {
    const original = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: true, media: query, onchange: null,
      addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    });
    try {
      renderDetail();
      const sections = await screen.findByTestId('detail-sections', {}, SLOW);
      const headings = within(sections).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
      const at = (name) => headings.findIndex((h) => h === name);
      expect(at('My take')).toBe(0);
      expect(at('Notes & review')).toBe(1);
      const media = headings.findIndex((h) => h === 'Media' || h === 'Links');
      expect(media).toBeGreaterThan(at('Notes & review'));
    } finally {
      window.matchMedia = original;
    }
  });

  it('a half-typed note survives the sheet crossing the md breakpoint (a tablet rotating)', async () => {
    const original = window.matchMedia;
    let wide = true;
    const listeners = new Set();
    window.matchMedia = (query) => ({
      // Only the down('md') style queries flip; a "phone" is !wide.
      get matches() {
        return /max-width/.test(query) ? !wide : wide;
      },
      media: query, onchange: null,
      addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn),
      addEventListener: (_e, fn) => listeners.add(fn), removeEventListener: (_e, fn) => listeners.delete(fn),
      dispatchEvent: () => false,
    });
    try {
      renderDetail();
      const notes = await screen.findByRole('textbox', { name: 'Notes' }, SLOW);
      fireEvent.change(notes, { target: { value: 'Stuck on the third boss' } });
      act(() => {
        wide = false;
        listeners.forEach((fn) => fn({ matches: true }));
      });
      expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('Stuck on the third boss');
    } finally {
      window.matchMedia = original;
    }
  });
});
