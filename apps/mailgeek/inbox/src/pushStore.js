// Push subscriptions and the INBOX watch mark, in one small JSON file under
// the data dir (mode 600, atomic replace). The SQLite mirror (INBOX_SPEC §5)
// is a later slice; this file moves into it then. No mail content is stored.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const MAX_SUBSCRIPTIONS = 10;

const empty = () => ({ subscriptions: [], watch: null });

export function createPushStore(dir) {
  const file = path.join(dir, 'push.json');
  let state = null;

  function load() {
    if (state) return state;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      state = { subscriptions: Array.isArray(raw.subscriptions) ? raw.subscriptions : [], watch: raw.watch || null };
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      state = empty();
    }
    return state;
  }

  function save() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  return {
    list() { return load().subscriptions.map((s) => ({ ...s })); },

    /** Same endpoint or same device (family) again replaces the old row. */
    add({ endpoint, keys, family, label }, now = new Date()) {
      const s = load();
      // One row per device: a re-subscribe (same endpoint) or a renew on the
      // same device (same family, new endpoint) replaces the old row.
      const others = s.subscriptions.filter((x) => x.endpoint !== endpoint && x.family !== family);
      if (others.length >= MAX_SUBSCRIPTIONS) {
        const err = new Error('too_many_subscriptions');
        err.code = 'too_many_subscriptions';
        throw err;
      }
      const row = {
        id: crypto.randomBytes(9).toString('base64url'),
        endpoint,
        keys: { p256dh: keys.p256dh, auth: keys.auth },
        family,
        label: label || 'Device',
        createdAt: now.toISOString(),
      };
      s.subscriptions = [...others, row];
      save();
      return { ...row };
    },

    remove(id) {
      const s = load();
      const before = s.subscriptions.length;
      s.subscriptions = s.subscriptions.filter((x) => x.id !== id);
      if (s.subscriptions.length !== before) save();
      return s.subscriptions.length !== before;
    },

    removeWhere(pred) {
      const s = load();
      const gone = s.subscriptions.filter(pred);
      if (gone.length) {
        s.subscriptions = s.subscriptions.filter((x) => !pred(x));
        save();
      }
      return gone.length;
    },

    getWatch() { const w = load().watch; return w ? { ...w } : null; },
    setWatch(watch) { load().watch = { uidValidity: String(watch.uidValidity), lastUid: Number(watch.lastUid) }; save(); },
  };
}
