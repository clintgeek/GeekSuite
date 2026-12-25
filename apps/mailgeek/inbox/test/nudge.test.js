import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNudger } from '../src/nudge.js';

const quiet = { warn() {} };
const tick = () => new Promise((r) => setImmediate(r));

test('a burst of nudges runs one sync', async () => {
  let runs = 0;
  const n = createNudger(async () => { runs += 1; }, { delayMs: 5, logger: quiet });
  for (let i = 0; i < 5; i += 1) n.nudge();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(runs, 1);
  n.stop();
});

test('a nudge during a run queues exactly one more, never two at once', async () => {
  let runs = 0;
  let active = 0;
  let maxActive = 0;
  let release;
  const n = createNudger(async () => {
    runs += 1; active += 1; maxActive = Math.max(maxActive, active);
    await new Promise((r) => { release = r; });
    active -= 1;
  }, { delayMs: 1, logger: quiet });
  n.nudge();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(runs, 1);
  n.nudge(); n.nudge(); n.nudge();
  release();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(runs, 2);
  release();
  await tick();
  assert.equal(maxActive, 1);
  n.stop();
});

test('a failing sync is logged, not thrown, and later nudges still run', async () => {
  let runs = 0;
  const n = createNudger(async () => { runs += 1; if (runs === 1) throw new Error('x'); }, { delayMs: 1, logger: quiet });
  n.nudge();
  await new Promise((r) => setTimeout(r, 15));
  n.nudge();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(runs, 2);
  n.stop();
});
