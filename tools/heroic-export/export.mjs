#!/usr/bin/env node
// GameGeek's library file, made on Linux. Playnite wrote
// `playnite-library.json` (apps/gamegeek/DOCS/PLAYNITE_IMPORT.md) every time it
// was opened; this writes the same file from what Heroic and Steam keep on
// disk, so GameGeek's drop-folder import carries on unchanged.
//
// The file it last wrote is also what it starts from (the base):
//   - a game the base knows keeps its playniteId, so GameGeek updates the copy
//     it has and never adds a second one;
//   - a game from a store nothing here can see (Xbox, Ubisoft, Battle.net)
//     is carried forward, not installed, unless Heroic has a hand-added game
//     of the same title;
//   - a store whose list is missing, empty or sharply smaller than the base
//     is left exactly as the base has it (a Heroic update that moves its
//     files must not empty the library).
// No dependencies, and no sign-in of its own: the one thing it asks the
// network is what Faugus asks when it shows a store's library (askFaugus).
// README.md has the rest.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const VERSION = '1.0.0';
const FILE = 'playnite-library.json';
/** A store's list may shrink (a refund, a delisting) but not by more than this share of what the base had. */
const SHRINK_FLOOR = 0.8;

/** As GameGeek matches titles: lowercase, & → and, letters and digits only. */
export const normTitle = (s) => String(s || '').toLowerCase().replace(/[™®©]/g, '').replace(/&/g, 'and').replace(/[^\p{L}\p{N}]/gu, '');

/** A stable id for a game Playnite never saw: the same store and id always give the same one. */
export function madeId(source, id) {
  const h = crypto.createHash('sha1').update(`gamegeek-heroic-export:${source}:${id}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const listOf = (json) => (Array.isArray(json) ? json : Array.isArray(json?.library) ? json.library : Array.isArray(json?.games) ? json.games : Array.isArray(json?.installed) ? json.installed : null);

/** Heroic's own tools, redistributables and add-ons are not games. */
const isGame = (g) => g && typeof g.app_name === 'string' && g.app_name && typeof g.title === 'string' && g.title.trim()
  && g.install?.is_dlc !== true && !/redist/i.test(g.app_name);

/**
 * What Heroic knows of one store: { games: [{ id, title, installed, linux }] } or
 * null when its list cannot be read. `installedFiles` are the store tool's own
 * lists of what is installed, read as well as each game's `is_installed`.
 */
export function readHeroicStore(heroicDir, cacheName, installedFiles = []) {
  const list = listOf(readJson(path.join(heroicDir, 'store_cache', cacheName)));
  if (!list) return null;
  const installed = installedIds(installedFiles.map((rel) => path.join(heroicDir, rel)));
  return {
    games: list.filter(isGame).map((g) => ({
      id: String(g.app_name), title: g.title.trim(),
      installed: g.is_installed === true || installed.has(String(g.app_name)),
      linux: g.is_linux_native === true,
    })),
  };
}

/** Games added to Heroic by hand: [{ title, installed }]. */
export function readSideloaded(heroicDir) {
  const list = listOf(readJson(path.join(heroicDir, 'sideload_apps', 'library.json'))) || [];
  return list.filter((g) => g && typeof g.title === 'string' && g.title.trim() && !CLIENTS.has(normTitle(g.title)))
    .map((g) => ({ id: String(g.app_name || normTitle(g.title)), title: g.title.trim(), installed: g.is_installed !== false }));
}

/** A launcher's own client is not a game, though Faugus lists it like one. */
const CLIENTS = new Set(['amazongames', 'battlenet', 'eaapp', 'eadesktop', 'origin', 'ubisoftconnect', 'uplay', 'epicgamesstore', 'epicgameslauncher', 'goggalaxy', 'rockstargameslauncher', 'steam', 'xbox', 'itch', 'itchio']);

/**
 * What is set up in Faugus: every game in its list is installed. One set up
 * from a store's library says which game it is by that store's id; one added
 * by hand is known by its title alone. [{ id, title, installed: true, ids }]
 */
export function readFaugus(faugusDir, installs = []) {
  const json = readJson(path.join(faugusDir, 'games.json'));
  const list = Array.isArray(json) ? json : json && typeof json === 'object' ? Object.values(json) : [];
  return list.filter((g) => g && typeof g.title === 'string' && g.title.trim() && !CLIENTS.has(normTitle(g.title)))
    .map((g) => {
      const ids = { Epic: g.epic_app || '', GOG: g.gog_app || '', Steam: g.steam_app || '' };
      // Added by hand, pointing into a folder a store tool installed: it is
      // that store's game, whatever title it was given here.
      const at = Object.values(ids).some(Boolean) ? null : installs.find((i) => typeof g.path === 'string' && g.path.startsWith(`${i.dir}/`));
      if (at) ids[at.source] = at.id;
      return { id: `faugus:${g.gameid || normTitle(g.title)}`, title: g.title.trim(), installed: true, ids };
    });
}

/** Where a store tool put each game it installed: [{ source, id, dir }], from its `installed.json` files. */
export function installDirs(source, files) {
  const out = [];
  for (const file of files) {
    const json = readJson(file);
    const rows = listOf(json) || (json && typeof json === 'object' ? Object.entries(json).map(([k, v]) => ({ app_name: k, ...(v && typeof v === 'object' ? v : {}) })) : []);
    for (const r of rows) {
      const id = r?.app_name ?? r?.appName ?? r?.id;
      const dir = r?.install_path ?? r?.path;
      if (id && typeof dir === 'string' && dir.startsWith('/')) out.push({ source, id: String(id), dir: dir.replace(/\/+$/, '') });
    }
  }
  return out;
}

/**
 * Epic lists a game's extras (an art book, a soundtrack) beside the games,
 * and only its own notes on each entry say which they are: the ids marked
 * `digitalextras` in the `metadata` folders given.
 */
export function epicExtras(dirs) {
  const ids = new Set();
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const m = readJson(path.join(dir, name));
      if (m?.app_name && (m.metadata?.categories || []).some((c) => c?.path === 'digitalextras')) ids.add(String(m.app_name));
    }
  }
  return ids;
}

/** A store's list without the ids given; null stays null. */
export const without = (store, ids) => (store ? { ...store, games: store.games.filter((g) => !ids.has(g.id)) } : store);

/** The ids a store tool's `installed.json` names, whether it is a list or keyed by id. */
function installedIds(files) {
  const ids = new Set();
  for (const file of files) {
    const json = readJson(file);
    const rows = listOf(json) || (json && typeof json === 'object' ? Object.entries(json).map(([k, v]) => ({ app_name: k, ...(v && typeof v === 'object' ? v : {}) })) : []);
    for (const r of rows) {
      const id = r?.app_name ?? r?.appName ?? r?.id;
      if (id) ids.add(String(id));
    }
  }
  return ids;
}

// Faugus keeps no list of what is owned: it asks the store each time it shows
// one. So this asks the same way, through Faugus's own functions, which use
// the sign-in Faugus already holds. Nothing of the sign-in is read here.
const FAUGUS_ASK = `
import json, sys
from faugus.utils import read_epic_library, read_gog_library
out = {}
for name, read in (("Epic", read_epic_library), ("GOG", read_gog_library)):
    try:
        out[name] = [[str(i), str(t)] for i, t in read()]
    except Exception:
        out[name] = []
json.dump(out, sys.stdout)
`;

/** What Faugus's stores say is owned, asked now: { Epic: [[id, title]], GOG: [[id, title]] }, or null when Faugus cannot be asked. */
export function askFaugus() {
  const r = spawnSync('python3', ['-c', FAUGUS_ASK], { encoding: 'utf8', timeout: 120_000, maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0) return null;
  try { return JSON.parse(r.stdout); } catch { return null; }
}

/**
 * One store as Faugus has it: owned from what the store answered, installed
 * from Faugus's own record. null when the store gave nothing (signed out,
 * offline), so the caller falls back to what else it has.
 */
export function faugusStore(pairs, installedFile) {
  if (!Array.isArray(pairs) || pairs.length === 0) return null;
  const installed = installedIds([installedFile]);
  return { games: pairs.filter((p) => p && p[0] && p[1]).map(([id, title]) => ({ id: String(id), title: String(title).trim(), installed: installed.has(String(id)), linux: false })) };
}

/** Two launchers' view of one store as one: every game either has, installed if either says so. null when neither has a list. */
export function mergeStores(...stores) {
  const have = stores.filter(Boolean);
  if (have.length === 0) return null;
  const games = new Map();
  for (const s of have) {
    for (const g of s.games) {
      const was = games.get(g.id);
      games.set(g.id, was ? { ...was, installed: was.installed || g.installed, linux: was.linux || g.linux } : g);
    }
  }
  return { games: [...games.values()] };
}

const acf = (text, key) => new RegExp(`"${key}"\\s+"([^"]*)"`, 'i').exec(text)?.[1] ?? null;
const NOT_A_GAME = /^(Proton\b|Steam Linux Runtime|Steamworks Common|Steam Controller Configs)/i;

/** What Steam has installed, from every library folder: [{ id, title, installed: true }], or null without Steam. */
export function readSteamInstalled(steamDir) {
  const folders = new Set([steamDir]);
  try {
    for (const m of fs.readFileSync(path.join(steamDir, 'steamapps', 'libraryfolders.vdf'), 'utf8').matchAll(/"path"\s+"([^"]+)"/g)) folders.add(m[1]);
  } catch { return null; }
  const out = new Map();
  for (const dir of folders) {
    let names = [];
    try { names = fs.readdirSync(path.join(dir, 'steamapps')); } catch { continue; }
    for (const name of names) {
      if (!/^appmanifest_\d+\.acf$/.test(name)) continue;
      let text = '';
      try { text = fs.readFileSync(path.join(dir, 'steamapps', name), 'utf8'); } catch { continue; }
      const id = acf(text, 'appid');
      const title = acf(text, 'name');
      if (id && title && !NOT_A_GAME.test(title)) out.set(id, { id, title, installed: true });
    }
  }
  return { games: [...out.values()] };
}

/** Playnite's names for the stores, and the plugin and source ids its entries carried. */
const SOURCES = {
  Epic: { pluginId: '00000002-dbd1-46c6-b5d0-b1ba559d10e4', sourceId: '4ce52efd-b4da-405f-acb6-1f016ac35991' },
  GOG: { pluginId: 'aebe8b7c-6dc3-4a66-af31-e7375c6b5e9e', sourceId: 'd68b4e4e-2d1f-472e-abda-9b0c6b1e56eb' },
  Amazon: { pluginId: '402674cd-4af6-4886-b6ec-0e695bfa0688', sourceId: '5f3e7a6e-8ace-43c7-9408-563ff46f493f' },
  Steam: { pluginId: 'cb91dfc9-b977-43bf-8e70-55f46e410fab', sourceId: 'f7a9d48f-5f9c-4b0c-9d23-6274f9f9f5c7' },
};

function newEntry(source, g, now) {
  const steam = source === 'Steam' && /^\d+$/.test(g.id);
  return {
    playniteId: madeId(source || 'Heroic', g.id),
    name: g.title,
    providerGameId: g.id,
    ...(SOURCES[source] || {}),
    ...(source ? { sourceName: source } : {}),
    ...(steam ? { steamAppId: Number(g.id), steamAppIdSource: 'steam-app-manifest' } : {}),
    steamAppIdConfidence: steam ? 'exact' : 'none',
    isInstalled: g.installed === true,
    hidden: false, favorite: false,
    platforms: g.linux ? ['PC (Linux)', 'PC (Windows)'] : ['PC (Windows)'],
    genres: [], categories: [], tags: [],
    playtimeSeconds: 0,
    added: now, modified: now,
  };
}

/**
 * The next file from the last one and what the launchers say now. Pure: no
 * disk, no clock but `now`.
 * @param {{ base: object, stores: Record<string, { games: object[] } | null>, sideloaded?: object[], now?: string }} input
 *   `stores` is keyed by Playnite's source name. `complete: false` on a store
 *   (Steam: only what is installed is known) means a base game missing from
 *   it is still owned; otherwise such a game is kept but can no longer be installed.
 * @returns {{ file: object, report: object }}
 */
export function build({ base, stores, sideloaded = [], now = new Date().toISOString().replace(/\.\d+Z$/, 'Z') }) {
  if (!base || base.schemaVersion !== 1 || !Array.isArray(base.games)) throw new Error('the base is not a library export');
  const report = { total: 0, added: [], installed: [], uninstalled: [], skippedStores: [], byStore: {} };
  const games = base.games.map((g) => ({ ...g }));
  const seen = new Set(); // "source\u0000id" of every base entry
  for (const g of games) seen.add(`${g.sourceName || ''}\u0000${g.providerGameId}`);
  // What each entry should say, decided once: a game a store calls not
  // installed and a launcher has set up by hand is installed, and says so
  // without flipping on every run.
  const want = new Map();

  const known = new Set();
  for (const [source, store] of Object.entries(stores)) {
    const had = games.filter((g) => g.sourceName === source);
    const partial = store?.complete === false;
    known.add(source);
    if (!store || (!partial && store.games.length < Math.ceil(had.length * SHRINK_FLOOR))) {
      // Unreadable or suspiciously small: this store stays as the base has it.
      report.skippedStores.push({ source, had: had.length, found: store ? store.games.length : null });
      continue;
    }
    const now_ = new Map(store.games.map((g) => [g.id, g]));
    for (const g of had) want.set(g, now_.get(String(g.providerGameId))?.installed === true);
    let added = 0;
    for (const g of store.games) {
      if (seen.has(`${source}\u0000${g.id}`)) continue;
      seen.add(`${source}\u0000${g.id}`);
      games.push(newEntry(source, g, now));
      report.added.push(`${g.title} (${source})`);
      added += 1;
    }
    report.byStore[source] = { had: had.length, found: store.games.length, added };
  }
  // Stores nothing here can see: not installed, unless set up by hand (below).
  for (const g of games) if (!known.has(g.sourceName) && g.sourceName !== undefined) want.set(g, false);
  for (const g of games) if (!g.sourceName && !want.has(g)) want.set(g, false);

  // Games set up by hand in a launcher (Heroic's own list, Faugus). By the
  // store's id when the launcher gives one; otherwise by title: the copy
  // already installed, else one from a store nothing here sees, else the first.
  for (const g of sideloaded) {
    if (!g.installed) continue;
    let hit = null;
    for (const [source, id] of Object.entries(g.ids || {})) {
      if (id) hit = hit || games.find((x) => x.sourceName === source && String(x.providerGameId) === String(id));
    }
    if (!hit) {
      const same = games.filter((x) => normTitle(x.name) === normTitle(g.title));
      hit = same.find((x) => want.get(x) === true || (!want.has(x) && x.isInstalled)) || same.find((x) => !known.has(x.sourceName)) || same[0] || null;
    }
    if (hit) { want.set(hit, true); continue; }
    // No entry answers to it: a game of its own, from no store.
    seen.add(`\u0000${g.id}`);
    games.push(newEntry('', g, now));
    report.added.push(`${g.title} (added by hand)`);
  }

  for (const [g, on] of want) {
    if (Boolean(g.isInstalled) === on) continue;
    g.isInstalled = on;
    g.modified = now;
    (on ? report.installed : report.uninstalled).push(g.name);
  }

  report.total = games.length;
  const file = {
    schemaVersion: 1,
    generatedAtUtc: now,
    generator: { name: 'GameGeek Heroic Exporter', version: VERSION },
    playnite: { databaseGameCount: games.length },
    export: {
      totalGames: games.length, databaseGameCount: games.length, excludedGameCount: 0,
      steamAppIdCount: games.filter((g) => g.steamAppIdConfidence === 'exact').length,
      formats: ['json'], automatic: true, trigger: 'launcher-change',
    },
    games,
  };
  return { file, report };
}

/** True when two files hold the same games, whenever they were made. */
export const sameGames = (a, b) => JSON.stringify(a?.games) === JSON.stringify(b?.games);

function findDrop(root) {
  let dirs = [];
  try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { /* none */ }
  if (dirs.length !== 1) throw new Error(`expected one user folder in ${root}, found ${dirs.length}: name it with --out or GAMEGEEK_EXPORT_OUT`);
  return path.join(root, dirs[0], FILE);
}

/** Run once. Returns the report; writes only when the games changed, and never on `dryRun`. */
export function run(opts = {}) {
  const home = os.homedir();
  const heroicDir = opts.heroicDir || process.env.HEROIC_CONFIG_DIR || path.join(home, '.config', 'heroic');
  const steamDir = opts.steamDir || process.env.STEAM_DIR || path.join(home, '.local', 'share', 'Steam');
  const faugusDir = opts.faugusDir || process.env.FAUGUS_DATA_DIR || path.join(home, '.local', 'share', 'faugus-launcher');
  const out = opts.out || process.env.GAMEGEEK_EXPORT_OUT || findDrop(path.join(home, 'Nextcloud', 'Files', 'gamegeek-import'));
  const stateDir = opts.stateDir || process.env.GAMEGEEK_EXPORT_STATE || path.join(home, '.local', 'share', 'gamegeek-export');
  const keep = path.join(stateDir, 'last-good.json');

  // The base is the file in the drop folder; failing that, the copy kept of the last one written.
  let base = readJson(out);
  if (!base || base.schemaVersion !== 1 || !Array.isArray(base.games) || base.games.length === 0) base = readJson(keep);
  if (!base || base.schemaVersion !== 1 || !Array.isArray(base.games) || base.games.length === 0) {
    throw new Error(`no library file to start from at ${out} (nor a kept copy at ${keep}): without it every game would be given a new id and GameGeek would add a second copy of each`);
  }

  const faugusConfig = opts.faugusConfig || process.env.FAUGUS_CONFIG_DIR || path.join(home, '.config', 'faugus-launcher');
  const asked = (opts.askFaugus || askFaugus)();
  const steam = readSteamInstalled(steamDir);
  const heroicInstalled = { Epic: 'legendaryConfig/legendary/installed.json', GOG: 'gog_store/installed.json', Amazon: 'nile_config/nile/installed.json' };
  const installs = [
    ...Object.entries(heroicInstalled).flatMap(([source, rel]) => installDirs(source, [path.join(heroicDir, rel)])),
    ...installDirs('Epic', [path.join(faugusConfig, 'legendary', 'installed.json')]),
    ...installDirs('GOG', [path.join(faugusConfig, 'gog', 'installed.json')]),
  ];
  const extras = epicExtras([path.join(faugusConfig, 'legendary', 'metadata'), path.join(heroicDir, 'legendaryConfig', 'legendary', 'metadata')]);
  const { file, report } = build({
    base,
    stores: {
      Epic: without(mergeStores(faugusStore(asked?.Epic, path.join(faugusConfig, 'legendary', 'installed.json')), readHeroicStore(heroicDir, 'legendary_library.json', ['legendaryConfig/legendary/installed.json'])), extras),
      GOG: mergeStores(faugusStore(asked?.GOG, path.join(faugusConfig, 'gog', 'installed.json')), readHeroicStore(heroicDir, 'gog_library.json', ['gog_store/installed.json'])),
      Amazon: readHeroicStore(heroicDir, 'nile_library.json', ['nile_config/nile/installed.json']),
      Steam: steam && { ...steam, complete: false },
    },
    sideloaded: [...readSideloaded(heroicDir), ...readFaugus(faugusDir, installs)],
    now: opts.now,
  });
  report.out = out;
  report.changed = !sameGames(base, file);
  report.written = false;
  const target = opts.preview || (opts.dryRun ? null : out);
  if (target && (report.changed || opts.preview)) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`);
    report.written = target;
    if (!opts.preview) {
      fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(keep, `${JSON.stringify(file)}\n`);
    }
  }
  return report;
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const report = run({ dryRun: argv.includes('--dry-run'), preview: arg('--preview'), out: arg('--out') });
  const line = (label, list) => (list.length ? `  ${label} ${list.length}: ${list.slice(0, 8).join('; ')}${list.length > 8 ? '; …' : ''}` : null);
  console.log([
    `gamegeek export: ${report.total} games, ${report.changed ? 'changed' : 'no change'}${report.written ? `, written to ${report.written}` : ', nothing written'}`,
    ...Object.entries(report.byStore).map(([s, c]) => `  ${s}: ${c.found} found, ${c.had} known before, ${c.added} new`),
    line('new', report.added), line('now installed', report.installed), line('no longer installed', report.uninstalled),
    ...report.skippedStores.map((s) => `  WARNING ${s.source}: ${s.found === null ? 'list not readable' : `only ${s.found} found against ${s.had} known`}; left as it was`),
  ].filter(Boolean).join('\n'));
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (err) { console.error(`gamegeek export: ${err.message}`); process.exit(1); }
}
