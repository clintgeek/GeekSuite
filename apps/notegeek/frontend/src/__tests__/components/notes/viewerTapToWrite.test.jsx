/**
 * The read-only viewer, overnight 2026-11-29: a tap on the text opens the
 * editor with the caret there (utils/tapToWrite.js), Back returns to where
 * the note was opened from, and the actions are one labelled Edit plus the
 * editor's ⋯ menu.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import { ThemeProvider } from '@mui/material/styles';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { MockedProvider } from '@apollo/client/testing';
import { GeekToastProvider } from '@geeksuite/ui';
import { createNoteTheme } from '../../../theme/createAppTheme';
import { GET_NOTE_BY_ID } from '../../../graphql/queries';
import { NOTE_ARCHIVE_STATE } from '../../../graphql/archive';
import NoteViewer from '../../../components/NoteViewer';
import { caretFromTap, rehypeSourceOffsets } from '../../../utils/tapToWrite';

const CONTENT = '## Roadmap\n\nDraft agenda for the session.\n\n- Ship the mobile pass\n- [ ] Close out CSRF\n\nSee [the doc](https://example.com/doc).';

const NOTE = {
  __typename: 'Note',
  id: 'n1',
  title: 'Q3 roadmap',
  content: CONTENT,
  type: 'markdown',
  tags: [],
  isLocked: false,
  isEncrypted: false,
  pinned: false,
  pinnedAt: null,
  createdAt: '2026-09-01T10:00:00.000Z',
  updatedAt: '2026-09-02T10:00:00.000Z',
};

const mocks = [
  { request: { query: GET_NOTE_BY_ID, variables: { id: 'n1' } }, result: { data: { note: NOTE } }, maxUsageCount: 5 },
  {
    request: { query: NOTE_ARCHIVE_STATE, variables: { id: 'n1' } },
    result: { data: { note: { __typename: 'Note', id: 'n1', archived: false, archivedAt: null, deletedAt: null } } },
    maxUsageCount: 5,
  },
];

function EditProbe() {
  const location = useLocation();
  return <div data-testid="editor-route">{JSON.stringify(location.state)}</div>;
}

function renderViewer(initialEntries = ['/notes/n1'], initialIndex) {
  return render(
    <ThemeProvider theme={createNoteTheme('light')}>
      <MockedProvider mocks={mocks}>
        <GeekToastProvider>
          <MemoryRouter initialEntries={initialEntries} initialIndex={initialIndex}>
            <Routes>
              <Route path="/notes/:id" element={<NoteViewer />} />
              <Route path="/notes/:id/edit" element={<EditProbe />} />
              <Route path="/notes" element={<div data-testid="all-notes" />} />
              <Route path="/search" element={<div data-testid="search-page" />} />
            </Routes>
          </MemoryRouter>
        </GeekToastProvider>
      </MockedProvider>
    </ThemeProvider>
  );
}

// The rendered note (the print copy, hidden on screen, repeats its words).
const sheet = async () => {
  await screen.findAllByText('Draft agenda for the session.');
  return within(document.querySelector('[data-tap-to-write]'));
};

const caretOf = () => JSON.parse(screen.getByTestId('editor-route').textContent).caret;

describe('caretFromTap', () => {
  const src = '## Roadmap\n\n- [ ] Close out CSRF\n\nPlain words here.';
  it('skips the block\'s leading markup, then counts the rendered characters', () => {
    const h = src.indexOf('## Roadmap');
    expect(caretFromTap(src, h, h + 10, 4)).toBe(h + 3 + 4); // "Road|map"
    const li = src.indexOf('- [ ] Close');
    expect(src.slice(caretFromTap(src, li, li + 20, 6))).toMatch(/^out CSRF/);
    const p = src.indexOf('Plain');
    expect(caretFromTap(src, p, src.length, 6)).toBe(p + 6);
  });

  it('puts the caret at the end of the block when the browser cannot say where the tap was', () => {
    const p = src.indexOf('Plain');
    expect(caretFromTap(src, p, src.length, null)).toBe(src.length);
  });

  it('never leaves the block or the text', () => {
    expect(caretFromTap(src, 0, 10, 500)).toBe(10);
    expect(caretFromTap(src, -5, 9999, null)).toBe(src.length);
  });
});

describe('rehypeSourceOffsets', () => {
  it('writes each block\'s source range onto it', () => {
    const html = renderToStaticMarkup(
      <ReactMarkdown rehypePlugins={[rehypeSourceOffsets]}>{'# Hi\n\nSecond para.'}</ReactMarkdown>
    );
    expect(html).toContain('<h1 data-src-start="0" data-src-end="4">Hi</h1>');
    expect(html).toContain('<p data-src-start="6" data-src-end="18">Second para.</p>');
  });
});

describe('NoteViewer: tap to write', () => {
  it('a tap on a paragraph opens the editor with the caret in that paragraph', async () => {
    renderViewer();
    fireEvent.click((await sheet()).getByText('Draft agenda for the session.'));
    await screen.findByTestId('editor-route');
    // jsdom cannot say where in the line the tap was: the end of the block.
    const end = CONTENT.indexOf('Draft agenda for the session.') + 'Draft agenda for the session.'.length;
    expect(caretOf()).toBe(end);
  });

  it('a tap on a list item lands in that item', async () => {
    renderViewer();
    fireEvent.click((await sheet()).getByText('Ship the mobile pass'));
    await screen.findByTestId('editor-route');
    const end = CONTENT.indexOf('- Ship the mobile pass') + '- Ship the mobile pass'.length;
    expect(caretOf()).toBe(end);
  });

  it('a link is followed, not edited', async () => {
    renderViewer();
    const link = (await sheet()).getByRole('link', { name: 'the doc' });
    // jsdom does not navigate an external href; what matters is that the
    // viewer did not open the editor.
    fireEvent.click(link);
    expect(screen.queryByTestId('editor-route')).toBeNull();
  });

  it('Edit opens the editor with the caret at the end of the note', async () => {
    renderViewer();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await screen.findByTestId('editor-route');
    expect(caretOf()).toBe(CONTENT.length);
  });
});

describe('NoteViewer: Back', () => {
  it('goes back to where the note was opened from', async () => {
    renderViewer(['/search', '/notes/n1'], 1);
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.getByTestId('search-page')).toBeInTheDocument());
  });

  it('goes to all notes when the note was opened straight from its address', async () => {
    renderViewer(['/notes/n1']);
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.getByTestId('all-notes')).toBeInTheDocument());
  });
});
