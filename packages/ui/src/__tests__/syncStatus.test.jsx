// @vitest-environment jsdom
/**
 * GeekSyncStatus: the line an app shows while it draws the copy it kept on
 * the device (DOCS/OFFLINE_PLAN.md §3.1). It must say what is on screen and
 * how old it is.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { GeekSyncStatus, savedAtWords, syncStatusWords } from '../feedback/GeekSyncStatus.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const at = (y, m, d, h, min) => new Date(y, m - 1, d, h, min).getTime();
const NOW = at(2026, 11, 30, 18, 30);

describe('savedAtWords', () => {
  it('today: just the time', () => {
    expect(savedAtWords(at(2026, 11, 30, 14, 2), NOW, 'en-US')).toBe('2:02 PM');
  });
  it('yesterday says so, even when it is less than 24 hours ago', () => {
    expect(savedAtWords(at(2026, 11, 29, 23, 50), at(2026, 11, 30, 0, 10), 'en-US')).toBe('yesterday, 11:50 PM');
  });
  it('older: the date', () => {
    expect(savedAtWords(at(2026, 11, 26, 9, 0), NOW, 'en-US')).toBe('Nov 26');
  });
  it('no time known: nothing', () => {
    expect(savedAtWords(undefined, NOW)).toBe('');
    expect(savedAtWords(null, NOW)).toBe('');
  });
});

describe('syncStatusWords', () => {
  it('names the app, what is showing and when it was saved', () => {
    expect(syncStatusWords({ appName: 'TodoGeek', what: 'your list', savedAt: at(2026, 11, 30, 14, 2), now: NOW, locale: 'en-US' }))
      .toBe('Can’t reach TodoGeek. Showing your list from 2:02 PM.');
  });
  it('no time known: still says it is a copy', () => {
    expect(syncStatusWords({ appName: 'NoteGeek', what: 'your notes' })).toBe('Can’t reach NoteGeek. Showing your notes.');
  });
  it('counts changes waiting, singular and plural; zero says nothing', () => {
    const base = { appName: 'TodoGeek', what: 'your list', savedAt: at(2026, 11, 30, 14, 2), now: NOW, locale: 'en-US' };
    expect(syncStatusWords({ ...base, waiting: 1 })).toMatch(/ 1 change waiting\.$/);
    expect(syncStatusWords({ ...base, waiting: 3 })).toMatch(/ 3 changes waiting\.$/);
    expect(syncStatusWords({ ...base, waiting: 0 })).not.toMatch(/waiting/);
  });
});

describe('GeekSyncStatus', () => {
  let root;
  let container;
  const mount = async (ui) => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(ui); });
  };
  afterEach(async () => {
    await act(async () => { root?.unmount(); });
    container?.remove();
  });

  it('is a polite status with the sentence in it', async () => {
    await mount(<GeekSyncStatus appName="TodoGeek" what="your list" savedAt={at(2026, 11, 30, 14, 2)} now={NOW} locale="en-US" />);
    const line = container.querySelector('[role="status"]');
    expect(line.getAttribute('aria-live')).toBe('polite');
    expect(line.textContent).toBe('Can’t reach TodoGeek. Showing your list from 2:02 PM.');
    expect(container.querySelector('button')).toBeNull();
  });

  it('"Try now" calls onRetry', async () => {
    const onRetry = vi.fn();
    await mount(<GeekSyncStatus appName="TodoGeek" what="your list" onRetry={onRetry} />);
    const button = container.querySelector('button');
    expect(button.textContent).toBe('Try now');
    await act(async () => { button.click(); });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
