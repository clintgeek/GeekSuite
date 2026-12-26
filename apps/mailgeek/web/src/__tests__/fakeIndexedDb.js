// A small stand-in for the part of IndexedDB that localDrafts.js uses (jsdom
// has none): open + upgrade, one object store with a keyPath, and put / get /
// delete / getAll answered through request callbacks. It records every call,
// so "nothing was written" can be asserted on what really ran.
export function fakeIndexedDb() {
  const dbs = new Map(); // name → { keyPath, stores: Map(store → Map(key → value)) }
  const calls = [];
  const request = (fn) => {
    const r = {};
    queueMicrotask(() => {
      try { r.result = fn(); r.onsuccess?.(); } catch (err) { r.error = err; r.onerror?.(); }
    });
    return r;
  };
  return {
    calls,
    /** What is stored now. */
    records: (name = 'mailgeek-drafts', store = 'drafts') => [...(dbs.get(name)?.stores.get(store)?.values() || [])],
    open(name) {
      calls.push(['open', name]);
      const r = {};
      queueMicrotask(() => {
        const fresh = !dbs.has(name);
        if (fresh) dbs.set(name, { keyPath: null, stores: new Map() });
        const db = dbs.get(name);
        r.result = {
          createObjectStore(store, { keyPath }) { db.keyPath = keyPath; db.stores.set(store, new Map()); },
          transaction(store) {
            const rows = db.stores.get(store);
            return {
              objectStore: () => ({
                put: (v) => request(() => { calls.push(['put', v[db.keyPath]]); rows.set(v[db.keyPath], structuredClone(v)); }),
                get: (k) => request(() => rows.get(k)),
                delete: (k) => request(() => { calls.push(['delete', k]); rows.delete(k); }),
                getAll: () => request(() => [...rows.values()]),
              }),
            };
          },
        };
        if (fresh) r.onupgradeneeded?.();
        r.onsuccess?.();
      });
      return r;
    },
  };
}
