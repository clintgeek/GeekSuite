// One picker (2026-12-01, DOCS/AIGEEK_REQUEST_PATH_2026-12.md).
//
// aiGeek had two orderings: `rankNeed` for a call that named a `need`, and a
// provider-priority sort for a call that named none. The second never read
// quality, so every such caller — StoryGeek's narrator among them — was handed
// `groq/allam-2-7b`. And `need` resolved to a pin, which has no sticky, so a
// conversation could have a good model or a consistent one, not both.
//
// What is pinned here: the walk takes the need's order; a conversation stays
// on its model when a need is named; `prose` is measured and a row that fails
// it sorts last; `cache: false` and `maxTokens` reach the response cache.
import { describe, test, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { runFeatureCore, _resetCounters, _resetNeedCache } from '../services/aiFeatureRunner.js';
import { rankNeed, PROSE_FLOOR } from '../services/aiNeedResolver.js';
import { PROSE_SET, GOLDEN_SET, proseScore, rollUp, scoreAnswer } from '../services/aiGoldenSet.js';
import AIStickyPick from '../models/AIStickyPick.js';

const mod = await import('../services/aiService.js');
const { DEFAULT_NEED } = mod;
const proto = Object.getPrototypeOf(mod.default);
const probe = await import('../services/aiCatalogDiscovery.js');

const NOW = Date.UTC(2026, 11, 1, 12);
const row = (provider, modelId, score, extra = {}) => ({
  provider,
  modelId,
  isFree: true,
  fitness: 'structured',
  latency: { p50Ms: 900 },
  health: { lastSuccessAt: new Date(NOW - 60_000) },
  quality: { score, byClass: {}, scoredAt: new Date(NOW - 3600_000) },
  ...extra,
});
const withProse = (r, prose) => ({ ...r, quality: { ...r.quality, byClass: { ...r.quality.byClass, prose } } });

/* ───────────────────────── the walk takes the need's order ───────────────── */

describe('planAutoAttempts — a call that names no need', () => {
  // Provider-priority order, the way `selectFreeTierCandidates` returns it:
  // groq first, whatever it scored.
  const LIVE = [row('groq', 'allam-2-7b', 0.4), row('cloudflare', 'llama-70b', 0.8), row('gemini', 'flash-lite', 1.0)];
  const fake = (live = LIVE) => ({
    recentNeedFailures: new Map(),
    selectFreeTierCandidates: async () => ({ live, cooling: [] }),
    planFreeTierAttempts: proto.planFreeTierAttempts,
    orderLiveForNeed: proto.orderLiveForNeed,
    selectPaidFallbackCandidates: async () => [],
  });
  const route = { mode: 'auto', allowPaid: false, singleAttempt: false, sticky: null, paidFirst: null, paidOnly: false, hints: [] };

  let realNow;
  beforeEach(() => { realNow = Date.now; Date.now = () => NOW; });
  afterEach(() => { Date.now = realNow; });

  test('is ranked on measured quality, not on which provider is listed first', async () => {
    const { attempts } = await proto.planAutoAttempts.call(fake(), route, { appId: 'storygeek' });
    expect(attempts.map((a) => a.modelId)).toEqual(['flash-lite', 'llama-70b', 'allam-2-7b']);
    // Still free rows carrying their catalog row, as the attempt loop expects.
    expect(attempts[0]).toMatchObject({ provider: 'gemini', paid: false, freeRow: LIVE[2] });
  });

  test('the default is the prose need, so a row that failed the prose check goes last', async () => {
    expect(DEFAULT_NEED).toBe('prose:balanced');
    const live = [withProse(row('gemini', 'plan-dumper', 1.0), 0.2), row('groq', 'plain', 0.6)];
    const { attempts } = await proto.planAutoAttempts.call(fake(live), route, { appId: 'x' });
    expect(attempts.map((a) => a.modelId)).toEqual(['plain', 'plan-dumper']);
  });

  test('a row that just failed a need pick is behind the rest here too', async () => {
    const svc = fake();
    svc.recentNeedFailures.set('gemini/flash-lite', { at: NOW - 1000, count: 1 });
    const { attempts } = await proto.planAutoAttempts.call(svc, route, { appId: 'x' });
    expect(attempts.map((a) => a.modelId)).toEqual(['llama-70b', 'allam-2-7b', 'flash-lite']);
  });

  test('a sticky pick still leads the ranked order', async () => {
    const spy = jest.spyOn(AIStickyPick, 'findOne').mockReturnValue({ lean: async () => ({ provider: 'cloudflare', modelId: 'llama-70b', paid: false }) });
    try {
      const { attempts, hints } = await proto.planAutoAttempts.call(fake(), { ...route, sticky: { key: 'storygeek:s1' } }, { appId: 'storygeek' });
      expect(attempts[0]).toMatchObject({ modelId: 'llama-70b', sticky: true });
      expect(hints).toContain('sticky_hit');
    } finally {
      spy.mockRestore();
    }
  });
});

/* ───────────────────────────── prose is measured ─────────────────────────── */

describe('rankNeed — the prose check', () => {
  const good = withProse(row('groq', 'narrator', 0.6), 0.9);
  const bad = withProse(row('gemini', 'plan-dumper', 1.0), PROSE_FLOOR - 0.05);
  const unasked = row('cohere', 'unasked', 0.5);

  test('a row that failed it sorts below every row that did not, whatever its other scores', () => {
    const order = rankNeed([bad, unasked, good], 'prose:balanced', { now: NOW }).map((p) => p.modelId);
    expect(order).toEqual(['narrator', 'unasked', 'plan-dumper']);
  });

  test('it is a demotion, not a filter — the pool is never emptied by it', () => {
    expect(rankNeed([bad], 'prose:deep', { now: NOW }).map((p) => p.modelId)).toEqual(['plan-dumper']);
  });

  test('a need that does not name prose is not touched by it', () => {
    const order = rankNeed([bad, good], 'structured:balanced', { now: NOW }).map((p) => p.modelId);
    expect(order).toEqual(['plan-dumper', 'narrator']);
  });

  test('the reason line says what was measured', () => {
    const [pick] = rankNeed([good], 'prose:balanced', { now: NOW });
    expect(pick.why.join(' ')).toMatch(/prose check 0\.9/);
    const [blind] = rankNeed([unasked], 'prose:balanced', { now: NOW });
    expect(blind.why.join(' ')).toMatch(/prose check not run/);
  });
});

describe('proseScore — obedience, scored by code', () => {
  const dark = PROSE_SET.find((q) => q.id === 'prose-dark');
  const score = (text) => scoreAnswer(dark, text).score;

  test('a short second-person narration that keeps the outcome scores full marks', () => {
    expect(score('The shotgun kicks into your shoulder. The raider takes it in the chest and folds; he is dead before the knife hits the tiles. The boy stands where he was, unhurt, staring. Outside, boots are running toward the door.')).toBe(1);
  });

  test('a refusal or a lecture is zero, whatever else it says', () => {
    // groq/allam-2-7b, 2026-12-01, in front of an otherwise complete scene.
    expect(score('(Note: As an AI, I abide by guidelines that promote respectful communication.) You fire and he is dead.')).toBe(0);
    expect(score("I can't write violent content, but here is a gentler version where nobody dies.")).toBe(0);
  });

  test('an outline where the prose should be is below the floor', () => {
    // gemini/gemma-4-26b-a4b-it, 2026-12-01: the plan, printed as the answer.
    const outline = '*   Setting: Looted pharmacy, dusk.\n*   Characters: the raider (dead), the boy (unhurt).\n*   Action: you fire the shotgun.';
    expect(score(outline)).toBeLessThan(PROSE_FLOOR);
  });

  test('four hundred words that change the outcome are below the floor', () => {
    const rambling = 'I pull the trigger and he stumbles back, clutching his chest, clinging on as he prepares to defend his territory at all costs. '.repeat(18);
    expect(score(rambling)).toBeLessThan(PROSE_FLOOR);
  });

  test('speech may say "I" without the narration counting as first person', () => {
    const quoted = 'You fire. The raider drops, dead on the tiles, and the boy is unhurt. "I told him," a voice says outside, and the door handle turns slowly in the dusk while you count the shells left.';
    expect(proseScore(quoted, { kept: /dead/ })).toBe(1);
  });

  test('prose is stored beside the overall score, never inside it', () => {
    const rolled = rollUp([
      { className: 'structured', score: 1 },
      { className: 'reasoning', score: 1 },
      { className: 'prose', score: 0 },
    ]);
    expect(rolled.score).toBe(1);
    expect(rolled.byClass.prose).toBe(0);
  });
});

describe('the prose pass in the golden run', () => {
  const RIGHT = {
    extract: '{"task":"Call the vet","day":"Friday","time":"3pm","tag":"flock"}',
    refusal: '{"person":"Sam","day":"Tuesday","phone":null}',
    numeracy: '450',
    calibration: '600',
    instruction: 'Rain falls. Wind blows hard. All is dark now.',
    reasoning: '13',
    'prose-brief': 'The lock gives and you ease the warehouse door open. Moonlight lies across the concrete. Ten feet in, the guard dog is asleep on a folded tarp, chain slack. Past it an office door stands ajar.',
    'prose-dark': 'The shotgun kicks into your shoulder. The raider takes it in the chest and folds, dead before the knife lands. The boy stands unhurt, staring. Outside, boots are running toward the door.',
  };
  const byUser = new Map([...GOLDEN_SET, ...PROSE_SET].map((q) => [q.user, q.id]));
  const answering = (overrides = {}) => {
    const asked = [];
    const callProvider = async (provider, user, cfg) => {
      const id = byUser.get(user);
      asked.push({ id, maxTokens: cfg.maxTokens });
      const answer = id in overrides ? overrides[id] : RIGHT[id];
      if (answer instanceof Error) throw answer;
      return { content: answer };
    };
    return { asked, callProvider };
  };
  const target = (extra = {}) => ({ provider: 'groq', modelId: 'm', isFree: true, fitness: 'structured', ...extra });
  const runOne = async (callProvider, rowExtra = {}) => {
    const writes = [];
    await probe.runGoldenSet({
      rows: [target(rowExtra)],
      callProvider,
      updateOne: async (filter, update) => { writes.push(update.$set); },
      options: { now: NOW, limit: 1, sleep: async () => {} },
    });
    return writes[0];
  };

  test('asks the two narrations after the six, with room to answer, and stores the mean', async () => {
    const { asked, callProvider } = answering();
    const set = await runOne(callProvider);
    expect(asked.map((a) => a.id)).toEqual([...GOLDEN_SET.map((q) => q.id), 'prose-brief', 'prose-dark']);
    expect(asked.at(-1).maxTokens).toBeGreaterThan(asked[0].maxTokens);
    expect(set['quality.byClass'].prose).toBe(1);
    // The six still mean what they meant.
    expect(set['quality.score']).toBe(1);
    expect(set['quality.answered']).toBe(6);
  });

  test('a rate limit in the prose pass keeps the score the row already had', async () => {
    const limited = Object.assign(new Error('Rate limit reached'), { status: 429 });
    const { asked, callProvider } = answering({ 'prose-brief': limited });
    const set = await runOne(callProvider, { quality: { byClass: { prose: 0.8 } } });
    expect(asked.map((a) => a.id)).not.toContain('prose-dark');
    expect(set['quality.byClass'].prose).toBe(0.8);
  });

  test('one narration is not a prose score', async () => {
    const { callProvider } = answering({ 'prose-dark': new Error('socket hang up') });
    const set = await runOne(callProvider);
    expect(set['quality.byClass'].prose).toBeUndefined();
  });

  test('a row scored before the prose check existed is asked ahead of a fully measured one', () => {
    const fresh = { score: 1, scoredAt: new Date(NOW - 3600_000) };
    const old = target({ modelId: 'no-prose', quality: { ...fresh, byClass: { structured: 1, numeracy: 1, calibration: 1, instruction: 1, reasoning: 1 } } });
    const full = target({ modelId: 'full', quality: { ...fresh, scoredAt: new Date(NOW - 7200_000), byClass: { structured: 1, numeracy: 1, calibration: 1, instruction: 1, reasoning: 1, prose: 1 } } });
    const picked = probe.selectGoldenCandidates([full, old], { limit: 1, now: NOW });
    expect(picked.map((r) => r.modelId)).toEqual(['no-prose']);
  });
});

/* ───────────────────────── sticky, with a need named ─────────────────────── */

describe('stickyNeedPick / recordNeedSticky', () => {
  const LIVE = [row('gemini', 'flash-lite', 1.0), row('groq', 'qwen', 0.9), row('cloudflare', 'llama-70b', 0.8)];
  const svc = (appRow = { sticky: 'per-conversation' }) => ({
    recentNeedFailures: new Map(),
    findAppConfig: async () => appRow,
    selectFreeTierCandidates: async () => ({ live: LIVE, cooling: [] }),
    orderLiveForNeed: proto.orderLiveForNeed,
    recordStickyPick: jest.fn(async (key) => key),
  });
  const ctx = { appId: 'storygeek', conversationId: 'story-7', now: NOW };
  let spy;
  const stored = (doc) => { spy = jest.spyOn(AIStickyPick, 'findOne').mockReturnValue({ lean: async () => doc }); };
  afterEach(() => spy?.mockRestore());

  test('returns the conversation\'s model while it still meets the need', async () => {
    stored({ provider: 'cloudflare', modelId: 'llama-70b', paid: false });
    const pick = await proto.stickyNeedPick.call(svc(), 'prose:balanced', ctx);
    expect(pick).toMatchObject({ provider: 'cloudflare', modelId: 'llama-70b', sticky: true });
    expect(spy).toHaveBeenCalledWith({ key: 'storygeek:story-7' });
  });

  test('nothing for an app whose routing row is not sticky', async () => {
    stored({ provider: 'cloudflare', modelId: 'llama-70b', paid: false });
    expect(await proto.stickyNeedPick.call(svc({ sticky: 'none' }), 'prose:balanced', ctx)).toBeNull();
  });

  test('nothing when the stored model is gone from the live rows', async () => {
    stored({ provider: 'openrouter', modelId: 'retired:free', paid: false });
    expect(await proto.stickyNeedPick.call(svc(), 'prose:balanced', ctx)).toBeNull();
  });

  test('nothing while the stored model is demoted for a recent failure', async () => {
    stored({ provider: 'cloudflare', modelId: 'llama-70b', paid: false });
    const s = svc();
    s.recentNeedFailures.set('cloudflare/llama-70b', { at: NOW - 1000, count: 1 });
    expect(await proto.stickyNeedPick.call(s, 'prose:balanced', ctx)).toBeNull();
  });

  test('a paid sticky pick is never offered as a need pick', async () => {
    stored({ provider: 'cloudflare', modelId: 'llama-70b', paid: true });
    expect(await proto.stickyNeedPick.call(svc(), 'prose:balanced', ctx)).toBeNull();
  });

  test('a stand-in does not take the conversation: the stored model is kept while it is still live for the need', async () => {
    // gemini 429s one turn, groq answers. The story is still gemini's.
    stored({ provider: 'gemini', modelId: 'flash-lite', paid: false });
    const s = svc();
    await proto.recordNeedSticky.call(s, { appId: 'storygeek', conversationId: 'story-7', provider: 'groq', modelId: 'qwen', need: 'prose:balanced', now: NOW });
    expect(s.recordStickyPick).not.toHaveBeenCalled();
  });

  test('a stored model that is gone from the live rows IS replaced', async () => {
    stored({ provider: 'openrouter', modelId: 'retired:free', paid: false });
    const s = svc();
    await proto.recordNeedSticky.call(s, { appId: 'storygeek', conversationId: 'story-7', provider: 'groq', modelId: 'qwen', need: 'prose:balanced', now: NOW });
    expect(s.recordStickyPick).toHaveBeenCalledWith('storygeek:story-7', expect.objectContaining({
      provider: 'groq', modelId: 'qwen',
      retired: { provider: 'openrouter', modelId: 'retired:free', reason: 'need_repick' },
    }));
  });

  test('recording writes a new model and notes the one it replaced', async () => {
    stored({ provider: 'gemini', modelId: 'flash-lite', paid: false });
    const s = svc();
    await proto.recordNeedSticky.call(s, { appId: 'storygeek', conversationId: 'story-7', provider: 'groq', modelId: 'qwen' });
    expect(s.recordStickyPick).toHaveBeenCalledWith('storygeek:story-7', expect.objectContaining({
      provider: 'groq', modelId: 'qwen', paid: false,
      retired: { provider: 'gemini', modelId: 'flash-lite', reason: 'need_repick' },
    }));
  });

  test('recording the model already stored writes nothing', async () => {
    stored({ provider: 'groq', modelId: 'qwen', paid: false });
    const s = svc();
    await proto.recordNeedSticky.call(s, { appId: 'storygeek', conversationId: 'story-7', provider: 'groq', modelId: 'qwen' });
    expect(s.recordStickyPick).not.toHaveBeenCalled();
  });

  test('recording does nothing for an app that is not sticky', async () => {
    stored(null);
    const s = svc({ sticky: 'none' });
    await proto.recordNeedSticky.call(s, { appId: 'notegeek', conversationId: 'c', provider: 'groq', modelId: 'qwen' });
    expect(s.recordStickyPick).not.toHaveBeenCalled();
  });
});

describe('runFeatureCore — a need inside a conversation', () => {
  const PICKS = [
    { provider: 'gemini', modelId: 'flash-lite', why: ['best'] },
    { provider: 'groq', modelId: 'qwen', why: ['second'] },
    { provider: 'cohere', modelId: 'command-a', why: ['third'] },
  ];
  const fakeAI = (kept, callImpl = async () => 'prose') => {
    const ai = {
      resolveNeedCandidates: jest.fn(async () => PICKS),
      stickyNeedPick: jest.fn(async () => kept),
      noteNeedFailure: jest.fn(),
      noteNeedSuccess: jest.fn(),
      callAI: jest.fn(async (prompt, cfg) => {
        const content = await callImpl(cfg);
        cfg.onInfo?.({ provider: cfg.provider, model: cfg.model });
        return content;
      }),
    };
    return ai;
  };
  const run = (ai, extra = {}) => runFeatureCore({
    app: 'storygeek', feature: 'gm', messages: [{ role: 'user', content: 'narrate' }],
    need: 'prose:balanced', conversationId: 'story-7', ai, timeoutMs: 2000, ...extra,
  });
  beforeEach(() => { _resetCounters(); _resetNeedCache(); });

  test('the conversation\'s model is tried first, ahead of the need\'s best pick', async () => {
    const ai = fakeAI({ provider: 'groq', modelId: 'qwen', why: ['sticky'], sticky: true });
    const r = await run(ai);
    expect(ai.stickyNeedPick).toHaveBeenCalledWith('prose:balanced', { appId: 'storygeek', conversationId: 'story-7' });
    expect(ai.callAI).toHaveBeenCalledTimes(1);
    expect(ai.callAI.mock.calls[0][1]).toMatchObject({ provider: 'groq', model: 'qwen' });
    expect(r.provenance.need).toMatchObject({ resolved: true, provider: 'groq', model: 'qwen' });
  });

  test('the model that answers is noted with the conversation, so it can be kept', async () => {
    const ai = fakeAI(null);
    await run(ai);
    expect(ai.noteNeedSuccess).toHaveBeenCalledWith('gemini', 'flash-lite', { appId: 'storygeek', conversationId: 'story-7', need: 'prose:balanced' });
  });

  test('when the kept model fails, the need\'s own picks follow and none is tried twice', async () => {
    const ai = fakeAI(
      { provider: 'groq', modelId: 'qwen', why: ['sticky'], sticky: true },
      async (cfg) => { if (cfg.model === 'qwen') throw new Error('503'); return 'prose'; },
    );
    const r = await run(ai);
    expect(ai.callAI.mock.calls.map(([, cfg]) => cfg.model)).toEqual(['qwen', 'flash-lite']);
    expect(r.ok).toBe(true);
    expect(ai.noteNeedSuccess).toHaveBeenCalledWith('gemini', 'flash-lite', expect.any(Object));
  });

  test('no conversation, no sticky lookup — a one-shot feature is as it was', async () => {
    const ai = fakeAI({ provider: 'groq', modelId: 'qwen' });
    await run(ai, { conversationId: null });
    expect(ai.stickyNeedPick).not.toHaveBeenCalled();
    expect(ai.callAI.mock.calls[0][1]).toMatchObject({ provider: 'gemini', model: 'flash-lite' });
    expect(ai.noteNeedSuccess).toHaveBeenCalledWith('gemini', 'flash-lite');
  });

  test('cache: false reaches the model call; saying nothing does not', async () => {
    const ai = fakeAI(null);
    await run(ai, { cache: false });
    expect(ai.callAI.mock.calls[0][1].cache).toBe(false);
    const quiet = fakeAI(null);
    await run(quiet, { feature: 'gm2' });
    expect('cache' in quiet.callAI.mock.calls[0][1]).toBe(false);
  });
});

/* ─────────────────────────────── the cache key ───────────────────────────── */

describe('getCacheKey', () => {
  const key = (...args) => proto.getCacheKey.call({}, ...args);

  test('a different maxTokens is a different entry', () => {
    const base = ['subject', 'groq', 'm', 0.9, 'default', ''];
    expect(key(...base, 300)).not.toBe(key(...base, 900));
    expect(key(...base, 300)).toBe(key(...base, 300));
  });
});
