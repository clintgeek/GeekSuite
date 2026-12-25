import { createRequestGuard } from '../requestGuard.js';

const deferred = () => {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

describe('createRequestGuard', () => {
  it('a second run aborts the first signal', async () => {
    const g = createRequestGuard();
    let first;
    const d = deferred();
    const a = g.run((signal) => { first = signal; return d.promise; });
    const b = g.run(async () => 'b');
    expect(first.aborted).toBe(true);
    d.resolve('a');
    expect(await a).toEqual({ stale: true });
    expect(await b).toEqual({ ok: true, value: 'b' });
  });

  it('slow first, fast second: only the second is ok', async () => {
    const g = createRequestGuard();
    const d = deferred();
    const a = g.run(() => d.promise);
    const b = g.run(async () => 2);
    expect(await b).toEqual({ ok: true, value: 2 });
    d.resolve(1);
    expect(await a).toEqual({ stale: true });
  });

  it('a superseded run that resolves after the newest is still stale', async () => {
    const g = createRequestGuard();
    const d1 = deferred();
    const d2 = deferred();
    const a = g.run(() => d1.promise);
    const b = g.run(() => d2.promise);
    d2.resolve('new');
    await b;
    d1.resolve('old');
    expect(await a).toEqual({ stale: true });
  });

  it('the latest run\'s real error is thrown', async () => {
    const g = createRequestGuard();
    await expect(g.run(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
  });

  it('a superseded run\'s error is swallowed', async () => {
    const g = createRequestGuard();
    const d = deferred();
    const a = g.run(() => d.promise);
    g.run(async () => 'b');
    d.reject(new Error('late failure'));
    expect(await a).toEqual({ stale: true });
  });

  it('an abort (fetch AbortError or axios CanceledError) is stale, not an error', async () => {
    const g = createRequestGuard();
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    expect(await g.run(async () => { throw abort; })).toEqual({ stale: true });
    const canceled = Object.assign(new Error('canceled'), { name: 'CanceledError', code: 'ERR_CANCELED' });
    expect(await g.run(async () => { throw canceled; })).toEqual({ stale: true });
  });

  it('three overlapping runs: only the last is ok', async () => {
    const g = createRequestGuard();
    const ds = [deferred(), deferred(), deferred()];
    const runs = ds.map((d) => g.run(() => d.promise));
    ds[2].resolve(3);
    ds[0].resolve(1);
    ds[1].resolve(2);
    expect(await Promise.all(runs)).toEqual([{ stale: true }, { stale: true }, { ok: true, value: 3 }]);
  });
});
