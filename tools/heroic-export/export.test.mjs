// node --test tools/heroic-export/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, epicExtras, faugusStore, installDirs, madeId, mergeStores, normTitle, readFaugus, readHeroicStore, readSideloaded, readSteamInstalled, run, sameGames, without } from './export.mjs';

const NOW = '2027-01-01T12:00:00Z';
const entry = (playniteId, name, sourceName, providerGameId, extra = {}) => ({ playniteId, name, providerGameId, sourceName, isInstalled: false, hidden: false, favorite: false, platforms: ['PC (Windows)'], genres: [], categories: [], tags: [], playtimeSeconds: 0, added: '2026-07-28T18:34:13Z', modified: '2026-10-17T17:15:46Z', ...extra });
const BASE = () => ({ schemaVersion: 1, generatedAtUtc: '2026-12-06T04:38:28Z', games: [
  entry('p-1', 'Heron Quest', 'Epic', 'epic-a', { isInstalled: true, favorite: true, genres: ['Adventure'] }),
  entry('p-2', 'Felt & Nails', 'Epic', 'epic-b'),
  entry('p-3', 'Old Maps', 'GOG', '1001'),
  entry('p-4', 'Rail Baron', 'Steam', '4242', { steamAppId: 4242, steamAppIdConfidence: 'exact' }),
  entry('p-5', 'Sea Thieves', 'Xbox', 'xbox-1', { isInstalled: true, hidden: true }),
  entry('p-6', "Assassin's Shed", 'Ubisoft Connect', '77'),
] });
const by = (file, id) => file.games.find((g) => g.playniteId === id);

test('a known game keeps its id and everything Playnite said of it; only "installed" follows the launcher', () => {
  const { file, report } = build({ base: BASE(), now: NOW, stores: {
    Epic: { games: [{ id: 'epic-a', title: 'Heron Quest', installed: false }, { id: 'epic-b', title: 'Felt & Nails', installed: true }] },
    GOG: { games: [{ id: '1001', title: 'Old Maps', installed: false }] },
  } });
  assert.deepEqual({ ...by(file, 'p-1'), isInstalled: true, modified: '2026-10-17T17:15:46Z' }, BASE().games[0]);
  assert.equal(by(file, 'p-1').isInstalled, false);
  assert.equal(by(file, 'p-2').isInstalled, true);
  assert.deepEqual(by(file, 'p-3'), BASE().games[2]); // untouched, its `modified` too
  assert.deepEqual([report.installed, report.uninstalled.sort()], [['Felt & Nails'], ['Heron Quest', 'Sea Thieves']]);
  assert.equal(file.schemaVersion, 1);
  assert.equal(file.games.length, 6);
});

test('a new game gets an id that is the same on every run, and a second run changes nothing', () => {
  const stores = { Epic: { games: [{ id: 'epic-a', title: 'Heron Quest', installed: true }, { id: 'epic-b', title: 'Felt & Nails' }, { id: 'epic-c', title: 'New Freebie', installed: false, linux: true }] } };
  const first = build({ base: BASE(), now: NOW, stores });
  const made = first.file.games.at(-1);
  assert.deepEqual([made.playniteId, made.name, made.providerGameId, made.sourceName, made.isInstalled, made.platforms], [madeId('Epic', 'epic-c'), 'New Freebie', 'epic-c', 'Epic', false, ['PC (Linux)', 'PC (Windows)']]);
  assert.match(made.playniteId, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(first.report.added, ['New Freebie (Epic)']);
  const again = build({ base: first.file, now: '2027-02-02T00:00:00Z', stores });
  assert.equal(sameGames(first.file, again.file), true);
  assert.deepEqual(again.report.added, []);
});

test('a store that cannot be read, or came back sharply smaller, is left exactly as it was', () => {
  const base = BASE();
  for (let i = 0; i < 8; i += 1) base.games.push(entry(`e-${i}`, `Epic ${i}`, 'Epic', `epic-x${i}`, { isInstalled: i === 0 }));
  const { file, report } = build({ base, now: NOW, stores: { Epic: { games: [{ id: 'epic-a', title: 'Heron Quest', installed: false }] }, GOG: null } });
  assert.deepEqual(file.games.filter((g) => g.sourceName === 'Epic' || g.sourceName === 'GOG'), base.games.filter((g) => g.sourceName === 'Epic' || g.sourceName === 'GOG'));
  assert.deepEqual(report.skippedStores, [{ source: 'Epic', had: 10, found: 1 }, { source: 'GOG', had: 1, found: null }]);
});

test('Steam tells only what is installed: a game it does not list is still owned, and one it lists is new or installed', () => {
  const { file } = build({ base: BASE(), now: NOW, stores: { Steam: { complete: false, games: [{ id: '777', title: 'Pickle Jar', installed: true }] } } });
  assert.equal(by(file, 'p-4').isInstalled, false);
  const made = file.games.at(-1);
  assert.deepEqual([made.name, made.steamAppId, made.steamAppIdConfidence, made.isInstalled], ['Pickle Jar', 777, 'exact', true]);
  const on = build({ base: BASE(), now: NOW, stores: { Steam: { complete: false, games: [{ id: '4242', title: 'Rail Baron', installed: true }] } } });
  assert.equal(by(on.file, 'p-4').isInstalled, true);
});

test('a store nothing here sees is carried forward not installed, unless Heroic has the game added by hand; an unknown hand-added game is its own entry', () => {
  const { file, report } = build({ base: BASE(), now: NOW, stores: {}, sideloaded: [{ id: 'side-1', title: 'Assassin’s  Shed™', installed: true }, { id: 'side-2', title: 'Homebrew', installed: true }] });
  assert.equal(by(file, 'p-5').isInstalled, false);
  assert.equal(by(file, 'p-5').hidden, true);
  assert.equal(by(file, 'p-6').isInstalled, true);
  const made = file.games.at(-1);
  assert.deepEqual([made.name, 'sourceName' in made, made.isInstalled, file.games.length], ['Homebrew', false, true, 7]);
  assert.deepEqual(report.added, ['Homebrew (added by hand)']);
  assert.equal(normTitle('Felt & Nails™: Director’s Cut'), 'feltandnailsdirectorscut');
});

test('reading the launchers: add-ons and redistributables are not games; Steam\'s runtimes are not either', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-export-'));
  const put = (rel, data) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), typeof data === 'string' ? data : JSON.stringify(data)); };
  put('heroic/store_cache/gog_library.json', { games: [{ app_name: '1001', title: 'Old Maps', is_installed: false }, { app_name: 'gog-redist', title: 'Galaxy Common Redistributables', is_installed: true }, { app_name: '1002', title: 'Old Maps: More Maps', install: { is_dlc: true } }, { app_name: '1003', title: 'Sea Charts' }] });
  put('heroic/gog_store/installed.json', { installed: [{ appName: '1003', platform: 'windows' }] });
  put('heroic/store_cache/legendary_library.json', { library: [{ app_name: 'epic-a', title: 'Heron Quest', is_linux_native: true }, { app_name: 'epic-b', title: 'Felt & Nails' }] });
  put('heroic/legendaryConfig/legendary/installed.json', { 'epic-a': { title: 'Heron Quest' } });
  put('heroic/sideload_apps/library.json', { games: [{ app_name: 'abc', title: 'Homebrew', is_installed: true }] });
  put('steam/steamapps/libraryfolders.vdf', `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${path.join(dir, 'steam')}"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"${path.join(dir, 'disk2')}"\n\t}\n}`);
  put('steam/steamapps/appmanifest_1493710.acf', '"AppState"\n{\n\t"appid"\t\t"1493710"\n\t"name"\t\t"Proton Experimental"\n}');
  put('disk2/steamapps/appmanifest_4242.acf', '"AppState"\n{\n\t"appid"\t\t"4242"\n\t"name"\t\t"Rail Baron"\n}');
  const h = path.join(dir, 'heroic');
  assert.deepEqual(readHeroicStore(h, 'gog_library.json', ['gog_store/installed.json']).games, [{ id: '1001', title: 'Old Maps', installed: false, linux: false }, { id: '1003', title: 'Sea Charts', installed: true, linux: false }]);
  assert.deepEqual(readHeroicStore(h, 'legendary_library.json', ['legendaryConfig/legendary/installed.json']).games[0], { id: 'epic-a', title: 'Heron Quest', installed: true, linux: true });
  assert.equal(readHeroicStore(h, 'nile_library.json'), null);
  assert.deepEqual(readSideloaded(h), [{ id: 'abc', title: 'Homebrew', installed: true }]);
  assert.deepEqual(readSteamInstalled(path.join(dir, 'steam')).games, [{ id: '4242', title: 'Rail Baron', installed: true }]);
  assert.equal(readSteamInstalled(path.join(dir, 'nowhere')), null);

  // The whole run: written only when the games changed; refused without a file to start from.
  const out = path.join(dir, 'drop', 'playnite-library.json');
  put('faugus/games.json', [{ title: 'Battle.net', gameid: 'battlenet' }, { title: 'Sea Thieves', gameid: 'sea-thieves', epic_app: '', steam_app: '' }, { title: 'Old Maps', gameid: 'old-maps', gog_app: '1001' }]);
  assert.deepEqual(readFaugus(path.join(dir, 'faugus')).map((g) => [g.title, g.ids.GOG]), [['Sea Thieves', ''], ['Old Maps', '1001']]);
  assert.deepEqual(readFaugus(path.join(dir, 'nowhere')), []);
  const opts = { askFaugus: () => null, faugusConfig: path.join(dir, 'faugus-config'), faugusDir: path.join(dir, 'faugus'), heroicDir: h, steamDir: path.join(dir, 'steam'), out, stateDir: path.join(dir, 'state'), now: NOW };
  assert.throws(() => run(opts), /no library file to start from/);
  put('drop/playnite-library.json', BASE());
  assert.equal(run({ ...opts, dryRun: true }).written, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), BASE());
  const first = run(opts);
  assert.equal(first.written, out);
  assert.deepEqual(first.skippedStores, [{ source: 'Amazon', had: 0, found: null }]);
  const written = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(written.games.find((g) => g.playniteId === 'p-4').isInstalled, true);
  assert.equal(written.games.find((g) => g.playniteId === 'p-1').isInstalled, true);
  // Set up in Faugus: the Xbox game by its title, the GOG game by its id though Heroic calls it not installed.
  assert.equal(written.games.find((g) => g.playniteId === 'p-5').isInstalled, true);
  assert.equal(written.games.find((g) => g.playniteId === 'p-3').isInstalled, true);
  assert.equal(written.games.some((g) => g.name === 'Battle.net'), false);
  const second = run({ ...opts, now: '2027-03-03T00:00:00Z' });
  assert.deepEqual([second.changed, second.written], [false, false]);
  // The drop file lost: the kept copy is the base, and the file comes back.
  fs.writeFileSync(out, '');
  assert.equal(run(opts).changed, false);
});

test('a game set up by hand that a store calls not installed is installed, and says so once: the next run changes nothing', () => {
  const stores = { Epic: { games: [{ id: 'epic-a', title: 'Heron Quest', installed: false }, { id: 'epic-b', title: 'Felt & Nails', installed: false }] } };
  const byHand = [{ id: 'faugus:felt', title: 'Felt and Nails', installed: true, ids: {} }, { id: 'faugus:heron', title: 'Something Else', installed: true, ids: { Epic: 'epic-a' } }];
  const first = build({ base: BASE(), now: NOW, stores, sideloaded: byHand });
  assert.equal(by(first.file, 'p-2').isInstalled, true);
  assert.equal(by(first.file, 'p-1').isInstalled, true);
  assert.equal(by(first.file, 'p-1').modified, '2026-10-17T17:15:46Z'); // was installed, still is: untouched
  assert.deepEqual([first.report.installed, first.report.added], [['Felt & Nails'], []]);
  const again = build({ base: first.file, now: '2027-02-02T00:00:00Z', stores, sideloaded: byHand });
  assert.equal(sameGames(first.file, again.file), true);
});

test('Faugus and Heroic on the same store are one list: every game either has, installed if either says so; neither having a list is no list', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-export-'));
  fs.writeFileSync(path.join(dir, 'installed.json'), JSON.stringify({ 1003: { install_path: '/x' } }));
  const faugus = faugusStore([['1001', 'Old Maps'], ['1003', 'Sea Charts']], path.join(dir, 'installed.json'));
  assert.deepEqual(faugus.games.map((g) => [g.id, g.installed]), [['1001', false], ['1003', true]]);
  assert.equal(faugusStore([], path.join(dir, 'installed.json')), null);
  assert.equal(faugusStore(undefined, path.join(dir, 'nowhere.json')), null);
  const both = mergeStores(faugus, { games: [{ id: '1001', title: 'Old Maps', installed: true, linux: true }, { id: '1009', title: 'Heroic Only', installed: false, linux: false }] });
  assert.deepEqual(both.games.map((g) => [g.id, g.installed, g.linux]), [['1001', true, true], ['1003', true, false], ['1009', false, false]]);
  assert.equal(mergeStores(null, null), null);
  assert.deepEqual(mergeStores(null, faugus), faugus);
});

test('a game added by hand under another title, pointing into a folder a store installed, is that store\'s game; an Epic extra is not a game', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-export-'));
  const put = (rel, data) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), JSON.stringify(data)); };
  put('gog/installed.json', { installed: [{ appName: '77', install_path: '/games/Short Name/' }] });
  put('faugus/games.json', [
    { gameid: 'short-name', title: 'Short Name', path: '/games/Short Name/game.exe' },
    { gameid: 'elsewhere', title: 'Elsewhere', path: '/games/Short Name Two/game.exe' },
    { gameid: 'from-epic', title: 'From Epic', path: '/games/Short Name/x.exe', epic_app: 'e1' },
  ]);
  const installs = installDirs('GOG', [path.join(dir, 'gog/installed.json'), path.join(dir, 'missing.json')]);
  assert.deepEqual(installs, [{ source: 'GOG', id: '77', dir: '/games/Short Name' }]);
  const hand = readFaugus(path.join(dir, 'faugus'), installs);
  assert.deepEqual(hand.map((g) => g.ids.GOG), ['77', '', '']); // a folder that only starts the same is another game; a store id given is kept

  const base = { schemaVersion: 1, games: [{ playniteId: 'p1', name: 'Short Name: The Long Subtitle', providerGameId: '77', sourceName: 'GOG', isInstalled: false }] };
  const { file, report } = build({ base, stores: { GOG: { games: [{ id: '77', title: 'Short Name: The Long Subtitle', installed: false }] } }, sideloaded: [hand[0]], now: 'T' });
  assert.equal(file.games.length, 1);
  assert.equal(file.games[0].isInstalled, true);
  assert.deepEqual(report.added, []);

  put('meta/extra.json', { app_name: 'x1', metadata: { categories: [{ path: 'games' }, { path: 'digitalextras' }] } });
  put('meta/game.json', { app_name: 'g1', metadata: { categories: [{ path: 'games' }] } });
  const extras = epicExtras([path.join(dir, 'meta'), path.join(dir, 'no-such')]);
  assert.deepEqual([...extras], ['x1']);
  assert.deepEqual(without({ games: [{ id: 'x1' }, { id: 'g1' }] }, extras).games, [{ id: 'g1' }]);
  assert.equal(without(null, extras), null);
});
