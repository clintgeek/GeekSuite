/**
 * R128 — WeightTimeline passed `pointSize`, `lineWidth` and `pointBorderColor`
 * to `@nivo/line`'s `ResponsiveLine` as per-series functions. In @nivo/line
 * 0.99, `pointSize`/`lineWidth` are typed as a plain `number` (handed straight
 * to `strokeWidth` / `r = size / 2`), so a function yielded `<circle
 * r="NaN">` and the "Actual" series' points never rendered on `/weight`.
 * `pointBorderColor` IS function-capable (`InheritedColorConfig`), but nivo
 * calls it with the POINT datum, not the series — by the time it runs,
 * `point.color` already equals the shared `pointColor`, so `(line) =>
 * line.color` returned that shared fill color for every series rather than
 * each line's own color.
 *
 * jsdom can't actually paint the chart (nivo measures its container, which is
 * 0×0 there), so this mocks `@nivo/line`'s `ResponsiveLine` to capture the
 * props WeightTimeline passes it, and separately invokes the custom "points"
 * layer function (which replaced the built-in `'points'` layer, since
 * pointSize can't vary per series in this nivo version) with a synthetic
 * point set to prove it renders a real, finite `r` only for the "Actual"
 * series — never NaN, and never for Goal/Projection.
 */
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

let capturedProps;
vi.mock('@nivo/line', () => ({
  ResponsiveLine: (props) => {
    capturedProps = props;
    return null;
  },
}));

import WeightTimeline from '../WeightTimeline.jsx';

const weightLogs = [
  { log_date: '2026-08-01', weight_value: 200 },
  { log_date: '2026-08-08', weight_value: 197 },
  { log_date: '2026-08-15', weight_value: 195 },
];

// A stand-in for the objects @nivo/line's own `useLine()` computes per point
// (id, seriesId, x, y, color, borderColor) — the shape the custom points
// layer destructures from `points`.
const syntheticPoints = [
  { id: 'p1', seriesId: 'Goal', x: 10, y: 10, color: 'grey', borderColor: 'grey' },
  { id: 'p2', seriesId: 'Readings', x: 20, y: 20, color: 'blue', borderColor: 'blue' },
  { id: 'p3', seriesId: 'Projection', x: 30, y: 30, color: 'orange', borderColor: 'orange' },
  { id: 'p4', seriesId: '7-day average', x: 40, y: 40, color: 'blue', borderColor: 'blue' },
];

describe('WeightTimeline — @nivo/line prop shapes', () => {
  it('never passes a function for pointSize or lineWidth', () => {
    render(<WeightTimeline weightLogs={weightLogs} />);
    expect(capturedProps).toBeTruthy();

    expect(typeof capturedProps.lineWidth).toBe('number');
    expect(Number.isNaN(capturedProps.lineWidth)).toBe(false);

    // pointSize was removed outright (points are drawn by hand now, since the
    // library only accepts one size for the whole chart) — either way, it
    // must never be a function.
    expect(typeof capturedProps.pointSize).not.toBe('function');

    // colors legitimately stays a function — OrdinalColorScaleConfig supports
    // one, unlike pointSize/lineWidth.
    expect(typeof capturedProps.colors).toBe('function');
  });

  it('uses the object form of pointBorderColor, with the real field name', () => {
    render(<WeightTimeline weightLogs={weightLogs} />);
    expect(typeof capturedProps.pointBorderColor).not.toBe('function');
    // @nivo/line's Point type has `seriesColor`, never `serieColor` — the
    // old `(line) => line.color` also received the point, not the series, so
    // it was returning the shared pointColor rather than each series' color.
    expect(capturedProps.pointBorderColor).toEqual({ from: 'seriesColor' });
  });

  it('draws a real, non-NaN point radius only for the raw Readings, never the average/Goal/Projection', () => {
    render(<WeightTimeline weightLogs={weightLogs} />);

    const pointLayers = capturedProps.layers.filter((l) => typeof l === 'function');
    // Call every custom layer with a shared synthetic context: the Goal-line
    // dash layer only reads `series`/`lineGenerator` (both harmless no-ops
    // here), so this isolates the points layer without guessing which array
    // index it lives at.
    const ctx = { lineGenerator: () => 'M0,0', series: [], points: syntheticPoints };
    const rendered = pointLayers.flatMap((layer) => {
      const result = layer(ctx);
      return Array.isArray(result) ? result : [result];
    });
    const circles = rendered.filter((el) => el && el.type === 'circle');

    expect(circles).toHaveLength(1);
    expect(Number.isFinite(circles[0].props.r)).toBe(true);
    expect(circles[0].props.r).toBeGreaterThan(0);
    expect(syntheticPoints.find((p) => p.id === circles[0].key)?.seriesId).toBe('Readings');
  });
});

/**
 * §0 (FITNESSGEEK_BODY_DATA_PLAN): the LINE is the 7-day average; raw
 * readings are dots and are never joined.
 */
describe('WeightTimeline — the line is the average, not the readings', () => {
  const series = (id, n) => ({
    id,
    color: 'c',
    data: Array.from({ length: n }, (_, i) => ({ position: { x: i, y: i } })),
  });

  it('passes a 7-day-average series whose values are trailing means', () => {
    render(<WeightTimeline weightLogs={weightLogs} />);
    const trend = capturedProps.data.find((s) => s.id === '7-day average');
    const readings = capturedProps.data.find((s) => s.id === 'Readings');
    expect(readings.data.map((p) => p.y)).toEqual([200, 197, 195]);
    // Readings a week apart: 08-08's window (08-02..08-08) holds only itself,
    // so the mean equals the reading; with two readings inside 7 days it would not.
    expect(trend.data.map((p) => p.y)).toEqual([200, 197, 195]);

    render(<WeightTimeline weightLogs={[
      { log_date: '2026-08-01', weight_value: 200 },
      { log_date: '2026-08-03', weight_value: 196 },
    ]} />);
    const trend2 = capturedProps.data.find((s) => s.id === '7-day average');
    expect(trend2.data.map((p) => p.y)).toEqual([200, 198]);
  });

  it('draws a path for the average and the projection, but never joins the readings', () => {
    render(<WeightTimeline weightLogs={weightLogs} />);
    const lineLayer = capturedProps.layers.filter((l) => typeof l === 'function')[0];
    const out = lineLayer({
      lineGenerator: (pts) => `M${pts.length}`,
      series: [series('Readings', 3), series('7-day average', 3), series('Projection', 2)],
    }).filter(Boolean);
    expect(out.map((el) => el.key)).toEqual(['7-day average', 'Projection']);
    // The average is a group of stretches; everything else a single path.
    const [avg, projection] = out;
    expect(avg.type).toBe('g');
    expect(projection.type).toBe('path');
  });

  it('breaks the average line across a long gap instead of joining it', () => {
    render(<WeightTimeline weightLogs={weightLogs} />);
    const lineLayer = capturedProps.layers.filter((l) => typeof l === 'function')[0];
    const pt = (x) => ({ data: { x }, position: { x: 0, y: 0 } });
    const trend = { id: '7-day average', color: '#000', data: [pt('2025-11-24'), pt('2025-12-03'), pt('2026-09-15'), pt('2026-09-16')] };
    const [avg] = lineLayer({ lineGenerator: (pts) => `M${pts.length}`, series: [trend] }).filter(Boolean);
    const paths = [].concat(avg.props.children);
    expect(paths.map((p) => p.props.d)).toEqual(['M2', 'M2']);
  });

  // Round two: the goal line began at the goal's start (Aug 1) over weigh-ins
  // that began Sep 19, so a third of the chart was empty; and the legend
  // graded her ("At this pace · Off track", in amber).
  it('fits the x-range to the weigh-ins and does not grade the pace', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-27T12:00:00-06:00'));
    try {
      const logs = Array.from({ length: 70 }, (_, i) => ({
        log_date: new Date(Date.UTC(2026, 8, 19 + i)).toISOString(),
        weight_value: Math.round((232 - (1.3 / 7) * i) * 10) / 10,
      }));
      const goal = { enabled: true, startWeight: 232, targetWeight: 195, startDate: '2026-08-01T00:00:00.000Z', goalDate: '2026-12-01T00:00:00.000Z' };
      const { container } = render(<WeightTimeline weightLogs={logs} goal={goal} />);
      const xs = capturedProps.data.flatMap((line) => line.data.map((p) => p.x)).sort();
      expect(xs[0]).toBe('2026-09-19'); // nothing drawn before the first weigh-in
      expect(xs.at(-1)).toBe('2026-12-01'); // the goal date is near, so it stays in view
      // No goal line under her own: not drawn, not in the legend, not read out.
      expect(capturedProps.data.map((line) => line.id)).toEqual(['Readings', '7-day average', 'Projection']);
      expect(container.textContent).not.toMatch(/Goal|dashed line/);
      expect(capturedProps.ariaLabel).toBe('Weight over time, in lb: a 7-day average line over each weigh-in');
      expect(container.textContent).toContain('At this pace');
      expect(container.textContent).not.toMatch(/Off track|On track/);
    } finally {
      vi.useRealTimers();
    }
  });
});

it('before the plan starts it says so, with no dashed plan line to point at', () => {
  const goal = { enabled: true, startWeight: 200, targetWeight: 180, startDate: '2099-01-01T00:00:00.000Z', goalDate: '2099-06-01T00:00:00.000Z' };
  const { container } = render(<WeightTimeline weightLogs={weightLogs} goal={goal} />);
  expect(container.textContent).toContain('Your plan hasn’t started yet.');
  expect(container.textContent).not.toContain('dashed');
});
