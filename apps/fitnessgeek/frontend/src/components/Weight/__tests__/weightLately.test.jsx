/**
 * "Lately" is the last 28 days. It was the slope of every weigh-in since the
 * plan began, so twelve weeks of losing hid six weeks of gaining: "Lately:
 * down 1.0 lb a week" to a person who had put on three pounds.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

process.env.TZ = 'America/Chicago';
const { default: WeightProgress } = await import('../WeightProgress.jsx');
const { buildWeightTrend, programPace } = await import('../weightTrend.js');

const TODAY = '2026-11-05';
const ymd = (n) => new Date(Date.UTC(2026, 6, 2 + n)).toISOString().slice(0, 10); // day 126 is TODAY
const log = (n, weight_value) => ({ id: `w${n}`, log_date: `${ymd(n)}T00:00:00.000Z`, weight_value });
const GOAL = { enabled: true, startWeight: 220, targetWeight: 190, startDate: ymd(0), goalDate: '2027-03-01', ratePerWeek: -1 };
// Daily: 12 weeks at 1.5 lb a week one way, then 6 weeks at 0.5 the other.
const turned = (sign) => Array.from({ length: 127 }, (_, i) => log(i, 220 + sign * (i <= 84 ? -(1.5 / 7) * i : -18 + (0.5 / 7) * (i - 84))));

const card = (weightLogs, currentWeight, goal = GOAL) => render(<WeightProgress weightLogs={weightLogs} goal={goal} currentWeight={currentWeight} unit="lbs" />);

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00-06:00`));
});
afterAll(() => vi.useRealTimers());

describe('lately', () => {
  it('12 weeks losing 1.5 then 6 weeks gaining 0.5 says "up 0.5 lb a week", not "down 1.0"', () => {
    card(turned(1), 204.8);
    expect(screen.getByTestId('weight-pace')).toHaveTextContent(/^Lately: up 0\.5 lb a week$/);
    // No finish date from a pace she no longer has, and no "hasn’t started" to
    // someone 15 lb down.
    const projection = screen.getByTestId('weight-projection');
    expect(projection).toHaveTextContent(/^Lately your weight has been going up\. Your goal is 190 lb by Mar 1, 2027\.$/);
    expect(projection).not.toHaveTextContent(/At this pace|hasn’t started|first weeks/);
  });

  it('the same turn on a plan to gain says "down 0.5 lb a week", not "up 1.0"', () => {
    card(turned(-1), 235.2, { ...GOAL, targetWeight: 250 });
    expect(screen.getByTestId('weight-pace')).toHaveTextContent(/^Lately: down 0\.5 lb a week$/);
    expect(screen.getByTestId('weight-projection')).toHaveTextContent(/^Lately your weight has been going down\./);
  });

  it('the chart’s "at this pace" line goes up with her, where it went down to the goal', () => {
    const { pace, projection } = buildWeightTrend(turned(1), { goal: GOAL, today: TODAY });
    expect(pace).toMatchObject({ slopePerWeek: 0.5, heading: 'away', onTrack: false });
    expect(projection.points[1].y).toBeGreaterThan(projection.points[0].y);
  });

  it('the window is 28 days, today included', () => {
    const flat = [log(0, 220), log(60, 210)];
    const at = (n) => programPace([...flat, log(n, 212), log(126, 208)], GOAL, { today: TODAY }).slopePerWeek;
    expect(at(99)).toBeCloseTo((-4 / 27) * 7, 2); // 27 days back: counted
    expect(at(98)).toBeNull(); // 28 days back: out, which leaves one weigh-in
  });

  it.each([
    ['none in the last four weeks', [log(0, 220), log(20, 217), log(60, 210)]],
    ['one in the last four weeks', [log(0, 220), log(60, 210), log(120, 208)]],
    ['two, 6 days apart', [log(0, 220), log(60, 210), log(120, 208), log(126, 207)]],
  ])('with %s it is "not measured yet", not "down 1.x lb a week"', (_name, logs) => {
    const { container } = card(logs, 208);
    expect(screen.getByTestId('weight-pace')).toHaveTextContent(
      /^Lately: not measured yetYour own pace shows after two weigh-ins, a week or more apart, in the last four weeks\.$/,
    );
    expect(screen.getByTestId('weight-projection')).toHaveTextContent(/^To reach 190 lb by Mar 1, 2027 you’d lose about/);
    expect(container.textContent).not.toMatch(/At this pace/);
    expect(buildWeightTrend(logs, { goal: GOAL, today: TODAY }).projection).toBeNull();
  });

  it('two weigh-ins 7 days apart are enough: "down 1.0 lb a week"', () => {
    card([log(0, 220), log(60, 210), log(119, 209), log(126, 208)], 208.5);
    expect(screen.getByTestId('weight-pace')).toHaveTextContent(/^Lately: down 1\.0 lb a week$/);
  });
});
