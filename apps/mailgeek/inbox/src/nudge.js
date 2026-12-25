// Coalesces "something changed, sync soon" into at most one run at a time.
// A burst of triage writes inside the debounce window runs one sync; a write
// that lands while a sync is running queues exactly one more after it (the
// running pass may have listed the folder before the write). The run function
// is the mirror's own serialized sync(), so two never overlap there either.

/**
 * @param {() => Promise<any>} run
 * @param {{ delayMs?: number, logger?: any, setTimeoutFn?: typeof setTimeout }} [opts]
 */
export function createNudger(run, opts = {}) {
  const delayMs = opts.delayMs ?? 1500;
  const logger = opts.logger || console;
  const setT = opts.setTimeoutFn || setTimeout;
  let timer = null;
  let running = false;
  let again = false;
  let stopped = false;

  async function fire() {
    timer = null;
    if (stopped) return;
    running = true;
    try {
      await run();
    } catch (err) {
      logger.warn?.({ err: { message: err?.message } }, 'mirror: nudge sync failed');
    } finally {
      running = false;
      if (again && !stopped) { again = false; schedule(); }
    }
  }

  function schedule() {
    if (timer) return;
    timer = setT(fire, delayMs);
    timer.unref?.();
  }

  return {
    nudge() {
      if (stopped) return;
      if (running) { again = true; return; }
      schedule();
    },
    stop() { stopped = true; clearTimeout(timer); timer = null; },
  };
}
