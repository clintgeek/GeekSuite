// Stale-result guard (T2): only the newest request may write to the screen.
// A newer run aborts the older one's signal; whatever the older one returns
// afterwards (a value, an abort, or an error) is reported as { stale: true }.

const isAbort = (err) => err?.name === 'AbortError' || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED';

export function createRequestGuard() {
  let current = null;

  return {
    /** @template T @param {(signal: AbortSignal) => Promise<T>} fn */
    async run(fn) {
      if (current) current.abort();
      const mine = new AbortController();
      current = mine;
      try {
        const value = await fn(mine.signal);
        return current === mine ? { ok: true, value } : { stale: true };
      } catch (err) {
        if (current !== mine || isAbort(err)) return { stale: true };
        throw err;
      }
    },
  };
}
