import React from 'react';
import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../testUtils';
import NoteRow from '../../../components/notes/NoteRow';

/**
 * The row's pinned indicator: a quiet glyph with an accessible name
 * ("Pinned"), same visual weight as TypeIcon. The name must exist ONLY when
 * the note is pinned — this is what a screen reader announces, and it is
 * also how the mobile harness and the grouping tests probe for it.
 */

const note = (extra = {}) => ({
  id: 'n1',
  title: 'Roof quote',
  content: 'call back',
  type: 'markdown',
  tags: [],
  createdAt: '2026-09-20T12:00:00.000Z',
  updatedAt: '2026-09-20T12:00:00.000Z',
  ...extra,
});

describe('NoteRow — pinned indicator', () => {
  it('shows a "Pinned" glyph when the note is pinned', () => {
    renderWithProviders(<NoteRow note={note({ pinned: true })} />);
    expect(screen.getByRole('img', { name: 'Pinned' })).toBeInTheDocument();
  });

  it('shows no "Pinned" glyph when the note is not pinned', () => {
    renderWithProviders(<NoteRow note={note({ pinned: false })} />);
    expect(screen.queryByRole('img', { name: 'Pinned' })).not.toBeInTheDocument();
  });

  it('shows no "Pinned" glyph when the note carries no pinned field at all', () => {
    renderWithProviders(<NoteRow note={note()} />);
    expect(screen.queryByRole('img', { name: 'Pinned' })).not.toBeInTheDocument();
  });
});

// Overnight 2026-11-29: quick captures have no title, and a list of them read
// "Untitled" down the page. The row is named by its first words instead.
describe('NoteRow — a note with no title', () => {
  const untitled = (extra) => note({ title: '', content: undefined, ...extra });

  it('is named by its first words, and the preview does not repeat them', () => {
    renderWithProviders(<NoteRow note={untitled({ preview: 'call the roofer about the quote' })} />);
    expect(screen.queryByText('Untitled')).toBeNull();
    expect(screen.getAllByText('call the roofer about the quote')).toHaveLength(1);
  });

  it('a long one is cut at a word, and the preview carries on from there', () => {
    const words = 'Brown the butter first, then chill the dough overnight, and pull them while the centres still look soft';
    renderWithProviders(<NoteRow note={untitled({ preview: words })} />);
    expect(screen.getByText('Brown the butter first, then chill the dough overnight, and')).toBeInTheDocument();
    expect(screen.getByText('pull them while the centres still look soft')).toBeInTheDocument();
  });

  it('a handwritten one is named by its transcript', () => {
    renderWithProviders(<NoteRow note={untitled({ type: 'handwritten', preview: 'Milk, eggs, flour' })} />);
    expect(screen.getByText('Milk, eggs, flour')).toBeInTheDocument();
  });

  it('says "Untitled" only when there are no words at all', () => {
    renderWithProviders(<NoteRow note={untitled({ type: 'handwritten', preview: null })} />);
    expect(screen.getByText('Untitled')).toBeInTheDocument();
  });

  it('a note with a title keeps it, and its preview', () => {
    renderWithProviders(<NoteRow note={note({ content: undefined, preview: 'call back tomorrow' })} />);
    expect(screen.getByText('Roof quote')).toBeInTheDocument();
    expect(screen.getByText('call back tomorrow')).toBeInTheDocument();
  });
});
