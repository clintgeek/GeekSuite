import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MessageListView } from '../MessageList.jsx';
import { PULL_AT, PULL_MAX, SLOP, gestureOf, pullOf, swipeThreshold } from '../useListGestures.js';

// DAILY_USE_SPEC D6 (swipe a row) and D7 (pull down to refresh).
describe('what a touch is taken for', () => {
  it('waits inside the slop, then decides once', () => {
    expect(gestureOf(SLOP - 1, SLOP - 1)).toBeNull();
    expect(gestureOf(40, 5)).toBe('swipe');
    expect(gestureOf(-40, 5)).toBe('swipe');
    expect(gestureOf(5, 40)).toBe('scroll');
    expect(gestureOf(5, 40, { atTop: true })).toBe('pull');
    expect(gestureOf(5, -40, { atTop: true })).toBe('scroll');
  });
  it('asks for a third of the row, between 48 and 120px', () => {
    expect(swipeThreshold(360)).toBe(120);
    expect(swipeThreshold(1200)).toBe(120);
    expect(swipeThreshold(240)).toBe(80);
    expect(swipeThreshold(90)).toBe(48);
  });
  it('brings the spinner down at half the finger, and no further than its stop', () => {
    expect(pullOf(0)).toBe(0);
    expect(pullOf(SLOP + 2 * PULL_AT)).toBe(PULL_AT);
    expect(pullOf(5000)).toBe(PULL_MAX);
  });
});

describe('gestures on the list', () => {
  const items = [
    { uid: 7, subject: 'Hall keys', from: [{ name: 'Dana', address: 'd@x' }], date: null, seen: true },
    { uid: 8, subject: 'Minutes', from: [{ name: 'Marco', address: 'm@x' }], date: null, seen: true },
  ];
  const base = { folder: 'INBOX', folders: [{ path: 'INBOX', name: 'INBOX' }], onFolder: () => {}, loading: false, error: '', onOpen: () => {}, onMore: () => {}, items, total: 2 };
  const touch = (x, y) => ({ touches: [{ clientX: x, clientY: y }] });
  const row = (uid) => document.querySelector(`[data-swipe="${uid}"]`);
  const drag = (el, from, to) => {
    fireEvent.touchStart(el, touch(...from));
    fireEvent.touchMove(el, touch(...to));
  };
  beforeEach(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 360 }); });

  it('files a row swiped far enough, and tells the owner which row and which way', async () => {
    const onSwipe = vi.fn(() => Promise.resolve());
    render(<MessageListView {...base} onRefresh={() => {}} swipe={{ right: 'archive', left: 'trash' }} onSwipe={onSwipe} />);
    const el = row(7).querySelector('[data-row]');
    drag(el, [100, 100], [260, 104]);
    expect(row(7).querySelector('[data-ground="archive"]')).not.toBeNull();
    expect(row(7).querySelector('[data-slide]').style.transform).toBe('translateX(160px)');
    await act(async () => { fireEvent.touchEnd(el); });
    expect(onSwipe).toHaveBeenCalledWith(items[0], 'archive');

    drag(row(8).querySelector('[data-row]'), [300, 100], [120, 96]);
    expect(row(8).querySelector('[data-ground="trash"]')).not.toBeNull();
    await act(async () => { fireEvent.touchEnd(row(8)); });
    expect(onSwipe).toHaveBeenLastCalledWith(items[1], 'trash');
  });
  it('lets a short swipe go, and does not open the letter on the tap that ends it', async () => {
    const onSwipe = vi.fn();
    const onOpen = vi.fn();
    render(<MessageListView {...base} onOpen={onOpen} onRefresh={() => {}} swipe={{ right: 'archive', left: 'trash' }} onSwipe={onSwipe} />);
    const el = row(7).querySelector('[data-row]');
    drag(el, [100, 100], [140, 100]);
    await act(async () => { fireEvent.touchEnd(el); });
    fireEvent.click(el);
    expect(onSwipe).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });
  it('leaves alone a direction the folder has no action for, a touch from the screen\'s edge, and a scroll', async () => {
    const onSwipe = vi.fn();
    render(<MessageListView {...base} onRefresh={() => {}} swipe={{ right: null, left: 'trash' }} onSwipe={onSwipe} />);
    const el = row(7).querySelector('[data-row]');
    drag(el, [100, 100], [300, 100]); // right: nothing here
    expect(row(7).querySelector('[data-ground]')).toBeNull();
    await act(async () => { fireEvent.touchEnd(el); });
    drag(el, [350, 100], [100, 100]); // from the edge: the system's Back
    expect(row(7).querySelector('[data-ground]')).toBeNull();
    await act(async () => { fireEvent.touchEnd(el); });
    drag(el, [200, 100], [190, 300]); // up and down
    fireEvent.touchMove(el, touch(20, 300)); // and then sideways: still the scroll it began as
    await act(async () => { fireEvent.touchEnd(el); });
    expect(onSwipe).not.toHaveBeenCalled();
  });
  it('does not swipe while picking, in a search, or where the owner gave no swipe', async () => {
    const onSwipe = vi.fn();
    const selection = { active: true, selected: new Set(), busy: false, can: {}, onStart: () => {}, onToggle: () => {}, onAll: () => {}, onNone: () => {}, onDone: () => {}, onAction: () => {} };
    const tryIt = async () => {
      const el = row(7).querySelector('[data-row]');
      drag(el, [100, 100], [300, 100]);
      await act(async () => { fireEvent.touchEnd(el); });
    };
    const { rerender } = render(<MessageListView {...base} onRefresh={() => {}} swipe={{ right: 'archive', left: 'trash' }} onSwipe={onSwipe} selection={selection} />);
    await tryIt();
    rerender(<MessageListView {...base} onRefresh={() => {}} swipe={{ right: 'archive', left: 'trash' }} onSwipe={onSwipe} search={{ query: 'q', total: 2 }} />);
    await tryIt();
    rerender(<MessageListView {...base} onRefresh={() => {}} onSwipe={onSwipe} />);
    await tryIt();
    expect(onSwipe).not.toHaveBeenCalled();
  });
  it('refreshes on a pull past the mark with the list at its top, and not on a short one', async () => {
    const onRefresh = vi.fn();
    render(<MessageListView {...base} onRefresh={onRefresh} />);
    const el = row(7).querySelector('[data-row]');
    drag(el, [100, 100], [102, 100 + SLOP + PULL_AT]); // half of it counts: short
    expect(document.querySelector('[data-pull]')).not.toBeNull();
    await act(async () => { fireEvent.touchEnd(el); });
    expect(onRefresh).not.toHaveBeenCalled();
    drag(el, [100, 100], [102, 100 + SLOP + 2 * PULL_AT]);
    await act(async () => { fireEvent.touchEnd(el); });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeNull();
  });
});
