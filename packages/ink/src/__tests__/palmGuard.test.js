import { describe, it, expect } from 'vitest';
import { createPalmGuard, PALM_PEN_NEAR_MS, SCROLL_MIN_GAP_PX } from '../palmGuard.js';

const make = () => {
  let t = 1000;
  const g = createPalmGuard({ now: () => t });
  const touch = (pointerId, x, y, extra = {}) => ({ pointerId, clientX: x, clientY: y, type: 'pointerdown', ...extra });
  return { g, touch, advance: (ms) => { t += ms; } };
};
const CAM = { x: 0, y: -500, z: 0.5 };

describe('palmGuard', () => {
  it('two small fingers apart may scroll', () => {
    const { g, touch } = make();
    g.touchDown(touch(1, 100, 100), CAM);
    g.touchDown(touch(2, 100 + SCROLL_MIN_GAP_PX, 100), CAM);
    expect(g.twoFingerScroll()).toBe(true);
  });
  it('a wide contact is a palm and never scrolls', () => {
    const { g, touch } = make();
    g.touchDown(touch(1, 100, 100, { width: 40, height: 40 }), CAM);
    g.touchDown(touch(2, 300, 100), CAM);
    expect(g.isPalm(1)).toBe(true);
    expect(g.twoFingerScroll()).toBe(false);
  });
  it('a contact that grows becomes a palm', () => {
    const { g, touch } = make();
    g.touchDown(touch(1, 100, 100), CAM);
    g.touchDown(touch(2, 300, 100), CAM);
    g.touchMove({ pointerId: 2, clientX: 300, clientY: 110, width: 30, height: 30 });
    expect(g.twoFingerScroll()).toBe(false);
  });
  it('adjacent points (a palm split in two) and three fingers do not scroll', () => {
    const { g, touch } = make();
    g.touchDown(touch(1, 100, 100), CAM);
    g.touchDown(touch(2, 130, 105), CAM);
    expect(g.twoFingerScroll()).toBe(false);
    g.touchDown(touch(3, 400, 100), CAM);
    expect(g.twoFingerScroll()).toBe(false);
  });
  it('a touch landing while the pen is near, or just after, is a palm', () => {
    const { g, touch, advance } = make();
    g.pen({ type: 'pointermove' });
    advance(PALM_PEN_NEAR_MS - 100);
    g.touchDown(touch(1, 100, 100), CAM);
    expect(g.isPalm(1)).toBe(true);
    g.touchUp({ pointerId: 1 });
    advance(PALM_PEN_NEAR_MS + 10);
    g.touchDown(touch(2, 100, 100), CAM);
    expect(g.isPalm(2)).toBe(false);
  });
  it('the pen arriving after the hand: every touch becomes a palm and the page goes back', () => {
    const { g, touch } = make();
    g.touchDown(touch(1, 100, 100), CAM);
    g.touchDown(touch(2, 300, 100), CAM);
    const back = g.pen({ type: 'pointermove' });
    expect(back).toEqual(CAM);
    expect(g.isPalm(1)).toBe(true);
    expect(g.isPalm(2)).toBe(true);
    expect(g.twoFingerScroll()).toBe(false);
    expect(g.pen({ type: 'pointermove' })).toBeNull(); // nothing more to undo
  });
  it('a scroll that ended before the pen came is never undone', () => {
    const { g, touch } = make();
    g.touchDown(touch(1, 100, 100), CAM);
    g.touchDown(touch(2, 300, 100), CAM);
    g.touchUp({ pointerId: 1 });
    g.touchUp({ pointerId: 2 });
    expect(g.pen({ type: 'pointermove' })).toBeNull();
  });
  it('the snapshot is from the FIRST touch of the session, not a later one', () => {
    const { g, touch } = make();
    g.touchDown(touch(1, 100, 100), CAM);
    g.touchDown(touch(2, 300, 100), { x: 0, y: -900, z: 0.5 });
    expect(g.pen({ type: 'pointerdown' })).toEqual(CAM);
  });
  it('a pen that is down keeps new touches palms until it lifts', () => {
    const { g, touch, advance } = make();
    g.pen({ type: 'pointerdown' });
    advance(5000);
    g.touchDown(touch(1, 100, 100), CAM);
    expect(g.isPalm(1)).toBe(true);
  });
});
