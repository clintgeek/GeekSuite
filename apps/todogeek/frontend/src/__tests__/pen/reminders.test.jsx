/**
 * Reminders you can see (2026-11-29, UX review §4): a bell on a timed row when
 * this device has reminders on; one "Turn on reminders" offer, once per
 * device; Done / Tomorrow on the notification, done in the app.
 */
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { createTodoTheme } from '../../theme/theme';
import { filterByTag } from '../../utils/penViews';
import { OFFER_KEY, publishReminders, resetReminders } from '../../hooks/reminderStatus';

process.env.TZ = 'America/Chicago';
const pen = {};
vi.mock('../../context/PenContext', () => ({ usePen: () => pen }));
vi.mock('../../hooks/usePinnedTags', () => ({ default: () => ({ pinned: [], toggle: vi.fn(), setPinned: vi.fn(), loaded: true }) }));
vi.mock('../../hooks/useDailyOrder', () => ({ default: () => ({ ids: [], loaded: true, save: vi.fn() }) }));
const { default: TodayPage } = await import('../../pages/TodayPage');
const { default: PenRow } = await import('../../components/pen/PenRow');
const { default: AddBox } = await import('../../components/pen/AddBox');
const { default: InlineEditor } = await import('../../components/pen/InlineEditor');
const { PrivacyProvider } = await import('../../context/PrivacyContext');

const theme = createTodoTheme('light');
const now = new Date(2026, 10, 29, 10, 0);
const t = (over = {}) => ({
  id: 't1', content: 'Call Dana', status: 'pending', tags: [], createdAt: '2026-11-01T00:00:00.000Z',
  dueDate: new Date(2026, 10, 29, 14, 0).toISOString(), hasDueTime: true, ...over,
});
const row = (task, props = {}) => render(
  <ThemeProvider theme={theme}><PrivacyProvider><ul><PenRow task={task} now={now} {...props} /></ul></PrivacyProvider></ThemeProvider>,
);

beforeEach(() => {
  resetReminders();
  try { window.localStorage.removeItem(OFFER_KEY); } catch { /* none */ }
});

describe('the bell', () => {
  it('sits beside the time of an open, timed task when this device has reminders on', () => {
    row(t(), { remindOn: true });
    const bell = screen.getByRole('img', { name: 'Reminder' });
    expect(bell.closest('[data-row-when]')).not.toBeNull();
  });
  it('is not drawn with reminders off, on a task with no time, on a late one, or on Done', () => {
    const cases = [
      [t(), { remindOn: false }],
      [t({ dueDate: '2026-11-29T00:00:00.000Z', hasDueTime: false }), { remindOn: true }],
      [t({ dueDate: new Date(2026, 10, 27, 14, 0).toISOString() }), { remindOn: true }],
      [t({ status: 'completed' }), { remindOn: true, context: 'done' }],
    ];
    for (const [task, props] of cases) {
      const { unmount } = row(task, props);
      expect(document.querySelector('[data-bell-mark]')).toBeNull();
      unmount();
    }
  });
});

describe('the one-time offer', () => {
  const mountBox = () => render(
    <ThemeProvider theme={theme}><AddBox now={now} onAdd={vi.fn(() => Promise.resolve({ id: 'n1' }))} onHelp={vi.fn()} /></ThemeProvider>,
  );
  const add = async (text) => {
    const box = screen.getByRole('textbox', { name: 'New task' });
    fireEvent.change(box, { target: { value: text } });
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
  };

  it('shows under the add box after a task with a time is added, while this device has reminders off', async () => {
    const enable = vi.fn();
    act(() => publishReminders({ status: 'off', enable }));
    mountBox();
    await add('call Dana tomorrow');
    expect(document.querySelector('[data-reminder-offer]')).toBeNull();
    await add('call Dana tomorrow 2pm');
    fireEvent.click(screen.getByRole('button', { name: /turn on reminders for this/i }));
    expect(enable).toHaveBeenCalled();
    expect(window.localStorage.getItem(OFFER_KEY)).toBe('1');
    expect(document.querySelector('[data-reminder-offer]')).toBeNull();
  });

  it('"Not now" puts it away for good on this device', async () => {
    act(() => publishReminders({ status: 'off', enable: vi.fn() }));
    const { unmount } = mountBox();
    await add('dentist friday 9am');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(document.querySelector('[data-reminder-offer]')).toBeNull();
    unmount();
    mountBox();
    await add('dentist friday 10am');
    expect(document.querySelector('[data-reminder-offer]')).toBeNull();
  });

  it('is never offered when reminders are on, blocked, or not possible here', async () => {
    for (const status of ['on', 'denied', 'unsupported', 'loading']) {
      act(() => publishReminders({ status, enable: vi.fn() }));
      const { unmount } = mountBox();
      await add('dentist friday 9am');
      expect(document.querySelector('[data-reminder-offer]'), status).toBeNull();
      unmount();
    }
  });

  it('shows in the editor when a time is given to a task', () => {
    act(() => publishReminders({ status: 'off', enable: vi.fn() }));
    render(<ThemeProvider theme={theme}><InlineEditor task={t({ dueDate: '2026-11-29T00:00:00.000Z', hasDueTime: false })} onSave={vi.fn()} onCancel={vi.fn()} /></ThemeProvider>);
    expect(document.querySelector('[data-reminder-offer]')).toBeNull();
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '15:00' } });
    expect(screen.getByRole('button', { name: /turn on reminders for this/i })).toBeInTheDocument();
  });

  it('survives storage that throws (private window)', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    act(() => publishReminders({ status: 'off', enable: vi.fn() }));
    render(<ThemeProvider theme={theme}><InlineEditor task={t({ dueDate: '2026-11-29T00:00:00.000Z', hasDueTime: false })} onSave={vi.fn()} onCancel={vi.fn()} /></ThemeProvider>);
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '15:00' } });
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'Not now' }))).not.toThrow();
    get.mockRestore();
    set.mockRestore();
  });
});

describe('the notification (public/push-sw.js)', () => {
  function loadWorker() {
    const handlers = {};
    const clients = { matchAll: vi.fn(() => Promise.resolve([])), openWindow: vi.fn(() => Promise.resolve()) };
    const registration = { scope: 'https://todogeek.example/', showNotification: vi.fn(() => Promise.resolve()) };
    const fakeSelf = { addEventListener: (type, fn) => { handlers[type] = fn; }, registration, clients };
    const src = fs.readFileSync(path.resolve(__dirname, '../../../public/push-sw.js'), 'utf8');
    // eslint-disable-next-line no-new-func
    new Function('self', src)(fakeSelf);
    return { handlers, clients, registration };
  }
  const waited = async (fn) => { let p; fn((x) => { p = x; }); await p; };

  it('carries Done and Tomorrow buttons and the task id', async () => {
    const { handlers, registration } = loadWorker();
    const data = { json: () => ({ title: 'Call Dana', dueDate: '2026-11-29T20:00:00.000Z', taskId: 'virtual_m1_99', url: '/today' }) };
    await waited((keep) => handlers.push({ data, waitUntil: keep }));
    const [, options] = registration.showNotification.mock.calls[0];
    expect(options.actions.map((a) => [a.action, a.title])).toEqual([['done', 'Done'], ['tomorrow', 'Tomorrow']]);
    expect(options.data.taskId).toBe('virtual_m1_99');
  });

  it('a button opens the app to do it; a tap opens the task', async () => {
    const { handlers, clients } = loadWorker();
    const notification = { close: vi.fn(), data: { url: '/today', taskId: 'virtual_m1_99' } };
    await waited((keep) => handlers.notificationclick({ action: 'done', notification, waitUntil: keep }));
    expect(clients.openWindow).toHaveBeenLastCalledWith('/today?task=virtual_m1_99&act=done');
    await waited((keep) => handlers.notificationclick({ action: 'tomorrow', notification, waitUntil: keep }));
    expect(clients.openWindow).toHaveBeenLastCalledWith('/today?task=virtual_m1_99&act=tomorrow');
    await waited((keep) => handlers.notificationclick({ action: '', notification, waitUntil: keep }));
    expect(clients.openWindow).toHaveBeenLastCalledWith('/today?task=virtual_m1_99');
  });
});

describe('Today does what the notification asked', () => {
  const realMatchMedia = window.matchMedia;
  afterEach(() => { window.matchMedia = realMatchMedia; });
  function setPen(corpus) {
    Object.keys(pen).forEach((k) => delete pen[k]);
    Object.assign(pen, {
      loaded: true, now, corpus, visible: filterByTag(corpus, null), settling: new Set(), tagFilter: null,
      setTagFilter: vi.fn(), setHelpOpen: vi.fn(), toggleDone: vi.fn(), moveTo: vi.fn(), moveToTomorrow: vi.fn(),
      removeDates: vi.fn(), remove: vi.fn(), save: vi.fn(), add: vi.fn(), refresh: vi.fn(),
    });
  }
  let where = '';
  const Where = () => { where = useLocation().search; return null; };
  const at = (url) => render(
    <MemoryRouter initialEntries={[url]}><ThemeProvider theme={theme}><TodayPage /><Where /></ThemeProvider></MemoryRouter>,
  );

  it('Done ticks the task, once, and leaves the address clean', () => {
    setPen([t()]);
    at('/today?task=t1&act=done');
    expect(pen.toggleDone).toHaveBeenCalledTimes(1);
    expect(pen.toggleDone).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
    expect(where).toBe('');
  });
  it('Tomorrow moves it', () => {
    setPen([t()]);
    at('/today?task=t1&act=tomorrow');
    expect(pen.moveToTomorrow).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
    expect(pen.toggleDone).not.toHaveBeenCalled();
  });
  it('a tap opens the task; an id not on the list does nothing', () => {
    setPen([t()]);
    const { unmount } = at('/today?task=t1');
    expect(screen.getByRole('form', { name: 'Edit Call Dana' })).toBeInTheDocument();
    unmount();
    setPen([t()]);
    at('/today?task=gone&act=done');
    expect(pen.toggleDone).not.toHaveBeenCalled();
  });
  it('an already-finished task is not un-ticked by Done', () => {
    setPen([t({ status: 'completed' })]);
    at('/today?task=t1&act=done');
    expect(pen.toggleDone).not.toHaveBeenCalled();
  });
});
