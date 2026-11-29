/**
 * Archive in the read-only viewer and the archived banner
 * (DOCS/COMPOSE_MANY_AND_ARCHIVE_SPEC.md U6, U8).
 *
 * MockedProvider WITH typenames here (unlike testUtils' default), so the
 * cache normalizes `Note:<id>` the way production does — the banner flipping
 * after Archive / Restore is the cache update under test, not a refetch.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MockedProvider } from '@apollo/client/testing';
import { GeekToastProvider } from '@geeksuite/ui';
import { createNoteTheme } from '../../../theme/createAppTheme';
import { GET_NOTE_BY_ID } from '../../../graphql/queries';
import { NOTE_ARCHIVE_STATE, ARCHIVE_NOTES, RESTORE_NOTES } from '../../../graphql/archive';
import NoteViewer from '../../../components/NoteViewer';

const NOTE = {
  __typename: 'Note',
  id: 'n1',
  title: 'Roof leak',
  content: '# Roof\n\nPatch the flashing.',
  type: 'markdown',
  tags: [],
  isLocked: false,
  isEncrypted: false,
  pinned: false,
  pinnedAt: null,
  createdAt: '2026-09-01T10:00:00.000Z',
  updatedAt: '2026-09-02T10:00:00.000Z',
};

const stateMock = (archived) => ({
  request: { query: NOTE_ARCHIVE_STATE, variables: { id: 'n1' } },
  result: { data: { note: { __typename: 'Note', id: 'n1', archived, archivedAt: archived ? '2026-10-08T12:00:00.000Z' : null, deletedAt: null } } },
  maxUsageCount: 5,
});
const noteMock = { request: { query: GET_NOTE_BY_ID, variables: { id: 'n1' } }, result: { data: { note: NOTE } }, maxUsageCount: 5 };

function renderViewer(mocks) {
  return render(
    <ThemeProvider theme={createNoteTheme('light')}>
      <MockedProvider mocks={mocks}>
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

beforeEach(() => { vi.clearAllMocks(); });

// The viewer's actions are in the same ⋯ menu as the editor's (overnight
// 2026-11-29); only Edit is a button of its own.
async function openMenu() {
  fireEvent.click(await screen.findByRole('button', { name: 'More note actions' }));
  return screen.findByRole('menu');
}

describe('an archived note opened directly', () => {
  it('shows "Archived <date>" with Restore, and Restore brings it back', async () => {
    const restored = vi.fn(() => ({ data: { restoreNotes: { __typename: 'ArchiveResult', ids: ['n1'], count: 1 } } }));
    renderViewer([
      noteMock,
      stateMock(true),
      { request: { query: RESTORE_NOTES, variables: { ids: ['n1'] } }, result: restored },
    ]);
    const banner = await waitFor(() => {
      const el = document.querySelector('[data-archived-banner]');
      if (!el) throw new Error('no banner yet');
      return el;
    });
    expect(banner).toHaveTextContent('Archived Oct 8, 2026');
    // The note itself is all there.
    expect(screen.getAllByText('Patch the flashing.').length).toBeGreaterThan(0);
    // The menu offers Restore, not Archive.
    const menu = await openMenu();
    expect(within(menu).getByRole('menuitem', { name: 'Restore from archive' })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Archive' })).toBeNull();
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(restored).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector('[data-archived-banner]')).toBeNull());
    expect(await screen.findByText('Restored 1 note')).toBeInTheDocument();
  });
});

describe('Archive from the viewer', () => {
  it('archives this note, the banner appears, and the toast has Undo', async () => {
    const archived = vi.fn(() => ({ data: { archiveNotes: { __typename: 'ArchiveResult', ids: ['n1'], count: 1 } } }));
    renderViewer([
      noteMock,
      stateMock(false),
      { request: { query: ARCHIVE_NOTES, variables: { ids: ['n1'] } }, result: archived },
    ]);
    await screen.findAllByText('Patch the flashing.');
    expect(document.querySelector('[data-archived-banner]')).toBeNull();
    const menu = await openMenu();
    fireEvent.click(await within(menu).findByRole('menuitem', { name: 'Archive' }));
    await waitFor(() => expect(archived).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector('[data-archived-banner]')).not.toBeNull());
    expect(await screen.findByText('Archived 1 note')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });
});

// Review 2026-11-20: a note in Recently deleted (opened from the bin's list,
// a [[link]] or history) is read-only; the banner's Restore is the action.
describe('a note in Recently deleted, opened directly', () => {
  it('shows the deleted banner and offers no Edit, Fold in, Archive or Delete', async () => {
    renderViewer([
      noteMock,
      {
        request: { query: NOTE_ARCHIVE_STATE, variables: { id: 'n1' } },
        result: { data: { note: { __typename: 'Note', id: 'n1', archived: false, archivedAt: null, deletedAt: '2026-11-19T12:00:00.000Z' } } },
        maxUsageCount: 5,
      },
    ]);
    await waitFor(() => {
      if (!document.querySelector('[data-deleted-banner]')) throw new Error('no banner yet');
    });
    expect(screen.getAllByText('Patch the flashing.').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    // Print is all the menu has left.
    const menu = await openMenu();
    expect(within(menu).getAllByRole('menuitem').map((el) => el.textContent.replace(/(⌘|Ctrl\+)P$/, '').trim()))
      .toEqual(['Print or save as PDF']);
  });

  it('a note that is not deleted keeps its actions', async () => {
    renderViewer([noteMock, stateMock(false)]);
    await screen.findAllByText('Patch the flashing.');
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    const menu = await openMenu();
    for (const name of ['Pin', 'Fold in new info', 'Print or save as PDF', 'Archive', 'Delete note']) {
      expect(await within(menu).findByRole('menuitem', { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    }
  });
});
