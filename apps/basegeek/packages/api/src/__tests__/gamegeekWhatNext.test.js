/**
 * gamegeekWhatNext.test.js — "what should I play next?" (WHAT_NEXT_SPEC).
 *
 *   1. The candidate set is COMPUTED from the taste model: Playing first,
 *      then Backlog/unshelved; owned, this household only. No hours anywhere.
 *      The model only ranks the shortlist; an invented id settles on the
 *      fallback.
 *   2. The switch is respected server-side: opt-in off → no model call.
 *   3. Payload is X6 only — no descriptions, reviews, notes or sessions.
 *   4. No vectors/seeds → the pre-vector answer (newest owned-unplayed).
 *   5. The fallback is the shortlist's own order with its "because" reasons.
 *
 * aiService is mocked; embeddings fetch is stubbed. Mongoose models are real
 * against in-memory Mongo, like the other gateway suites.
 */

import { jest, describe, test, expect, beforeAll, beforeEach, afterEach, afterAll } from '@jest/globals';
import mongoose from 'mongoose';

const callAI = jest.fn();
const aiServiceMock = { callAI, lastProviderInfo: { provider: 'groq', model: 'llama-test' } };
jest.unstable_mockModule('../services/aiService.js', () => ({ default: aiServiceMock }));

const { Game } = await import('../graphql/gamegeek/models/game.js');
const { GamePlayer } = await import('../graphql/gamegeek/models/gamePlayer.js');
const { GameVector } = await import('../graphql/catalog/models/GameVector.js');
const { User } = await import('../models/user.js');
const { resolvers } = await import('../graphql/gamegeek/resolvers.js');
const library = await import('../graphql/gamegeek/library.js');
const { _resetCounters } = await import('../services/aiFeatureRunner.js');
const logger = (await import('../lib/logger.js')).default;
const catalogSemantic = await import('../graphql/catalog/catalogSemantic.js');
const semantic = await import('../graphql/notegeek/semantic.js');
const { embeddingsConfig } = await import('../graphql/notegeek/embeddings.js');

const Q = resolvers.Query;
const ALICE = new mongoose.Types.ObjectId();
const ctx = (userId) => (userId ? { user: { id: String(userId) } } : { user: null });
const TEST_URL = 'http://embeddings.test:11434';

const realFetch = globalThis.fetch;
beforeAll(async () => {
  await Promise.all([Game.db.asPromise(), User.db.asPromise(), GameVector.init()]);
  await User.create({ _id: ALICE, username: 'alice-whatnext', passwordHash: 'x'.repeat(20) });
}, 60000);

beforeEach(() => {
  process.env.EMBEDDINGS_URL = TEST_URL;
  callAI.mockReset();
  aiServiceMock.lastProviderInfo = { provider: 'groq', model: 'llama-test' };
  _resetCounters();
  semantic._resetSemanticState();
  catalogSemantic._resetCatalogState();
  globalThis.fetch = jest.fn(() =>
    Promise.resolve({
      ok: true, status: 200,
      // 1024 dims — the mxbai dim check; the first three axes carry the mood.
      json: async () => ({ embeddings: [Object.assign(new Array(1024).fill(0), { 0: 0.5, 1: 0.5, 2: 0.5 })] }),
      text: async () => '',
    }),
  );
});

afterEach(async () => {
  globalThis.fetch = realFetch;
  delete process.env.EMBEDDINGS_URL;
  await Promise.all([Game.deleteMany({}), GamePlayer.deleteMany({}), GameVector.deleteMany({})]);
});

afterAll(async () => {
  await User.deleteMany({ username: 'alice-whatnext' });
  await Promise.all([Game.db.close(), User.db.close()]);
});

async function setOptIn(value) {
  await User.updateOne({ _id: ALICE }, { $set: { appPreferences: { gamegeek: { playAssistant: value } } } });
}

const mkGame = (fields = {}) =>
  Game.create({ householdId: 'default', title: 'Untitled', owned: true, copies: [{ platform: 'pc' }], ...fields });
const mkPlayer = (fields = {}) =>
  GamePlayer.create({ householdId: 'default', userId: String(ALICE), ...fields });
const mkVec = (itemId, vector, householdId = 'default') =>
  GameVector.create({ itemId, householdId, model: embeddingsConfig().model, hash: 'h', vector, indexedAt: new Date() });
/** Stored vectors are the model's real 1024 dims; the first three axes carry the test ranking. */
const vec = (a, b, c) => Object.assign(new Array(1024).fill(0), { 0: a, 1: b, 2: c });

/** One seed + two candidates with planted vectors. */
async function plant() {
  const seed = await mkGame({ title: 'Loved Game', description: 'never sent' });
  const c1 = await mkGame({ title: 'Candidate One', description: 'never sent' });
  const c2 = await mkGame({ title: 'Candidate Two' });
  await Promise.all([mkVec(seed._id, vec(1, 0, 0)), mkVec(c1._id, vec(0.9, 0.1, 0)), mkVec(c2._id, vec(0.2, 0.9, 0))]);
  await mkPlayer({ gameId: seed._id, favorite: true, rating: 5 });
  return { seed, c1, c2 };
}
const sentPayload = () => JSON.parse(callAI.mock.calls[0][1].messages[1].content);

describe('gameWhatNext — opt-in and fallback', () => {
  test('off: the deterministic shortlist answers with "because" reasons, no model call', async () => {
    await setOptIn(false);
    const { c1 } = await plant();
    const res = await Q.gameWhatNext(null, { limit: 5 }, ctx(ALICE));
    expect(callAI).not.toHaveBeenCalled();
    expect(res.provenance).toMatchObject({ source: 'fallback', reason: 'disabled', model: null });
    expect(res.picks[0]).toMatchObject({ gameId: String(c1._id), why: 'Because you loved Loved Game.' });
    expect(res.picks[0].game.title).toBe('Candidate One');
  });

  test('a mood-only pick falls back with "Fits your mood: …"', async () => {
    await setOptIn(false);
    const { c2 } = await plant();
    // The fetch stub embeds every text as [0.5,0.5,0.5]: dot gives c2 0.55,
    // c1 0.50 — the mood queue claims Candidate Two before any seed queue.
    const res = await Q.gameWhatNext(null, { limit: 5, mood: 'short and chill' }, ctx(ALICE));
    expect(callAI).not.toHaveBeenCalled();
    expect(res.picks[0]).toMatchObject({ gameId: String(c2._id), why: 'Fits your mood: "short and chill".' });
  });

  test('an id the model was never given settles on the fallback', async () => {
    await setOptIn(true);
    await plant();
    callAI.mockResolvedValue(JSON.stringify({ picks: [{ gameId: String(new mongoose.Types.ObjectId()), why: 'invented' }] }));
    const res = await Q.gameWhatNext(null, { limit: 5 }, ctx(ALICE));
    expect(res.provenance).toMatchObject({ source: 'fallback', reason: 'invalid' });
    expect(res.picks[0].why).toMatch(/^Because you loved /);
  });

  test('the model path: picks carry their game; provenance names the model', async () => {
    await setOptIn(true);
    const { c1 } = await plant();
    // Candidates are handed to the model as short labels — "c1" is the first.
    callAI.mockResolvedValue(JSON.stringify({ picks: [{ gameId: 'c1', why: 'Short and brilliant.' }] }));
    const res = await Q.gameWhatNext(null, { limit: 5 }, ctx(ALICE));
    expect(res.provenance).toMatchObject({ source: 'model', model: 'llama-test', provider: 'groq' });
    expect(res.picks[0]).toMatchObject({ gameId: String(c1._id), why: 'Short and brilliant.' });
  });

  test('a bad id among good ones: the good survive, the fallback tops up, counts are logged', async () => {
    await setOptIn(true);
    const { c1, c2 } = await plant();
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    callAI.mockResolvedValue(JSON.stringify({
      picks: [
        { gameId: 'c1', why: 'the model pick' },
        { gameId: 'bogus-id', why: 'lost' },
        { gameId: 'c1', why: 'a repeat' },
      ],
    }));
    const res = await Q.gameWhatNext(null, { limit: 5 }, ctx(ALICE));
    expect(res.provenance.source).toBe('model');
    expect(res.picks.map((p) => p.gameId)).toEqual([String(c1._id), String(c2._id)]);
    expect(res.picks[0].why).toBe('the model pick');
    expect(res.picks[1].why).toBe('Because you loved Loved Game.'); // the top-up keeps its fallback why
    const logLine = warnSpy.mock.calls.find(([arg]) => arg?.returned === 3);
    expect(logLine).toBeDefined();
    expect(logLine[0]).toMatchObject({
      app: 'gamegeek', feature: 'whatnext',
      returned: 3, kept: 1, unknownIds: 1, duplicates: 1, overLimit: 0, toppedUp: 1,
    });
    // Diagnostics are counts only — no ids, titles or reasons.
    expect(JSON.stringify(logLine[0])).not.toContain(String(c1._id));
    expect(JSON.stringify(logLine[0])).not.toContain('bogus-id');
    warnSpy.mockRestore();
  });
});

describe('gameWhatNext — prompt and runner options', () => {
  test('the prompt carries the live-testing rules', () => {
    const p = library.GAME_WHAT_NEXT_SYSTEM_PROMPT;
    expect(p).toContain('outranks the seeds');
    expect(p).toContain('stand behind');
    expect(p).toContain('or null when the\n  candidate came from the mood');
  });
});

describe('gameWhatNext — what the model sees (X6)', () => {
  test('seeds, mood and X6 candidate fields only — never descriptions or player data', async () => {
    await setOptIn(true);
    const { seed } = await plant();
    expect(seed).toBeDefined();
    callAI.mockResolvedValue(JSON.stringify({ picks: [] }));
    await Q.gameWhatNext(null, { limit: 5, mood: 'short and chill' }, ctx(ALICE));

    const sent = sentPayload();
    expect(sent.mood).toBe('short and chill');
    expect(sent.limit).toBe(5);
    expect(sent.seeds).toEqual([
      { title: 'Loved Game', genres: [], rating: 5, why: 'loved' },
    ]);
    expect(sent.avoid).toEqual([]);
    expect(sent.candidates).toHaveLength(2);
    expect(sent.candidates.map((c) => c.id)).toEqual(['c1', 'c2']); // short labels, never ObjectIds
    for (const c of sent.candidates) {
      expect(Object.keys(c).sort()).toEqual(['because', 'genres', 'hoursToBeat', 'id', 'modes', 'playing', 'tags', 'title', 'year']);
    }
    // With a mood, the mood queue claims its top hit first (because null);
    // the seed-attributed pick follows.
    expect(sent.candidates[0].because).toBeNull();
    expect(sent.candidates[1].because).toBe('Loved Game');
    const raw = callAI.mock.calls[0][1].messages[1].content;
    for (const never of ['description', 'never sent', 'review', 'notes', 'sessions', 'coverPath']) {
      expect(raw).not.toContain(never);
    }
  });

  test('a foreign household contributes no seeds, no candidates, no vectors', async () => {
    await setOptIn(true);
    const { c1 } = await plant();
    const foreign = await mkGame({ title: 'Foreign Game', householdId: 'other-house' });
    await mkVec(foreign._id, vec(0.95, 0.05, 0), 'other-house');
    // Even a state row pointing at the foreign game must not seed it.
    await mkPlayer({ gameId: foreign._id, favorite: true, rating: 5 });
    callAI.mockResolvedValue(JSON.stringify({ picks: [] }));
    await Q.gameWhatNext(null, { limit: 5 }, ctx(ALICE));
    const sent = sentPayload();
    expect(sent.seeds.map((s) => s.title)).toEqual(['Loved Game']);
    expect(sent.candidates.map((c) => c.title)).toEqual(['Candidate One', 'Candidate Two']);
  });

  test('20 realistic candidates + 5 seeds stays under 8 000 chars', async () => {
    await setOptIn(true);
    const seeds = [];
    for (let i = 0; i < 5; i += 1) {
      seeds.push(await mkGame({ title: `The Elder Scrolls ${i}: A Rather Long Subtitle` }));
      await mkVec(seeds[i]._id, vec(1 - i * 0.1, i * 0.1, 0));
      await mkPlayer({ gameId: seeds[i]._id, rating: 5 });
    }
    for (let i = 0; i < 20; i += 1) {
      const g = await mkGame({
        title: `Candidate With A Fairly Long Title ${i}: The Extended Edition`,
        genres: ['Action', 'RPG'], tags: ['open-world', 'singleplayer', 'story-rich', 'atmospheric'],
        modes: ['single'], timeToBeat: { main: 42 },
        releaseDate: new Date(Date.UTC(2015 + (i % 10), 0, 1)),
      });
      await mkVec(g._id, vec(0.5 + i * 0.01, 0.4, 0.1));
    }
    callAI.mockResolvedValue(JSON.stringify({ picks: [] }));
    await Q.gameWhatNext(null, { limit: 10, mood: 'something short and co-op for tonight' }, ctx(ALICE));
    const raw = callAI.mock.calls[0][1].messages[1].content;
    expect(raw.length).toBeLessThanOrEqual(8000);
    expect(sentPayload().candidates.length).toBeLessThanOrEqual(20);
    expect(sentPayload().seeds).toHaveLength(5);
  });
});

describe('gameWhatNext — pre-vector fallback (W4)', () => {
  test('no vectors at all → Playing first, then newest Backlog, each with its why', async () => {
    await setOptIn(true);
    const older = await mkGame({ title: 'Older Addition', createdAt: new Date('2026-01-01') });
    const newer = await mkGame({ title: 'Newer Addition', createdAt: new Date('2026-02-01') });
    const ready = await mkGame({ title: 'Installed Game', createdAt: new Date('2025-01-01') });
    const finished = await mkGame({ title: 'Finished Game', createdAt: new Date('2026-03-01') });
    await mkPlayer({ gameId: ready._id, shelf: 'playing', hoursPlayed: 3 });
    await mkPlayer({ gameId: finished._id, shelf: 'finished' });
    callAI.mockResolvedValue(JSON.stringify({ picks: [] }));
    const res = await Q.gameWhatNext(null, { limit: 5 }, ctx(ALICE));
    const sent = sentPayload();
    expect(sent.candidates.map((c) => c.title)).toEqual(['Installed Game', 'Newer Addition', 'Older Addition']);
    expect(sent.candidates.map((c) => c.playing)).toEqual([true, false, false]);
    expect(sent.candidates[0].because).toBeNull();
    // And the deterministic fallback for the same set says why.
    await setOptIn(false);
    const off = await Q.gameWhatNext(null, { limit: 5 }, ctx(ALICE));
    expect(off.picks.map((p) => p.gameId)).toEqual([String(ready._id), String(newer._id), String(older._id)]);
    expect(off.picks[0].why).toBe('Installed and ready to play.');
    expect(off.picks[1].why).toBe('One of the most recent additions to your library.');
    expect(res).toBeDefined();
  });
});

describe('gameWhatNext — the taste model (TASTE_MODEL.md)', () => {
  test('a Playing game is a candidate, and Playing comes before Backlog', async () => {
    await setOptIn(false);
    const { c1, c2 } = await plant();
    // Far from the seed — on similarity alone it would rank last.
    const ready = await mkGame({ title: 'Installed Far Game' });
    await mkVec(ready._id, vec(0, 0, 1));
    await mkPlayer({ gameId: ready._id, shelf: 'playing', hoursPlayed: 12 });
    const res = await Q.gameWhatNext(null, { limit: 5 }, ctx(ALICE));
    expect(res.picks.map((p) => p.gameId)).toEqual([String(ready._id), String(c1._id), String(c2._id)]);
  });

  test('Playing never takes more than its share of the shortlist', async () => {
    await setOptIn(true);
    await plant();
    for (let i = 0; i < library.PLAYING_SHORTLIST + 3; i += 1) {
      const g = await mkGame({ title: `Installed ${i}` });
      await mkVec(g._id, vec(0.95, 0.05, 0));
      await mkPlayer({ gameId: g._id, shelf: 'playing' });
    }
    callAI.mockResolvedValue(JSON.stringify({ picks: [] }));
    await Q.gameWhatNext(null, { limit: 5 }, ctx(ALICE));
    const cands = sentPayload().candidates;
    expect(cands.filter((c) => c.playing)).toHaveLength(library.PLAYING_SHORTLIST);
    expect(cands.slice(0, library.PLAYING_SHORTLIST).every((c) => c.playing)).toBe(true);
    expect(cands.map((c) => c.title)).toEqual(expect.arrayContaining(['Candidate One', 'Candidate Two']));
  });

  test('hours never seed and never exclude; lastPlayedAt never seeds', async () => {
    await setOptIn(false);
    const { c1, c2 } = await plant();
    const grind = await mkGame({ title: 'Many Hours Unrated' });
    const recent = await mkGame({ title: 'Recently Launched' });
    const started = await mkGame({ title: 'Backlog With Hours' });
    await Promise.all([mkVec(grind._id, vec(0, 1, 0)), mkVec(recent._id, vec(0, 0.9, 0.1)), mkVec(started._id, vec(0.8, 0.2, 0))]);
    await mkPlayer({ gameId: grind._id, hoursPlayed: 200 });
    await mkPlayer({ gameId: recent._id, lastPlayedAt: new Date() });
    await mkPlayer({ gameId: started._id, shelf: 'backlog', hoursPlayed: 7 });
    const res = await Q.gameWhatNext(null, { limit: 10 }, ctx(ALICE));
    const ids = res.picks.map((p) => p.gameId);
    // Neither hours nor a recent launch made a seed: both are still candidates,
    // and every reason names the one loved game.
    expect(ids).toEqual(expect.arrayContaining([String(grind._id), String(recent._id), String(started._id), String(c1._id), String(c2._id)]));
    expect(res.picks.every((p) => p.why === 'Because you loved Loved Game.')).toBe(true);
  });

  test('On hold, Finished, Abandoned, Wishlist and 1–3★ games are never candidates', async () => {
    await setOptIn(false);
    const { c1, c2 } = await plant();
    const out = [];
    for (const [title, state] of [
      ['On Hold Game', { shelf: 'on-hold' }],
      ['Finished Game', { shelf: 'finished' }],
      ['Abandoned Game', { shelf: 'abandoned' }],
      ['Wishlist Game', { shelf: 'wishlist' }],
      ['Three Star Backlog', { shelf: 'backlog', rating: 3 }],
      ['One Star Playing', { shelf: 'playing', rating: 1 }],
    ]) {
      const g = await mkGame({ title });
      await mkVec(g._id, vec(0.99, 0.01, 0));
      await mkPlayer({ gameId: g._id, ...state });
      out.push(String(g._id));
    }
    const res = await Q.gameWhatNext(null, { limit: 10 }, ctx(ALICE));
    expect(res.picks.map((p) => p.gameId)).toEqual([String(c1._id), String(c2._id)]);
    for (const id of out) expect(res.picks.map((p) => p.gameId)).not.toContain(id);
  });

  test('1–3★ games travel as "avoid", lowest first, with what the rating means', async () => {
    await setOptIn(true);
    await plant();
    for (const [title, rating] of [['Okay Game', 3], ['Hated Game', 1], ['Meh Game', 2], ['Great Game', 4]]) {
      const g = await mkGame({ title, genres: ['Puzzle'] });
      await mkPlayer({ gameId: g._id, rating, shelf: 'finished' });
    }
    callAI.mockResolvedValue(JSON.stringify({ picks: [] }));
    await Q.gameWhatNext(null, { limit: 5 }, ctx(ALICE));
    const { avoid } = sentPayload();
    expect(avoid.map((a) => [a.title, a.rating])).toEqual([['Hated Game', 1], ['Meh Game', 2], ['Okay Game', 3]]);
    expect(avoid[0]).toEqual({ title: 'Hated Game', genres: ['Puzzle'], rating: 1, meaning: library.LOW_RATING_MEANING[1] });
    expect(avoid[1].meaning).toMatch(/hook/);
    expect(avoid[2].meaning).toMatch(/not their type/);
  });

  test('pickGameSeeds: favourite or 4–5★ only — hours and lastPlayedAt are not read', () => {
    const ids = Array.from({ length: 4 }, () => String(new mongoose.Types.ObjectId()));
    const rows = [
      { gameId: ids[0], hoursPlayed: 500, lastPlayedAt: new Date() },
      { gameId: ids[1], rating: 4 },
      { gameId: ids[2], favorite: true },
      { gameId: ids[3], rating: 3, hoursPlayed: 90 },
    ];
    const seeds = library.pickGameSeeds(rows, new Set(ids));
    expect(seeds.map((s) => s.id)).toEqual([ids[2], ids[1]]);
  });

  test('no part of the prompt or payload mentions hours played', async () => {
    expect(library.GAME_WHAT_NEXT_SYSTEM_PROMPT).not.toMatch(/hours they gave|many hours|played lately|hoursPlayed/);
    expect(library.GAME_WHAT_NEXT_SYSTEM_PROMPT).toContain('"playing": true');
    await setOptIn(true);
    await plant();
    callAI.mockResolvedValue(JSON.stringify({ picks: [] }));
    await Q.gameWhatNext(null, { limit: 5 }, ctx(ALICE));
    expect(callAI.mock.calls[0][1].messages[1].content).not.toContain('hoursPlayed');
  });
});
