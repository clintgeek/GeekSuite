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

  it('behind, with changes waiting: the line counts them, and "Try now" also sends them', () => {
    pen = { behind: true, listAsOf: 1, waiting: 3, refresh: vi.fn(), sendWaiting: vi.fn() };
    draw();
    expect(screen.getByRole('status').textContent).toMatch(/3 changes waiting\./);
    fireEvent.click(screen.getByRole('button', { name: 'Try now' }));
    expect(pen.sendWaiting).toHaveBeenCalledTimes(1);
  });

  it('a current list with changes not yet sent says how many, and offers to send them', () => {
    pen = { behind: false, waiting: 1, refresh: vi.fn(), sendWaiting: vi.fn() };
    draw();
    expect(screen.getByRole('status').textContent).toMatch(/^1 change waiting to be sent\./);
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }));
    expect(pen.sendWaiting).toHaveBeenCalledTimes(1);
  });

  it('the session ended while changes waited: it says to sign in, and keeps the count', () => {
    pen = { behind: false, waiting: 2, needsSignIn: true };
    draw();
    expect(screen.getByRole('status').textContent).toBe('Sign in again to send 2 changes.');
  });

  it('a change the server refused is named with its reason, and can be tried again or discarded', () => {
    pen = {
      behind: false, waiting: 0,
      parked: [{ seq: 7, op: 'updateTask', label: 'Call the vet', error: 'Content is too long' }],
      retryChange: vi.fn(), discardChange: vi.fn(),
    };
    draw();
    expect(screen.getByRole('alert').textContent).toContain('Couldn’t change “Call the vet”: Content is too long');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(pen.retryChange).toHaveBeenCalledWith(7);
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(pen.discardChange).toHaveBeenCalledWith(7);
  });
});
