import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useStickyFullscreen } from '../../hooks/useStickyFullscreen';

/**
 * Full screen stays on until it is turned off. The browser's own fullscreen
 * is a nicety on top: a tablet drops it on rotation, sleep, the clock.
 */

let nativeEl = null;
let desktop = false;
let grant = true;
let request;
let exit;

/** The browser took fullscreen away (rotation, sleep, Escape): not our doing. */
const browserDrops = () => act(() => {
  nativeEl = null;
  document.dispatchEvent(new Event('fullscreenchange'));
});
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

function Probe() {
  const { on, toggle } = useStickyFullscreen();
  return (
    <div>
      <output data-testid="on">{String(on)}</output>
      <button type="button" data-fullscreen-toggle="" onClick={toggle}>toggle</button>
      <div data-testid="page">page</div>
    </div>
  );
}

const press = async () => { fireEvent.click(screen.getByText('toggle')); await flush(); };
const isOn = () => screen.getByTestId('on').textContent === 'true';

beforeEach(() => {
  nativeEl = null;
  desktop = false;
  grant = true;
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => nativeEl });
  request = vi.fn(() => {
    if (!grant) return Promise.reject(new Error('refused'));
    nativeEl = document.documentElement;
    document.dispatchEvent(new Event('fullscreenchange'));
    return Promise.resolve();
  });
  exit = vi.fn(() => {
    nativeEl = null;
    document.dispatchEvent(new Event('fullscreenchange'));
    return Promise.resolve();
  });
  document.documentElement.requestFullscreen = request;
  document.exitFullscreen = exit;
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: desktop && query.includes('pointer: fine'),
    media: query,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  delete document.documentElement.requestFullscreen;
  delete document.exitFullscreen;
  delete document.fullscreenElement;
});

describe('useStickyFullscreen', () => {
  it('turning it on asks the browser for fullscreen on the whole document', async () => {
    render(<Probe />);
    await press();
    expect(isOn()).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    expect(nativeEl).toBe(document.documentElement);
  });

  it('on a tablet, the browser dropping fullscreen does not turn it off', async () => {
    render(<Probe />);
    await press();
    browserDrops();
    expect(isOn()).toBe(true);
  });

  it('the next touch asks the browser for fullscreen again', async () => {
    render(<Probe />);
    await press();
    browserDrops();
    fireEvent.pointerUp(screen.getByTestId('page'));
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    expect(nativeEl).toBe(document.documentElement);
    expect(isOn()).toBe(true);
  });

  it('a touch while the browser is still fullscreen asks for nothing', async () => {
    render(<Probe />);
    await press();
    fireEvent.pointerUp(screen.getByTestId('page'));
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('the toggle turns it off and leaves the browser\'s fullscreen', async () => {
    render(<Probe />);
    await press();
    await press();
    expect(isOn()).toBe(false);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(nativeEl).toBe(null);
  });

  it('after the browser dropped it, the toggle still turns it off, and a touch does not bring it back', async () => {
    render(<Probe />);
    await press();
    browserDrops();
    // The press on the toggle itself is never "ask again".
    fireEvent.pointerUp(screen.getByText('toggle'));
    await press();
    expect(isOn()).toBe(false);
    fireEvent.pointerUp(screen.getByTestId('page'));
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('a browser with no fullscreen (an iPhone) still gets the mode, and is not asked on every touch', async () => {
    grant = false;
    render(<Probe />);
    await press();
    expect(isOn()).toBe(true);
    fireEvent.pointerUp(screen.getByTestId('page'));
    fireEvent.pointerUp(screen.getByTestId('page'));
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('on a desktop, Escape (the browser leaving fullscreen in view) turns it off', async () => {
    desktop = true;
    render(<Probe />);
    await press();
    browserDrops();
    expect(isOn()).toBe(false);
  });

  it('leaving the editor leaves the browser\'s fullscreen', async () => {
    const view = render(<Probe />);
    await press();
    view.unmount();
    expect(exit).toHaveBeenCalledTimes(1);
  });
});
