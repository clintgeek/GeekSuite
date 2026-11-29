/**
 * Upcoming, 2026-11-29: on a phone the day is a heading line above its rows
 * (§10), and you can add from here (§11).
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { createTodoTheme } from '../../theme/theme';
import { filterByTag } from '../../utils/penViews';
import { setDevice, resetDevice } from '../tablet/device';

process.env.TZ = 'America/Chicago';
const pen = {};
vi.mock('../../context/PenContext', () => ({ usePen: () => pen }));
vi.mock('../../hooks/usePinnedTags', () => ({ default: () => ({ pinned: [], toggle: vi.fn(), setPinned: vi.fn(), loaded: true }) }));
const { default: UpcomingPage } = await import('../../pages/UpcomingPage');

const now = new Date(2026, 10, 29, 10, 0);
const t = (id, dueDate) => ({ id, content: `Draft the offsite agenda ${id}`, status: 'pending', tags: [], dueDate, hasDueTime: false, createdAt: '2026-11-01T00:00:00.000Z' });
const CORPUS = [t('a', '2026-11-30T00:00:00.000Z'), t('b', '2026-12-03T00:00:00.000Z')];

function setPen() {
  Object.keys(pen).forEach((k) => delete pen[k]);
  Object.assign(pen, {
    loaded: true, now, corpus: CORPUS, visible: filterByTag(CORPUS, null), settling: new Set(), tagFilter: null,
    setTagFilter: vi.fn(), setHelpOpen: vi.fn(), toggleDone: vi.fn(), moveTo: vi.fn(), moveToTomorrow: vi.fn(),
    remove: vi.fn(), save: vi.fn(), add: vi.fn(() => Promise.resolve({ id: 'n1' })), refresh: vi.fn(),
  });
}
const mount = () => render(<MemoryRouter><ThemeProvider theme={createTodoTheme('light')}><UpcomingPage /></ThemeProvider></MemoryRouter>);
afterEach(() => resetDevice());

describe('the day on a phone (§10)', () => {
  it('is a heading line above its rows, not a numeral column', () => {
    setDevice('phone');
    setPen();
    mount();
    const lines = [...document.querySelectorAll('[data-day-line]')];
    expect(lines.map((h) => h.textContent)).toEqual(['TomorrowMon 30 Nov', 'Thu 3 Dec']);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.getAttribute('aria-label')))
      .toEqual(['Tomorrow, Monday 30 November', 'Thursday 3 December']);
  });
  it('keeps the big numerals on a desktop', () => {
    setDevice('desktop');
    setPen();
    mount();
    expect(document.querySelector('[data-day-line]')).toBeNull();
    expect(screen.getByText('30')).toBeInTheDocument();
  });
});

describe('adding from Upcoming (§11)', () => {
  it('a phone has the docked add box; a line with no date is sent with none', async () => {
    setDevice('phone');
    setPen();
    mount();
    expect(document.querySelector('[data-add-dock]')).not.toBeNull();
    const box = screen.getByRole('textbox', { name: 'New task' });
    fireEvent.change(box, { target: { value: 'book the venue' } });
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
    expect(pen.add).toHaveBeenCalledWith(expect.objectContaining({ content: 'book the venue', dueDate: null }), expect.anything());
  });
  it('a desktop has it at the top of the page', () => {
    setDevice('desktop');
    setPen();
    mount();
    expect(document.querySelector('[data-add-sticky]')).not.toBeNull();
    expect(screen.getByRole('textbox', { name: 'New task' })).toBeInTheDocument();
  });
});
