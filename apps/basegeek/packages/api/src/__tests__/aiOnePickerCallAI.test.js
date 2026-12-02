// One picker, end to end through `callAI` (2026-12-01): real catalog rows in
// Mongo, a fake provider, and nothing in the request but words.
//
// The live observation this reproduces: StoryGeek's narrator named no `need`,
// the walk never read quality, and every turn went to `groq/allam-2-7b`.
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from '@jest/globals';
import mongoose from 'mongoose';
import AIFreeTier from '../models/AIFreeTier.js';
import AIAppConfig from '../models/AIAppConfig.js';
import AIStickyPick from '../models/AIStickyPick.js';
import aiUsageService from '../services/aiUsageService.js';

const { default: aiService } = await import('../services/aiService.js');

const patched = [];
function patch(obj, key, value) {
  patched.push([obj, key, obj[key], Object.prototype.hasOwnProperty.call(obj, key)]);
  obj[key] = value;
  return value;
}

let calls;
function fakeProviders(answer = () => 'an answer') {
  calls = [];
  patch(aiService, 'callProvider', async (provider, _prompt, config = {}) => {
    calls.push(`${provider}/${config.model}`);
    return { content: answer(provider, config), inputTokens: 5, outputTokens: 5, finishReason: 'stop', headers: {}, costUsd: 0 };
  });
}

const freeRow = (provider, modelId, score, extra = {}) => ({
  provider,
  modelId,
  isFree: true,
  fitness: 'structured',
  latency: { p50Ms: 900 },
  health: { lastSuccessAt: new Date() },
  quality: { score, byClass: {}, answered: 6, scoredAt: new Date() },
  ...extra,
});

beforeAll(async () => {
  if (mongoose.connection.readyState === 0) await mongoose.connect(process.env.MONGODB_URI);
  for (let i = 0; i < 200 && !aiService.initialized; i += 1) await new Promise((r) => setTimeout(r, 25));
});

beforeEach(async () => {
  patch(aiService, 'initialized', true);
  aiService.freeTierHealth.clear();
  aiService.recentNeedFailures.clear();
  aiService.clearCache();
  for (const bucket of Object.values(aiService.rateLimits)) delete bucket.rateLimitedUntil;
  patch(aiUsageService, 'trackUsage', async () => ({ success: true }));
  for (const provider of ['groq', 'gemini']) {
    patch(aiService.providers[provider], 'apiKey', 'test-key-not-a-real-credential');
    patch(aiService.providers[provider], 'enabled', true);
  }
  await Promise.all([AIFreeTier.deleteMany({}), AIAppConfig.deleteMany({}), AIStickyPick.deleteMany({})]);
  await AIFreeTier.create([
    freeRow('groq', 'allam-2-7b', 0.4),
    freeRow('gemini', 'flash-lite', 1.0),
  ]);
});

afterEach(() => {
  while (patched.length) {
    const [obj, key, original, had] = patched.pop();
    if (had) obj[key] = original;
    else delete obj[key];
  }
});

afterAll(async () => {
  await Promise.all([AIFreeTier.deleteMany({}), AIAppConfig.deleteMany({}), AIStickyPick.deleteMany({})]);
});

describe('a call that names no need', () => {
  it('goes to the row that measured best, not the provider listed first', async () => {
    fakeProviders();
    await aiService.callAI('narrate the scene', { appName: 'storygeek', feature: 'gm' });
    expect(calls).toEqual(['gemini/flash-lite']);
  });

  it('falls to the next-best row when the best one fails', async () => {
    calls = [];
    patch(aiService, 'callProvider', async (provider, _prompt, config = {}) => {
      calls.push(`${provider}/${config.model}`);
      if (provider === 'gemini') throw Object.assign(new Error('upstream 503'), { status: 503 });
      return { content: 'an answer', inputTokens: 5, outputTokens: 5, finishReason: 'stop', headers: {}, costUsd: 0 };
    });
    await aiService.callAI('narrate the scene', { appName: 'storygeek', feature: 'gm' });
    expect(calls).toEqual(['gemini/flash-lite', 'groq/allam-2-7b']);
  });
});

describe('a sticky conversation on the walk', () => {
  const ask = () => aiService.callAI('narrate the scene', { appName: 'storygeek', feature: 'gm', conversationId: 'story-9', cache: false });

  beforeEach(async () => {
    await AIAppConfig.create({ appName: 'storygeek', tier: 'auto', sticky: 'per-conversation' });
  });

  it('keeps its model through one bad turn — the stand-in is not recorded', async () => {
    fakeProviders();
    await ask();
    expect((await AIStickyPick.findOne({ key: 'storygeek:story-9' }).lean()).modelId).toBe('flash-lite');

    calls = [];
    patch(aiService, 'callProvider', async (provider, _prompt, config = {}) => {
      calls.push(`${provider}/${config.model}`);
      if (provider === 'gemini') throw Object.assign(new Error('upstream 503'), { status: 503 });
      return { content: 'an answer', inputTokens: 5, outputTokens: 5, finishReason: 'stop', headers: {}, costUsd: 0 };
    });
    await ask();
    expect(calls).toEqual(['gemini/flash-lite', 'groq/allam-2-7b']);
    expect((await AIStickyPick.findOne({ key: 'storygeek:story-9' }).lean()).modelId).toBe('flash-lite');
  });
});

describe('the response cache', () => {
  const ask = (extra = {}) => aiService.callAI('narrate the scene', { appName: 'storygeek', feature: 'gm', temperature: 0.9, maxTokens: 300, ...extra });

  it('answers the same words from the cache, as before', async () => {
    fakeProviders();
    await ask();
    await ask();
    expect(calls).toHaveLength(1);
  });

  it('cache: false asks the model again', async () => {
    let n = 0;
    fakeProviders(() => `take ${++n}`);
    expect(await ask({ cache: false })).toBe('take 1');
    expect(await ask({ cache: false })).toBe('take 2');
    expect(calls).toHaveLength(2);
  });

  it('a raised maxTokens is not served the shorter answer', async () => {
    let n = 0;
    fakeProviders(() => `take ${++n}`);
    expect(await ask({ maxTokens: 300 })).toBe('take 1');
    expect(await ask({ maxTokens: 900 })).toBe('take 2');
  });
});
