// Blood pressure when it matters (a very high reading, too few readings) and
// the summary for a doctor. Prefix 72-73. Page-scoped stubs, dropped again in
// teardown; every anchor throws when it is missing.
import { json } from '../../lib/net.mjs';
import { OPS, MEDS } from './fixtures.mjs';
import { must, isoLocal, withPageOps } from './helpers.mjs';

const reading = (id, daysBack, hh, mm, systolic, diastolic, pulse = 66) => {
  const d = new Date();
  d.setDate(d.getDate() - daysBack);
  d.setHours(hh, mm, 0, 0);
  return {
    __typename: 'BloodPressure', id, systolic, diastolic, pulse, notes: null, status: null,
    measured_at: d.toISOString(), log_date: `${isoLocal(d)}T00:00:00.000Z`, formatted_date: isoLocal(d),
  };
};
// An hour ago, whatever time the harness runs.
const veryHigh = () => {
  const d = new Date(Date.now() - 3600000);
  return { ...reading('bp-high', 0, 0, 0, 190, 125, 88), measured_at: d.toISOString(), log_date: `${isoLocal(d)}T00:00:00.000Z` };
};
const mildWeek = Array.from({ length: 6 }, (_, i) => reading(`mild${i}`, i + 1, 7, 40, 121 + i, 76));
const month = Array.from({ length: 24 }, (_, i) => reading(`m${i}`, i + 1, i % 2 ? 20 : 7, 35, 121 + ((i * 7) % 22), 75 + ((i * 3) % 12)));
const bp = (rows) => ({ ...OPS, GetBps: { bloodPressures: rows } });

const scene = (name, ops, path, fn, rest = {}) => ({
  name,
  setup: (page, h) => withPageOps(page, ops, async () => {
    for (const [glob, handler] of Object.entries(rest)) await page.route(glob, handler);
    await page.goto(h.base + path, { waitUntil: 'networkidle' });
    await h.settle(1600);
    await fn(page, h);
  }),
  async teardown(page) {
    await page.unroute('**/graphql');
    for (const glob of Object.keys(rest)) await page.unroute(glob);
  },
});
const words = async (page, testId, what) => {
  const el = page.locator(`[data-testid="${testId}"]`).first();
  await el.waitFor({ timeout: 8000 }).catch(() => {});
  return (await (await must(el, what)).innerText()).replace(/\s+/g, ' ').trim();
};

const summaryOps = {
  ...bp([veryHigh(), ...month]),
  GetFitnessMedications: {
    fitnessMedications: [
      { ...MEDS[0], display_name: 'Lisinopril', strength: '10 MG' },
      MEDS[1],
      { ...MEDS[0], id: 'm3', display_name: 'Semaglutide', times_of_day: [], schedule_kind: 'some_days', schedule_days: ['mon'] },
      { ...MEDS[0], id: 'm4', display_name: 'Amlodipine 5 mg', stopped_on: '2026-11-02' },
    ],
  },
};

export const doctorScenes = [
  // A very high reading an hour ago in a mild week: its own advice stands above the card.
  scene('72-bp-very-high', bp([veryHigh(), ...mildWeek]), '/blood-pressure', async (page) => {
    const panel = await words(page, 'bp-crisis', 'the very-high-reading advice');
    if (!/^Your reading of 190\/125, .*Sit quietly for five minutes and measure again.*call 911\.$/.test(panel)) throw new Error(`the panel reads "${panel}"`);
    if (await page.locator('[data-testid="bp-guidance"]').count()) throw new Error('the card adds milder advice beside it');
  }),
  // One reading: the last reading, not an average, and what to do about it.
  scene('72a-bp-one-reading', bp([reading('only', 0, 0, 5, 134, 84)]), '/blood-pressure', async (page) => {
    if ((await words(page, 'bp-now-label', 'the label')) !== 'Last reading') throw new Error('one reading is called an average');
    const line = await words(page, 'bp-headline', 'the sentence');
    if (!/1 reading in the last 7 days, too few to call an average/.test(line)) throw new Error(`the sentence reads "${line}"`);
    if (!/Not enough readings yet$/.test(await words(page, 'bp-trend', 'the trend row'))) throw new Error('a trend is drawn from one reading');
  }),
  // The summary for a doctor, from the button on Blood pressure.
  scene('73-doctor-summary', summaryOps, '/blood-pressure', async (page, h) => {
    await (await must(page.getByRole('link', { name: 'Summary for your doctor' }), '"Summary for your doctor"')).click();
    const text = await words(page, 'doctor-summary', 'the summary');
    for (const want of [/Average 1\d\d\/\d\d, from 25 readings/, /Very high \(crisis\): over 180, or over 120 1 reading/, /Lisinopril 10 mg Every day, morning/, /Semaglutide Mondays/, /Amlodipine 5 mg Stopped Nov 2, 2026/, /Start, .* lb End, .* lb/]) {
      if (!want.test(text)) throw new Error(`the summary does not say ${want}: ${text.slice(0, 900)}`);
    }
    await h.settle(600);
  }),
  // Its lower half: the medications, the weight and the readings.
  scene('73a-doctor-summary-readings', summaryOps, '/doctor-summary', async (page, h) => {
    await words(page, 'doctor-summary', 'the summary');
    await page.getByText('Medications and supplements').evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await h.settle(400);
  }),
  // Nothing recorded, and the weights did not load: "none" and "couldn't load" are different words.
  scene('73b-doctor-summary-empty', { ...bp([]), GetFitnessMedications: { fitnessMedications: [] }, GetFitnessWeights: () => ({ __graphql: { data: null, errors: [{ message: 'boom' }] } }) }, '/doctor-summary', async (page) => {
    const text = await words(page, 'doctor-summary', 'the summary');
    for (const want of ['No readings in these dates.', 'None listed in FitnessGeek.', 'Couldn’t be loaded']) if (!text.includes(want)) throw new Error(`missing "${want}": ${text}`);
  }, { '**/api/me': (r) => json(r, { user: { id: 'u1', username: 'chef', profile: {} } }) }),
];
