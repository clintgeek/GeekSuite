import fs from 'node:fs';
import path from 'node:path';

// MailGeek keeps its own small state in files, on purpose: the mail relay is
// what reports that a database is down, so it must not need one. Two files in
// the data directory:
//   clients.json  — who may send (name, key HASH, limits). Never a key.
//   sendlog.jsonl — one line per attempt: who, to whom, subject, outcome.
//                   Never a message body or an attachment.
// With no directory (tests, boot-smoke) everything stays in memory.

const CLIENTS_FILE = 'clients.json';
const LOG_FILE = 'sendlog.jsonl';

/**
 * @param {object} [options]
 * @param {string} [options.dir]     data directory; empty = memory only
 * @param {number} [options.logKeep] how many log entries to keep
 */
export function createStore({ dir = '', logKeep = 2000 } = {}) {
  /** @type {Map<string, object>} */
  const clients = new Map();
  /** @type {object[]} newest last */
  let log = [];
  let appendedSinceCompact = 0;

  const clientsPath = dir ? path.join(dir, CLIENTS_FILE) : '';
  const logPath = dir ? path.join(dir, LOG_FILE) : '';

  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(clientsPath)) {
      // A clients file that cannot be read must stop the boot: starting with
      // an empty list would lock every client out and look like a key problem.
      const parsed = JSON.parse(fs.readFileSync(clientsPath, 'utf8'));
      for (const c of parsed.clients || []) clients.set(c.name, c);
    }
    if (fs.existsSync(logPath)) {
      const lines = fs.readFileSync(logPath, 'utf8').split('\n');
      for (const line of lines) {
        if (!line) continue;
        try {
          log.push(JSON.parse(line));
        } catch {
          // A half-written last line after a power cut is not worth a crash.
        }
      }
      if (log.length > logKeep) log = log.slice(-logKeep);
      compactLog();
    }
  }

  function saveClients() {
    if (!dir) return;
    const tmp = `${clientsPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ clients: [...clients.values()] }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, clientsPath);
  }

  function compactLog() {
    if (!dir) return;
    const tmp = `${logPath}.tmp`;
    fs.writeFileSync(tmp, log.map((e) => JSON.stringify(e)).join('\n') + (log.length ? '\n' : ''), { mode: 0o600 });
    fs.renameSync(tmp, logPath);
    appendedSinceCompact = 0;
  }

  return {
    listClients: () => [...clients.values()].sort((a, b) => a.name.localeCompare(b.name)),
    getClient: (name) => clients.get(name) || null,
    putClient(client) {
      clients.set(client.name, client);
      saveClients();
      return client;
    },
    deleteClient(name) {
      const had = clients.delete(name);
      if (had) saveClients();
      return had;
    },
    /** Last-used is bookkeeping: it is written with the next real change, not on every send. */
    touchClient(name, at) {
      const c = clients.get(name);
      if (c) c.lastUsedAt = at;
    },
    appendLog(entry) {
      log.push(entry);
      if (log.length > logKeep) log = log.slice(-logKeep);
      if (!dir) return;
      try {
        fs.appendFileSync(logPath, JSON.stringify(entry) + '\n', { mode: 0o600 });
        appendedSinceCompact += 1;
        if (appendedSinceCompact >= logKeep) compactLog();
      } catch {
        // A full disk must not turn a delivered message into a reported failure.
      }
    },
    listLog({ limit = 50, client = '', status = '' } = {}) {
      const out = [];
      for (let i = log.length - 1; i >= 0 && out.length < limit; i -= 1) {
        const e = log[i];
        if (client && e.client !== client) continue;
        if (status && e.status !== status) continue;
        out.push(e);
      }
      return out;
    },
    countSince(sinceMs) {
      const counts = { sent: 0, failed: 0, rejected: 0 };
      for (let i = log.length - 1; i >= 0; i -= 1) {
        const e = log[i];
        if (Date.parse(e.at) < sinceMs) break;
        if (counts[e.status] !== undefined) counts[e.status] += 1;
      }
      return counts;
    },
    flush() {
      saveClients();
    },
  };
}
