/**
 * The read-only viewer opens a cached note at once.
 *
 * Its query is `cache-and-network`, and Apollo 3 keeps `loading` true while it
 * re-checks a note it already has. The viewer used to return "Loading note..."
 * whenever `loading` was true, so every open of a cached note flashed it (and
 * offline it stayed). NotePage had the same bug and was fixed in review
 * 2026-11 (3.1, notePageCacheFirst.test.jsx); the viewer under it was not.
 *
 * Real Apollo here: a prefilled cache and a network answer that never
 * arrives, so the revalidation is still in flight while we look.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MockedProvider } from '@apollo/client/testing';
import { InMemoryCache } from '@apollo/client';
import { GeekToastProvider } from '@geeksuite/ui';
import { createNoteTheme } from '../../../theme/createAppTheme';
import { GET_NOTE_BY_ID } from '../../../graphql/queries';
import NoteViewer from '../../../components/NoteViewer';

const NOTE = {
  __typename: 'Note',
  id: 'n1',
  title: 'Roof leak',
  content: 'Patch the flashing.',
  type: 'markdown',
  tags: [],
  isLocked: false,
  isEncrypted: false,
  pinned: false,
  pinnedAt: null,
  createdAt: '2026-09-01T10:00:00.000Z',
  updatedAt: '2026-09-02T10:00:00.000Z',
};

function renderViewer({ cached }) {
  const cache = new InMemoryCache();
  if (cached) cache.writeQuery({ query: GET_NOTE_BY_ID, variables: { id: 'n1' }, data: { note: NOTE } });
  // The network answer never comes back during the test: revalidation in flight.
  const mocks = [{ request: { query: GET_NOTE_BY_ID, variables: { id: 'n1' } }, result: { data: { note: NOTE } }, delay: 1e9 }];
  return render(
    <ThemeProvider theme={createNoteTheme('light')}>
      <MockedProvider mocks={mocks} cache={cache}>
        <GeekToastProvider>
          <MemoryRouter initialEntries={['/notes/n1']}>
            <Routes>
              <Route path="/notes/:id" element={<NoteViewer />} />
            </Routes>
          </MemoryRouter>
        </GeekToastProvider>
      </MockedProvider>
    </ThemeProvider>
  );
}

describe('NoteViewer: cache first', () => {
  it('shows the cached note while the network re-checks it, not "Loading note..."', () => {
    renderViewer({ cached: true });
    expect(screen.queryByText(/loading note/i)).toBeNull();
    expect(screen.getAllByText('Roof leak').length).toBeGreaterThan(0);
  });

  it('still says "Loading note..." when there is nothing to show yet', () => {
    renderViewer({ cached: false });
    expect(screen.getByText(/loading note/i)).toBeInTheDocument();
  });
});
