import { describe, it, expect } from 'vitest';
import {
    barChrome, barMode, shortBarWidth, tightBarWidth, BAR_EDGE_MARGIN, SHORT_BAR_BUTTONS, TIGHT_BAR_BUTTONS,
    fullBarWidth, fullBarIsSnug, lassoFitsShortBar, FULL_BAR_MIN,
} from '../../../components/editors/DrawingToolbar';

/**
 * The phone's short sketch bar must fit the phone (2026-11-15).
 *
 * Eraser and More joined it (review 2.5), which took it to eight 44px
 * buttons: 386px of content in the 374px a 390px phone leaves the bar, so
 * Fullscreen sat half off the right edge of the screen. jsdom lays nothing
 * out, so the arithmetic the bar is built from is what is tested here; the
 * mobile harness (notegeek 22a-sketch-more) measures the real thing.
 */
describe('the short sketch bar fits a phone', () => {
    it('is no wider than a 390px phone leaves it, with 44px buttons', () => {
        expect(shortBarWidth(44)).toBeLessThanOrEqual(390 - BAR_EDGE_MARGIN);
    });

    it('does not get there by shrinking the tap targets', () => {
        // Whatever the chrome is, the buttons alone are 8 x 44.
        const chromeOnly = shortBarWidth(44) - SHORT_BAR_BUTTONS * 44;
        expect(chromeOnly).toBeGreaterThanOrEqual(0);
        expect(chromeOnly).toBeLessThanOrEqual(390 - BAR_EDGE_MARGIN - SHORT_BAR_BUTTONS * 44);
    });

    it('leaves the full bar its air', () => {
        expect(barChrome(true)).toEqual({ gap: 2, pad: 6 });
        expect(barChrome(false).gap).toBeLessThan(barChrome(true).gap);
    });
});

/**
 * Narrower phones (2026-11-15): under 388px the short bar no longer fits, and
 * it used to scroll sideways with More and Fullscreen starting off-screen.
 * Those sizes get the tight bar: Paper and Fullscreen move into More.
 */
describe('the tight sketch bar, for phones narrower than the short bar', () => {
    it('is chosen exactly where the short bar stops fitting', () => {
        const edge = shortBarWidth(44) + BAR_EDGE_MARGIN;
        expect(barMode(edge, 800)).toBe('short');
        expect(barMode(edge - 1, 800)).toBe('tight');
        expect(barMode(390, 800)).toBe('short');
        expect(barMode(375, 800)).toBe('tight');
        expect(barMode(360, 800)).toBe('tight');
        expect(barMode(800, 800)).toBe('full');
    });

    it('stays short, not tight, before the container is measured', () => {
        expect(barMode(0, 800)).toBe('short');
    });

    it('fits a 320px phone with 44px buttons', () => {
        expect(tightBarWidth(44)).toBeLessThanOrEqual(320 - BAR_EDGE_MARGIN);
        expect(tightBarWidth(44)).toBeGreaterThanOrEqual(TIGHT_BAR_BUTTONS * 44);
    });
});

/**
 * The lasso ("Circle to make a task", 2026-12-02) is one more button. The
 * tablet in portrait gives the bar exactly 800px: it must keep every tool AND
 * carry the lasso, on the bar, at 44px. The harness (notegeek 12e-sketch-lasso,
 * tablet) measures the real thing.
 */
describe('the lasso on the bar', () => {
    it('the full bar without it is what FULL_BAR_MIN was sized for', () => {
        expect(fullBarWidth()).toBeLessThanOrEqual(FULL_BAR_MIN - BAR_EDGE_MARGIN);
    });

    it('with it, the roomy full bar does not fit an 800px pane; the snug one does, without shrinking a button', () => {
        expect(fullBarWidth({ lasso: true })).toBeGreaterThan(800 - BAR_EDGE_MARGIN);
        expect(fullBarWidth({ lasso: true, snug: true })).toBeLessThanOrEqual(800 - BAR_EDGE_MARGIN);
        expect(fullBarWidth({ lasso: true, snug: true })).toBeGreaterThanOrEqual(17 * 44);
    });

    it('snug exactly where the roomy bar stops fitting, only with the lasso, never before the pane is measured', () => {
        const edge = fullBarWidth({ lasso: true }) + BAR_EDGE_MARGIN;
        expect(fullBarIsSnug(800, { active: false })).toBe(true);
        expect(fullBarIsSnug(edge - 1, { active: false })).toBe(true);
        expect(fullBarIsSnug(edge, { active: false })).toBe(false);
        expect(fullBarIsSnug(800, null)).toBe(false);
        expect(fullBarIsSnug(0, { active: false })).toBe(false);
    });

    it('a ninth button fits the short bar on a tablet pane, never on a phone', () => {
        expect(lassoFitsShortBar(390)).toBe(false);
        expect(lassoFitsShortBar(430)).toBe(false);
        expect(lassoFitsShortBar(shortBarWidth() + 44 + BAR_EDGE_MARGIN)).toBe(true);
        expect(lassoFitsShortBar(600)).toBe(true);
        expect(lassoFitsShortBar(0)).toBe(false);
    });
});
