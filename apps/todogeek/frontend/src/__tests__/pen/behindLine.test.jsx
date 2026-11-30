/**
 * The line above a list that could not be re-read (DOCS/OFFLINE_PLAN.md A3):
 * it says the list is the device's copy and from when, and offers "Try now".
 * Nothing when the list is current.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createTodoTheme } from '../../theme/theme';

let pen = null;

const { PenBehindLine } = await import('../../components/pen/PenPage');

const draw = () => render(<ThemeProvider theme={createTodoTheme('light')}><PenBehindLine pen={pen} /></ThemeProvider>);

afterEach(() => { pen = null; cleanup(); });

describe('PenBehindLine', () => {
  it('a list that is behind says so, with the time it was read', () => {
    pen = { behind: true, listAsOf: new Date(2026, 10, 30, 14, 2).getTime(), refresh: vi.fn() };
    draw();
    const line = screen.getByRole('status');
    expect(line.textContent).toMatch(/^Can’t reach TodoGeek\. Showing your list from /);
    expect(line.hasAttribute('data-list-behind')).toBe(true);
  });

  it('"Try now" re-reads the list', () => {
    pen = { behind: true, listAsOf: 1, refresh: vi.fn() };
    draw();
    fireEvent.click(screen.getByRole('button', { name: 'Try now' }));
    expect(pen.refresh).toHaveBeenCalledTimes(1);
  });

  it('a current list says nothing', () => {
    pen = { behind: false, listAsOf: 1, refresh: vi.fn() };
    draw();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('no pen (signed out, the loading fallback): nothing, and no crash', () => {
    pen = null;
    draw();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
