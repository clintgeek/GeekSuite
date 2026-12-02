// MUST import WASM backend initializer FIRST to prevent native binding attempts
// DISABLED: Causing Docker issues with onnxruntime-node dependency
// import '../wasm-backend-init.js';

import logger from '../lib/logger.js';
import AIConfig from '../models/AIConfig.js';
import {
  FALLBACK_ORDER,
  ROTATION_MODEL_OVERRIDES,
  buildProviderConnections,
  keyHintFor
} from '../config/aiProviders.js';
// Every provider dialect lives behind this one call (Phase 2). aiService owns
// the credential, the model and the retry policy; the adapters own the wire
// format and throw `AdapterError {provider, status, code, message}` — never a
// sentence with the status inside it and never the provider's body (F-23).
import { callAdapter } from './ai/adapters/index.js';
import { partsOf, messagesNeedImageHandling } from './ai/adapters/imageContent.js';
import AIModel from '../models/AIModel.js';
import AIPricing from '../models/AIPricing.js';
import aiUsageService from './aiUsageService.js';
import AIFreeTier, {
  classifyFreeTierFailure,
  isRetirement,
  isFreeTierCooling,
  FREE_TIER_COOLDOWN_MS,
  FREE_TIER_LONG_COOLDOWN_MS,
  FREE_TIER_LONG_COOLDOWN_AFTER
} from '../models/AIFreeTier.js';
import AIAppConfig from '../models/AIAppConfig.js';
import AIUsage from '../models/AIUsage.js';
import AISpend, {
  spendDay,
  recordRefusal,
  reserveDailyBudget,
  settleDailyBudget,
  releaseDailyBudget
} from '../models/AISpend.js';
import AIStickyPick, { stickyKey } from '../models/AIStickyPick.js';
// The routing decision is pure and lives next door (Phase 2). aiService owns
// the I/O the decision needs — is this row cooling, what has today cost — and
// nothing else about where a request goes.
import {
  resolveRoute,
  degradePin,
  explicitPinOf,
  paidCaps,
  paidBudgetVerdict,
  estimatePaidCostUsd
} from './aiRoute.js';
import RotationManager from './rotationManager.js';
import aiModelCapabilitiesService from './aiModelCapabilitiesService.js';
import { parseNeed, resolveNeed, rankNeed } from './aiNeedResolver.js';
// The catalog module owns everything this service knows about the outside
// world's model lists and quota headers. aiService calls it; it never calls
// back (the job injects `callProvider`), so there is no cycle to reason about.
import {
  parseRateLimitHeaders,
  ROUTER_MODEL_IDS,
  listModels,
  listedRows,
  openRouterCatalog,
  writeListed,
  deactivateUnlisted,
  CHAT_EXCLUDE
} from './aiCatalogDiscovery.js';
// Using cloud-based summarization instead of local transformers.js
import crypto from 'crypto';
import { countTextTokens, countMessageTokens } from './tokenCounter.js';

/**
 * How many free-tier rows one `auto` call may try before giving up (R130).
 * Three is the whole budget: StartGeek's Ask lives inside a 3 s GlanceIntent
 * timeout, so a fourth attempt is a timeout dressed as a retry.
 *
 * Phase 2 made this the budget for *every* auto caller, not only the ones
 * that said `freeOnly` — there is one walk now. The governed paid attempt
 * sits outside the count: it happens at most once, after the free rows, and
 * only with `allowPaid` and the budget's blessing.
 */
const MAX_FREE_TIER_ATTEMPTS = 3;

/**
 * What a call that names no `need` is ranked as. Prose at ordinary speed is
 * the honest guess for a caller that said nothing: the structured callers all
 * name their need already, and what is left is chat, narration and summaries.
 */
export const DEFAULT_NEED = 'prose:balanced';

/**
 * The error a cancelled `callAI` throws: the caller's AbortSignal fired (a
 * feature runner's deadline, an HTTP client that hung up) and the walk stopped.
 *
 * It exists because a deadline used to be a `Promise.race` and nothing else —
 * the caller got its fallback and the abandoned call carried on behind it: the
 * next free row, then the governed PAID attempt, then the health writes, the
 * sticky repin and the spend booking, all for an answer nobody would read. The
 * code is `aborted`, which `aiFailureEnvelope` renders as a timeout.
 */
export function callAbortedError() {
  const error = new Error('aborted: the caller stopped waiting for this AI call');
  error.name = 'AbortError';
  error.code = 'aborted';
  return error;
}

/**
 * An `AIPricing` row as a price the governor may trust, or `null`.
 *
 * Only a finite, non-negative figure counts, and at least one side must be
 * above zero. The second rule is the one that matters: `AIPricing` declares
 * both prices `required` with `default: 0`, so a row written without a price
 * reads back as 0/0 — indistinguishable from "this model is free". A model is
 * free because the free-tier catalog says so (`AIFreeTier.isFree`), never
 * because a price row happens to be empty; a 0/0 row for a model the free
 * tier does not list is an unknown price, and the governor refuses unknown.
 */
function trustedPricing(row) {
  if (!row) return null;
  const n = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const x = Number(v);
    return Number.isFinite(x) && x >= 0 ? x : null;
  };
  const inputPrice = n(row.inputPrice);
  const outputPrice = n(row.outputPrice);
  if (!(inputPrice > 0) && !(outputPrice > 0)) return null;
  return { inputPrice: inputPrice ?? 0, outputPrice: outputPrice ?? 0 };
}

/** Did this failure come from our own AbortSignal rather than the provider? */
function isAbortFailure(error, signal) {
  if (signal?.aborted) return true;
  return error?.code === 'aborted' || error?.code === 'ERR_CANCELED'
    || error?.name === 'AbortError' || error?.name === 'CanceledError';
}

/**
 * Read a positive integer from an env var, falling back to `fallback` when
 * unset, unparseable, or <= 0. Keeps a typo'd env var from silently
 * disabling the cache bound (NaN comparisons are always false, which would
 * make the eviction loop a no-op).
 */
function envPositiveInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    logger.warn(`Ignoring invalid ${name}="${raw}" — using default ${fallback}`);
    return fallback;
  }
  return parsed;
}

// Exported for tests. These run on the live `aiFeatureRunner` -> `callAI`
// path and are otherwise unreachable without standing up a provider, which is
// how a test suite came to "cover" them by calling `preprocessContext` with an
// unconfigured provider — a call that returns before it ever reaches here, so
// the tests passed with the bug in place and with it removed.
export function normalizeMessageContent(content) {
  if (typeof content === 'string') {
    return content;
  }

  if (Array.isArray(content)) {
    // An image-bearing content-parts array passes through UNTOUCHED, because
    // the adapters are the only layer that knows how each provider wants an
    // image and they can only do that job if the parts still exist when they
    // see them.
    //
    // Flattening one here is not a lossy convenience, it is a silent wrong
    // answer: the `JSON.stringify(part)` fallback below would join a base64
    // blob into the prompt, the model would dutifully read it as text, and the
    // call would come back confident and wrong having cost real quota. That is
    // the same fault `adapters/cloudflare.js` carried until it was taught to
    // refuse instead — this is one hop upstream of it, on the live
    // `aiFeatureRunner` → `callAI` path.
    //
    // `partsOf` is imported rather than reimplemented so "a part this codebase
    // recognizes" has exactly one definition. A text-only parts array still
    // flattens, which is what every existing caller already relies on.
    //
    // The guard is `images.length > 0` ALONE, and deliberately does not also
    // require `!unrecognized`.
    //
    // It did require it, for a day, and that was a fourth instance of the very
    // bug this function was fixed to close. `partsOf` reports `unrecognized`
    // for the WHOLE array if any single part fails to match, so an array
    // carrying one good image plus one malformed part failed the guard, fell
    // into the map below, matched neither `part.text` nor `part.type ===
    // 'text'`, and had its base64 stringified into the prompt — the exact
    // silent-wrong-answer this comment block warns about, reachable over HTTP.
    //
    // Refusing a malformed part is the ADAPTERS' job and they already do it:
    // every one of them runs `partsOf` and raises `unsupported_content` rather
    // than stringifying. Duplicating that judgement here could only ever
    // disagree with them, and when it disagreed it failed open. So this layer
    // answers one question — are there images to preserve? — and leaves the
    // verdict to the layer that knows each provider's wire format.
    const { images } = partsOf(content);
    if (images.length > 0) {
      return content;
    }

    return content.map(part => {
      if (typeof part === 'string') return part;
      if (part?.text) return part.text;
      if (part?.type === 'text' && part?.value) return part.value;
      return JSON.stringify(part);
    }).join('\n');
  }

  if (content && typeof content === 'object') {
    if (content.text) return content.text;
    if (content.value) return content.value;
    return JSON.stringify(content);
  }

  if (content === undefined || content === null) {
    return '';
  }

  return String(content);
}

export function normalizeMessages(messages) {
  if (!Array.isArray(messages)) {
    return messages;
  }

  return messages.map(message => ({
    ...message,
    content: normalizeMessageContent(message.content)
  }));
}

// The two sampling translators that used to live here — `openAISamplingFields`
// (F-09, the five knobs the proxy accepted and this service dropped) and
// `stopSequencesFrom` (OpenAI's `stop` as the array form Gemini, Cohere and
// Ollama want) — moved to `ai/adapters/openaiCompatible.js` in Phase 2, beside
// the bodies they are spread into. They were only ever called by the ten
// `call<Provider>` methods that are now five adapter files.

// Cloud-based summarization using existing free AI providers

/** How long a row that failed a need call stays at the back of that need's list (§7.10)… */
export const NEED_FAILURE_DEMOTE_MS = 10 * 60 * 1000;
/** …doubling with each further failure without a success in between, up to this. */
export const NEED_FAILURE_DEMOTE_MAX_MS = 6 * 60 * 60 * 1000;

/** The demotion window after `failures` consecutive need failures. */
export const needDemoteMs = (failures) => Math.min(
  NEED_FAILURE_DEMOTE_MAX_MS,
  NEED_FAILURE_DEMOTE_MS * 2 ** Math.max(0, (failures || 1) - 1),
);

class AIService {
  constructor() {
    // Rows that failed a NEED call softly (a 5xx relay, a capacity error, a
    // timeout) in the last few minutes: `${provider}/${modelId}` -> ms. Soft
    // failures deliberately cool nothing in the catalog (§7.8), so without
    // this the need resolver kept ranking an overloaded row first and every
    // call paid its timeout (§7.10). In-process on purpose: it is a few
    // minutes of memory, not a health fact.
    this.recentNeedFailures = new Map();
    // Smart context management - using cloud-based summarization
    this.summarizer = null; // Not used (cloud-based)
    this.summarizationEnabled = true; // Re-enabled with cloud approach
    this.summarizationThreshold = 8000;

    // Response caching — bounded on BOTH axes:
    //   TTL  keeps a long-lived process from serving stale completions forever
    //   LRU  caps memory when prompt churn would otherwise grow the Map without limit
    // A Map is insertion-ordered, so "oldest key" == least-recently-used as long
    // as every read re-inserts (see getCachedResponse).
    //
    // Tunables (env, both optional):
    //   AI_CACHE_MAX_ENTRIES  max cached responses      (default 500)
    //   AI_CACHE_TTL_MS       entry lifetime in ms      (default 30 minutes)
    this.responseCache = new Map();
    this.maxCacheSize = envPositiveInt('AI_CACHE_MAX_ENTRIES', 500);
    this.cacheTtlMs = envPositiveInt('AI_CACHE_TTL_MS', 30 * 60 * 1000);
    this.cacheHits = 0;
    this.cacheMisses = 0;
    this.cacheExpirations = 0;
    this.cacheEvictions = 0;

    // Request batching
    this.batchQueue = [];
    this.batchTimeout = null;
    this.batchMaxWait = 100; // 100ms max wait for batching
    this.batchMaxSize = 5; // Max 5 requests per batch

    // Provider rotation cooldowns. In memory only since 2026-09-07: the old
    // `logs/rotation-state.json` was per-container file state, written on every
    // call, reset by every deploy, and held remaining-quota numbers that a
    // response header reports for free (see rotationManager.js).
    this.rotationManager = new RotationManager();

    // Per-(provider, model) free-tier health, mirroring AIFreeTier.health so
    // selection never waits on Mongo (R130). Keyed `<provider>/<modelId>`.
    this.freeTierHealth = new Map();

    // The rotation pins each provider to its default model, overriding any
    // model stored on the provider's database row. Derived from the same table
    // the defaults below come from, so the two cannot drift apart.
    this.rotationProviderOverrides = ROTATION_MODEL_OVERRIDES;

    // The live *connection* per provider: base URL, credential, default model,
    // the two ceilings, and whether it is enabled. Built from the roster
    // (`config/aiProviders.js`) rather than typed here — until Phase 2 this was
    // a second hand-kept table of the same nine rows, and the roster test
    // existed precisely because the two could disagree about a base URL or a
    // default model. The adapter facts (shape, headers, dropped knobs, tool
    // forwarding) are *not* copied in: they stay on the descriptor, which the
    // registry merges at call time, so nothing a database row says can
    // overwrite one.
    //
    // `costPer1kTokens` lived here until Phase 1 (2026-09-07): one blended
    // dollars-per-1,000-tokens rate per provider, in a different unit from the
    // AIPricing collection's per-1,000,000, so the two could never be compared
    // without a conversion nobody remembered. It was also a single rate for
    // input and output. Cost now comes from the response (OpenRouter reports
    // `usage.cost` in dollars, exact) or from AIPricing per model, and lands in
    // the `AISpend` ledger — see `updateStats` and `resolveCostUsd`.
    this.providers = buildProviderConnections();

    this.currentProvider = 'groq';
    this.fallbackOrder = [...FALLBACK_ORDER];

    /**
     * Per-provider 429 memory: `{ [provider]: { rateLimitedUntil } }`, written
     * only by `markRateLimited` off a real response, read only by
     * `isRateLimited`. Starts empty and stays empty until a provider says no.
     *
     * Until Phase 1 (2026-09-07) this was a hand-typed table of RPM / TPM /
     * RPD / requests-per-month per provider, with in-process counters, and
     * `checkRateLimit` refused a call it predicted would be refused upstream.
     * Three problems, all of them expensive:
     *
     *   1. The numbers were wrong and unfixable. They were the *second* of
     *      three copies in the repo (rotationManager.PROVIDER_LIMITS and
     *      aiDirectorService's free-tier seed were the others) and all three
     *      disagreed — Groq's TPM read 6000, 12000 or 18000 depending on the
     *      file. A vendor changing a tier silently invalidated all three.
     *   2. The counters were per process. Two containers each thought they had
     *      the whole allowance.
     *   3. It guessed *ahead* of the provider. A wrong low guess skipped a
     *      provider that would have answered; the provider's own 429 is free,
     *      accurate and arrives exactly when it is true.
     *
     * What replaced it: `recordObservedLimits` writes the provider's own
     * `x-ratelimit-*` headers into the row (`AIFreeTier.freeLimits` for the
     * ceilings, `.observed` for what is left), selection skips a row the
     * headers say is exhausted, and a 429 cools the provider for as long as
     * its own `retry-after` asks.
     */
    this.rateLimits = {};

    /**
     * `provider/modelId` → epoch ms of the last `recordObservedLimits` write,
     * so a hot path cannot turn one Mongo write per call into the bottleneck.
     */
    this.observedLimitWrites = new Map();

    /** `provider/modelId` → { at, inputPrice, outputPrice } from AIPricing. */
    this.pricingCache = new Map();

    this.sessionStats = {
      totalCalls: 0,
      totalTokens: 0,
      totalCost: 0,
      providerUsage: {}
    };

    // Initialize configurations (will be loaded asynchronously)
    this.initialized = false;
    this.initializeService();
  }

  async initializeService() {
    try {
      await this.loadConfigurations();
      // No seeding. `seedInitialModels` used to run here and re-stamp ~40
      // hand-typed model ids `isActive: true` on every boot — including ids
      // their vendors had retired, which defeated the 24-hour staleness sweep
      // that was supposed to catch exactly that. The catalog is now written by
      // observation (`aiCatalogJob` → `aiCatalogDiscovery`), and a model this
      // process has never heard of is a model it does not claim exists.
      logger.info('AI Service initialized with configurations from database');
    } catch (error) {
      logger.error({ err: error }, 'Failed to initialize AI service');
    } finally {
      // Always mark as initialized so we don't block forever
      // Even on partial failure, the service can function with defaults
      this.initialized = true;
    }
  }

  // Load configurations from database
  async loadConfigurations() {
    try {
      logger.info('🔍 Loading AI configurations from database...');
      const configs = await AIConfig.find({});
      logger.info(`📊 Found ${configs.length} configurations in database`);

      // Start from "no credential" for every provider, then apply what the
      // database says. Without this a row that was deleted (removeAIProviderKey,
      // 2026-09-08) kept its key in this process until the next restart — the
      // admin page said "no key" while the rotation kept calling with it.
      for (const id of Object.keys(this.providers)) {
        this.providers[id].apiKey = '';
        this.providers[id].enabled = false;
      }

      for (const config of configs) {
        logger.debug(`  ${config.provider}: enabled=${config.enabled}, apiKey=${config.apiKey ? 'Set' : 'Not Set'}`);
        if (this.providers[config.provider]) {
          const decryptedKey = config.getDecryptedKey();
          if (config.apiKey && !decryptedKey) {
            // A stored key that decrypts to nothing reads exactly like "no
            // key" from here on. Say so, by provider — never the key.
            logger.warn(
              { provider: config.provider },
              '[aiService] stored API key did not decrypt — check KEY_VAULT_SECRET (wrong or rotated?); provider treated as keyless'
            );
          }
          this.providers[config.provider].apiKey = decryptedKey ? decryptedKey.trim() : '';
          this.providers[config.provider].enabled = config.enabled;
          this.providers[config.provider].model = this.rotationProviderOverrides[config.provider]?.model || this.providers[config.provider].model;
          this.providers[config.provider].maxTokens = config.maxTokens || this.providers[config.provider].maxTokens;
          this.providers[config.provider].temperature = config.temperature || this.providers[config.provider].temperature;

          // Handle Cloudflare-specific fields
          if (config.provider === 'cloudflare' && config.accountId) {
            this.providers[config.provider].accountId = config.accountId.trim();
          }
        }
      }
      this.logApiKeyStatus();
    } catch (error) {
      logger.error({ err: error }, 'Failed to load AI configurations');
    }
  }

  /**
   * Ask one provider what it offers and make `AIModel` match. Returns
   * `[{ id, name }]`, unchanged — `aiDirectorService.collectModelInformation`
   * and the admin refresh route both read that shape.
   *
   * This was ~140 lines of per-provider fetch code with a hardcoded Gemini
   * model list as its fallback (a list that had already outlived the 1.5
   * family). It is now a thin call into `aiCatalogDiscovery`, which is the same
   * code the scheduled job and the two RUNBOOK scripts use — so the admin
   * button and the nightly run can no longer produce different catalogs. No
   * probing happens here: this is "what exists", not "what answers".
   *
   * A provider with no key throws, as it always did; a listing that fails
   * throws with the provider's status and nothing else.
   */
  async refreshModels(provider) {
    const providerConfig = this.providers[provider];
    if (!providerConfig) throw new Error(`Unknown provider: ${provider}`);
    if (!providerConfig.apiKey) throw new Error(`${provider} API key not configured`);

    try {
      const raw = await listModels(provider, providerConfig);
      let rows;
      if (provider === 'openrouter') {
        const { free, paid } = openRouterCatalog(raw);
        rows = [...free, ...paid];
      } else {
        rows = listedRows(provider, raw);
      }

      const writeDeps = { model: AIModel, pricing: AIPricing, freeTier: AIFreeTier };
      for (const row of rows) {
        await writeListed({ provider, ...row }, writeDeps);
      }
      await deactivateUnlisted({ provider, listedIds: rows.map(r => r.modelId) }, writeDeps);

      return rows.map(row => ({ id: row.modelId, name: row.name }));
    } catch (error) {
      logger.error({ err: error }, `Failed to refresh models for ${provider}`);
      throw error;
    }
  }

  async getModels(provider) {
    try {
      // Get models from database
      const dbModels = await AIModel.find({
        provider,
        isActive: true
      }).sort({ name: 1 });

      return dbModels.map(model => ({
        id: model.modelId,
        name: model.name
      }));
    } catch (error) {
      logger.error({ err: error }, `Failed to get models for ${provider}`);
      return [];
    }
  }

  /*
   * `seedInitialModels` lived here until Phase 1 (2026-09-07): ~90 lines of
   * hand-typed model ids per provider, upserted `isActive: true` on every boot.
   *
   * Every failure mode it had was structural. It re-animated ids the vendors
   * had retired (`llama-3.1-8b-instant`, `gemini-1.5-*`, `mixtral-8x7b-32768`),
   * so the staleness sweep never fired; it claimed models this account has no
   * access to; and it seeded a paid OpenRouter passthrough for a model three
   * generations stale that nothing pinned. The catalog is written by
   * observation now — `aiCatalogDiscovery.listedRows` per provider, on a
   * schedule, plus `refreshModels` above for the admin button.
   */

  /**
   * Get or initialize the summarization model (lazy loading)
   * Using cloud-based summarization - no local model needed
   */
  async getSummarizer() {
    // Cloud-based approach - no model loading needed
    return true; // Always available
  }  /**
   * Estimate token count (rough: 1 char ≈ 0.75 tokens)
   */
  estimateTokens(input) {
    if (!input) return 0;

    if (Array.isArray(input)) {
      return countMessageTokens(input);
    }

    if (typeof input === 'string') {
      return countTextTokens(input);
    }

    if (typeof input === 'object') {
      try {
        return countTextTokens(JSON.stringify(input));
      } catch (error) {
        logger.warn({ err: error }, '[AIService] Failed to stringify input for token count, falling back to heuristic');
      }
    }

    return Math.ceil(String(input).length / 4);
  }

  /**
   * Generate cache key for request.
   *
   * structuredFingerprint is a stable hash of response_format + tools + tool_choice
   * (see structuredOutputFingerprint). Included so two identical prompts with
   * different structured-output requirements don't collide in the cache and
   * return each other's plaintext.
   */
  getCacheKey(prompt, provider, model, temperature, namespace = 'default', structuredFingerprint = '', maxTokens = '') {
    // `maxTokens` is in the key since 2026-12-01: an answer cut off at 300
    // tokens was being served back to the caller who had just asked for 900.
    const hash = crypto.createHash('md5')
      .update(`${prompt}:${provider}:${model}:${temperature}:${namespace}:${structuredFingerprint}:${maxTokens ?? ''}`)
      .digest('hex');
    return hash;
  }

  /**
   * Stable hash of structured-output parameters for cache-key segregation.
   * Returns '' when no structured output requested (so existing cache entries
   * from before this change still match — they were written with fingerprint '').
   */
  structuredOutputFingerprint(responseFormat, tools, toolChoice) {
    if (!responseFormat && !tools && !toolChoice) return '';
    const payload = JSON.stringify({
      rf: responseFormat || null,
      t: Array.isArray(tools) ? tools.map(t => t?.function?.name || t?.name || '').sort() : null,
      tc: toolChoice || null
    });
    return crypto.createHash('md5').update(payload).digest('hex').slice(0, 12);
  }

  /**
   * The conversation, as the string the cache key is built from.
   *
   * FINDING F-03: the key used to be built from the *routing prompt* — which
   * the proxy derives from the last user message alone. Two different
   * conversations whose last turn is "continue" (or "why?", "go on",
   * "summarise that", "fix it" — the whole vocabulary of multi-turn chat)
   * therefore shared one cache entry, and the second caller was served the
   * first caller's answer for up to thirty minutes. Since the cache is
   * process-global, across a shared baseGeek that meant one app's completion
   * answered out of another app's conversation: a small cross-tenant leak
   * wearing an HTTP 200.
   *
   * Every field that changes what the model sees goes in: role, content, the
   * speaker `name`, and both halves of a tool loop (an assistant turn's
   * tool_calls and a tool turn's tool_call_id), so a conversation that differs
   * only in which tool result came back is a different entry.
   *
   * Falls back to the prompt when there is no messages array — a caller that
   * only ever passes a prompt string has no history to be blind to.
   */
  conversationCacheSubject(messages, prompt) {
    if (!Array.isArray(messages) || messages.length === 0) return prompt || '';
    return JSON.stringify(messages.map(m => [
      m?.role ?? '',
      m?.content ?? '',
      m?.name ?? '',
      m?.tool_call_id ?? '',
      Array.isArray(m?.tool_calls)
        ? m.tool_calls.map(tc => [tc?.id ?? '', tc?.function?.name ?? '', tc?.function?.arguments ?? ''])
        : ''
    ]));
  }

  /**
   * Structured-output prompt-injection fallback (item 5).
   *
   * When a provider/model lacks native response_format support but the caller
   * wants structured output, wrap the messages with instructions that coax the
   * model into emitting JSON. The response then goes through repairJSONContent
   * to strip markdown fences and trailing prose.
   *
   * Fired only after the capability check decides native handling isn't
   * available; preserves rotation (every provider can "do" structured
   * output this way, so no provider is skipped on capability grounds).
   */
  wrapMessagesForStructuredFallback(messages, prompt, responseFormat) {
    const instruction = this.buildStructuredFallbackInstruction(responseFormat);
    if (!instruction) return { messages, prompt };

    let nextMessages;
    if (messages && Array.isArray(messages) && messages.length > 0) {
      nextMessages = [...messages];
      const systemIdx = nextMessages.findIndex(m => m.role === 'system');
      if (systemIdx >= 0) {
        nextMessages[systemIdx] = {
          ...nextMessages[systemIdx],
          content: `${nextMessages[systemIdx].content ?? ''}\n\n${instruction}`
        };
      } else {
        nextMessages.unshift({ role: 'system', content: instruction });
      }
    } else {
      nextMessages = [
        { role: 'system', content: instruction },
        { role: 'user', content: prompt }
      ];
    }

    const nextPrompt = (nextMessages || []).map(m => `${m.role}: ${m.content ?? ''}`).join('\n');
    return { messages: nextMessages, prompt: nextPrompt };
  }

  buildStructuredFallbackInstruction(responseFormat) {
    if (!responseFormat) return null;
    if (responseFormat.type === 'json_object') {
      return 'You MUST respond with a single valid JSON object and nothing else. Do not wrap the response in markdown code fences or add explanatory prose.';
    }
    if (responseFormat.type === 'json_schema' && responseFormat.json_schema?.schema) {
      const name = responseFormat.json_schema.name || 'output';
      const schemaText = JSON.stringify(responseFormat.json_schema.schema);
      return `You MUST respond with a single valid JSON object named "${name}" that strictly conforms to this JSON Schema:\n${schemaText}\nRespond with only the JSON object. No markdown fences, no commentary, no trailing text.`;
    }
    return null;
  }

  /**
   * Repair fallback-produced content into parseable JSON: strip markdown fences,
   * extract the first balanced {...} or [...] block, trim surrounding prose.
   * Returns the repaired string (still a string — caller parses). If no JSON
   * found, returns the original content unchanged.
   */
  repairJSONContent(content) {
    if (typeof content !== 'string') return content;
    let s = content.trim();
    // Strip ``` or ```json fences
    const fenceMatch = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
    if (fenceMatch) s = fenceMatch[1].trim();
    // Extract first top-level JSON object or array
    const first = s.search(/[\[{]/);
    if (first < 0) return content;
    const opener = s[first];
    const closer = opener === '{' ? '}' : ']';
    let depth = 0;
    let inStr = false;
    let esc = false;
    let end = -1;
    for (let i = first; i < s.length; i++) {
      const c = s[i];
      if (inStr) {
        if (esc) { esc = false; continue; }
        if (c === '\\') { esc = true; continue; }
        if (c === '"') { inStr = false; }
        continue;
      }
      if (c === '"') { inStr = true; continue; }
      if (c === opener) depth++;
      else if (c === closer) { depth--; if (depth === 0) { end = i; break; } }
    }
    if (end < 0) return content;
    return s.slice(first, end + 1);
  }

  /**
   * Get cached response
   */
  getCachedResponse(cacheKey) {
    if (this.responseCache.has(cacheKey)) {
      const cached = this.responseCache.get(cacheKey);
      // Expire stale entries on read — passive expiration avoids a
      // background timer and is sufficient for bounded-size caches.
      if (cached.timestamp && Date.now() - cached.timestamp > this.cacheTtlMs) {
        this.responseCache.delete(cacheKey);
        this.cacheExpirations++;
        this.cacheMisses++;
        return null;
      }
      this.cacheHits++;
      // Move to end (LRU)
      this.responseCache.delete(cacheKey);
      this.responseCache.set(cacheKey, cached);
      logger.debug(`💾 Cache HIT (${this.cacheHits}/${this.cacheHits + this.cacheMisses} = ${Math.round(this.cacheHits / (this.cacheHits + this.cacheMisses) * 100)}%)`);
      return cached;
    }
    this.cacheMisses++;
    return null;
  }

  /**
   * Set cached response (LRU eviction).
   *
   * Accepts either a plain string (legacy content-only call site) or a
   * full result object with { content, toolCalls, finishReason } so
   * tool-call responses survive cache hits. Without storing toolCalls,
   * the second identical request (e.g. Instructor's internal retry)
   * would see content='' and zero tool_calls and fail to parse.
   */
  setCachedResponse(cacheKey, response) {
    // Delete-then-set so an overwrite moves the key to the MRU end rather than
    // updating in place. It also means a refresh of an existing key never
    // triggers an eviction (the old code evicted on `size >= max` before the
    // insert, discarding a live entry to make room for one already present).
    this.responseCache.delete(cacheKey);
    const entry = typeof response === 'object' && response !== null && !Array.isArray(response)
      ? { ...response, timestamp: Date.now() }
      : { content: response, toolCalls: null, finishReason: 'stop', timestamp: Date.now() };
    this.responseCache.set(cacheKey, entry);
    this.enforceCacheBounds();
  }

  /**
   * Drop expired entries, then evict least-recently-used ones until the cache
   * fits maxCacheSize. Expired-first means a burst of writes reclaims dead
   * entries before it starts discarding live ones.
   */
  enforceCacheBounds(now = Date.now()) {
    if (this.responseCache.size > this.maxCacheSize) {
      for (const [key, entry] of this.responseCache) {
        if (this.responseCache.size <= this.maxCacheSize) break;
        if (entry?.timestamp && now - entry.timestamp > this.cacheTtlMs) {
          this.responseCache.delete(key);
          this.cacheExpirations++;
        }
      }
    }
    while (this.responseCache.size > this.maxCacheSize) {
      const lruKey = this.responseCache.keys().next().value;
      if (lruKey === undefined) break;
      this.responseCache.delete(lruKey);
      this.cacheEvictions++;
    }
  }

  /**
   * Retune the cache at runtime (and in tests). Shrinking maxSize evicts
   * immediately rather than waiting for the next write.
   */
  configureCache({ maxSize, ttlMs } = {}) {
    if (maxSize !== undefined) {
      const n = Number.parseInt(maxSize, 10);
      if (Number.isFinite(n) && n > 0) this.maxCacheSize = n;
    }
    if (ttlMs !== undefined) {
      const n = Number.parseInt(ttlMs, 10);
      if (Number.isFinite(n) && n > 0) this.cacheTtlMs = n;
    }
    this.enforceCacheBounds();
    return { maxSize: this.maxCacheSize, ttlMs: this.cacheTtlMs };
  }

  /**
   * Clear cache (can be called manually or on schedule)
   */
  clearCache() {
    const size = this.responseCache.size;
    this.responseCache.clear();
    logger.info(`🗑️  Cleared ${size} cached responses`);
  }

  /**
   * Get cache statistics
   */
  getCacheStats() {
    return {
      size: this.responseCache.size,
      maxSize: this.maxCacheSize,
      ttlMs: this.cacheTtlMs,
      hits: this.cacheHits,
      misses: this.cacheMisses,
      expirations: this.cacheExpirations,
      evictions: this.cacheEvictions,
      hitRate: this.cacheHits + this.cacheMisses > 0
        ? Math.round(this.cacheHits / (this.cacheHits + this.cacheMisses) * 100)
        : 0
    };
  }

  /**
   * Summarize text intelligently using cloud API
   */
  async summarizeText(text, targetTokens = 4000, via = null) {
    const currentTokens = this.estimateTokens(text);

    if (currentTokens <= targetTokens) {
      return text; // No need to summarize
    }

    logger.info(`📉 Summarizing ${currentTokens} tokens → target ${targetTokens} tokens (cloud-based)`);
    const startTime = Date.now();

    try {
      // WHO summarizes is the attempt's own route, and nobody else.
      //
      // This used to pick the first of cerebras → together → groq that had a
      // key, whatever the request had been routed to — so a conversation
      // pinned to one vendor, or routed to a free row precisely because of
      // where it may go, had its whole history shipped to a different vendor
      // first, outside every routing decision (2026-11-06). `via` is the
      // provider/model the attempt is about to call; with no `via`, or with
      // that provider inside its retry-after, nothing is sent anywhere and the
      // text is truncated instead.
      const summarizationProvider = via?.provider || null;
      const pc = summarizationProvider ? this.providers[summarizationProvider] : null;
      if (!pc || !pc.apiKey || pc.enabled === false || this.isRateLimited(summarizationProvider)) {
        logger.info('⚠️  No summarization route for this attempt, using truncation');
        return text.substring(0, Math.floor(targetTokens / 0.75));
      }

      const targetChars = Math.floor(targetTokens / 0.75);

      // Call the AI provider to summarize, through the same adapter a real
      // call takes. This was a hand-rolled `axios.post` to
      // `{baseURL}/chat/completions` until Phase 2 — the eleventh copy of the
      // OpenAI-compatible request, and the one that would have kept working
      // after the ten adapters were replaced, quietly, with its own headers
      // and its own error handling. The three candidates above are all
      // `shape: 'openai'` rows; if a future candidate is not, the registry
      // will speak its dialect and this code will not have to know.
      const result = (await this.callProvider(summarizationProvider, null, {
        messages: [
          {
            role: 'system',
            content: `You are a text summarization assistant. Summarize the following text concisely while preserving key information. Target length: approximately ${targetChars} characters.`
          },
          {
            role: 'user',
            content: text
          }
        ],
        model: via.model || pc.model,
        maxTokens: Math.min(2000, targetTokens),
        temperature: 0.3, // Low temperature for consistent summarization
        // A summarization is a step on the way to the *real* call, so it gets
        // a tenth of the adapter's patience: 10 s, as it always had.
        timeoutMs: 10000,
        signal: via.signal || null
      })).content;
      const resultTokens = this.estimateTokens(result);

      logger.info(`✅ Summarized in ${Date.now() - startTime}ms using ${summarizationProvider}: ${currentTokens} → ${resultTokens} tokens (${Math.round((1 - resultTokens/currentTokens) * 100)}% reduction)`);

      return result;
    } catch (error) {
      logger.error({ err: error }, '❌ Cloud summarization failed');
      // Fallback: simple truncation
      logger.info('⚠️  Using truncation fallback');
      return text.substring(0, Math.floor(targetTokens / 0.75));
    }
  }  /**
   * Summarize messages array intelligently
   */
  async summarizeMessages(messages, targetTokens = 4000, via = null) {
    if (!messages || messages.length === 0) return messages;

    // Calculate total tokens
    const totalTokens = countMessageTokens(messages);

    if (totalTokens <= targetTokens) {
      return messages; // No need to summarize
    }

    logger.info(`📉 Summarizing ${messages.length} messages (${totalTokens} tokens) → target ${targetTokens} tokens`);

    // Preserve system message if exists
    const systemMsg = messages.find(m => m.role === 'system');
    const otherMessages = messages.filter(m => m.role !== 'system');

    // Combine user/assistant messages
    const conversationText = otherMessages.map(m => {
      return `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`;
    }).join('\n\n');

    // Summarize the conversation
    const systemTokens = systemMsg ? this.estimateTokens(systemMsg.content) : 0;
    const availableTokens = Math.max(1000, targetTokens - systemTokens); // Ensure positive minimum

    const summarizedText = await this.summarizeText(conversationText, availableTokens, via);

    // Return condensed messages
    const result = [
      ...(systemMsg ? [systemMsg] : []),
      { role: 'user', content: summarizedText }
    ];

    return result;
  }

  /**
   * Smart preprocessing: summarize if needed based on provider context limits
   */
  async preprocessContext(prompt, messages, target) {
    if (!this.summarizationEnabled) {
      return { prompt, messages };
    }

    // `target` is the attempt about to be made — `{ provider, model, paid,
    // signal }` from `callAI`, or a bare provider id from older callers. The
    // summary is written by that same provider and model (see
    // `summarizeText`), and never for a PAID attempt: a summarization call is
    // a second model call the governor did not price, so a paid attempt that
    // is over its context sends as-is and the context gate in `callAI` skips
    // it rather than spending ungoverned money to shrink it.
    const via = typeof target === 'string' ? { provider: target, model: null, paid: false } : (target || {});
    const targetProvider = via.provider;
    if (via.paid) {
      return { prompt, messages };
    }

    const providerConfig = this.providers[targetProvider];
    if (!providerConfig || !providerConfig.maxContextTokens) {
      return { prompt, messages }; // No limit, no summarization
    }

    // Estimate current size
    const estimatedTokens = Array.isArray(messages)
      ? countMessageTokens(messages)
      : this.estimateTokens(prompt);

    // 50% threshold to leave more room for response (was 70%)
    const threshold = Math.floor(providerConfig.maxContextTokens * 0.5);

    if (estimatedTokens <= threshold) {
      return { prompt, messages }; // Within limits
    }

    logger.info(`📊 Context (${estimatedTokens} tokens) exceeds ${targetProvider} threshold (${threshold} tokens)`);

    // An image cannot be summarized, and trying destroys it twice over: the
    // summarizer reads only text, and the `newPrompt` reconstruction below
    // interpolates `m.content` into a template string, which turns a
    // content-parts array into `[object Object]`.
    //
    // Nothing should reach here carrying an image now that `extractTextContent`
    // no longer counts base64 as prose, but "should not" is not "cannot": a
    // genuinely long conversation that also has an image attached would still
    // cross the threshold honestly. Send it as-is and let the provider be the
    // one to complain about length — a real 413 from the model is a better
    // outcome than a silently mangled request that costs quota and returns
    // confident nonsense.
    if (Array.isArray(messages) && messages.some((m) => messagesNeedImageHandling([m]))) {
      logger.warn('Context exceeds threshold but carries an image — sending unsummarized rather than destroying it');
      return { prompt, messages };
    }

    // Summarize
    if (messages) {
      logger.info(`🔄 Attempting to summarize ${messages.length} messages from ${estimatedTokens} → ${threshold} tokens`);
      const summarizedMessages = await this.summarizeMessages(messages, threshold, via);
      const newEstimate = countMessageTokens(summarizedMessages);
      logger.info(`✅ Summarization complete: ${estimatedTokens} → ${newEstimate} tokens (${messages.length} → ${summarizedMessages.length} messages)`);
      const newPrompt = summarizedMessages.map(m => `${m.role}: ${m.content}`).join('\n');
      return { prompt: newPrompt, messages: summarizedMessages };
    } else {
      const summarizedPrompt = await this.summarizeText(prompt, threshold, via);
      return { prompt: summarizedPrompt, messages: null };
    }
  }



  // Log API key status for debugging
  logApiKeyStatus() {
    logger.info('=== AI Service API Key Status ===');
    for (const [provider, config] of Object.entries(this.providers)) {
      const apiKey = config.apiKey;
      if (apiKey && apiKey.length > 10) {
        // 12 leading + 8 trailing characters is most of a short provider key.
        // config/aiProviders.js already defines the only fragment of a
        // credential that may leave the process, and a log file is "leaving".
        logger.info(`${provider.toUpperCase()} API = ${keyHintFor(apiKey)} ✅`);
      } else {
        logger.info(`${provider.toUpperCase()} API = Not configured ❌`);
      }
    }
    logger.info('================================');
  }

  /**
   * `true` when this provider answered 429 recently enough that its own
   * `retry-after` has not elapsed. The only quota question this service asks
   * before a call, and it is answered from what a provider actually said.
   */
  isRateLimited(provider, now = Date.now()) {
    const until = this.rateLimits[provider]?.rateLimitedUntil;
    return Boolean(until) && now < until;
  }

  /**
   * Mark a provider as rate limited, for as long as it asked.
   *
   * `retryAfterSeconds` comes from the response's `retry-after` header where
   * the provider sent one (see `retryAfterFrom`), and falls back to 60 — which
   * used to be the only value this ever used, whatever the provider said.
   */
  markRateLimited(provider, retryAfterSeconds = 60) {
    const seconds = Number.isFinite(Number(retryAfterSeconds)) && Number(retryAfterSeconds) > 0
      ? Number(retryAfterSeconds)
      : 60;
    const bucket = (this.rateLimits[provider] ||= {});
    bucket.rateLimitedUntil = Date.now() + seconds * 1000;
    logger.info(`⏸️  ${provider} marked as rate limited for ${seconds}s`);
    return bucket.rateLimitedUntil;
  }

  /**
   * How long a provider asked us to wait, out of an error's own response.
   * Returns null when it said nothing, and the caller's default applies.
   */
  retryAfterFrom(error) {
    const headers = error?.response?.headers;
    if (!headers) return null;
    const { retryAfterSeconds } = parseRateLimitHeaders(headers);
    return retryAfterSeconds ?? null;
  }

  /**
   * Learn this row's quota from the response that just came back.
   *
   * The provider is the only party that knows our allowance, and it puts it in
   * every response: `x-ratelimit-limit-*` is the ceiling, `-remaining-*` is
   * what is left, `-reset-*` is when it refills.
   * `aiCatalogDiscovery.parseRateLimitHeaders` normalizes the four dialects
   * this suite meets (Groq/Cerebras/Together/LLM Gateway suffixed, OpenRouter
   * unqualified) and ignores everything else.
   *
   * Ceilings go to `freeLimits` — the same fields `aiUsageService` meters
   * against — and the live reading to `observed`. Debounced to one write per
   * row per minute: a chatty app would otherwise turn this into a Mongo write
   * per AI call to store a number that changes by one.
   *
   * Fire-and-forget by design: the caller is mid-request, and a quota reading
   * is not worth making a user wait for. No upsert — a model with no free row
   * is not made into one by having been called.
   */
  recordObservedLimits(provider, modelId, headers, now = Date.now()) {
    if (!headers || !modelId) return null;
    const { limits, observed } = parseRateLimitHeaders(headers, now);
    if (Object.keys(limits).length === 0 && Object.keys(observed).length === 0) return null;

    const key = this.freeTierKey(provider, modelId);
    const last = this.observedLimitWrites.get(key) || 0;
    if (now - last < 60 * 1000) return { limits, observed, wrote: false };
    this.observedLimitWrites.set(key, now);

    const $set = { 'observed.seenAt': new Date(now) };
    for (const [field, value] of Object.entries(limits)) $set[`freeLimits.${field}`] = value;
    for (const [field, value] of Object.entries(observed)) $set[`observed.${field}`] = value;

    AIFreeTier.updateOne({ provider, modelId }, { $set }).catch((err) => {
      logger.debug({ err, provider, modelId }, '[AIService] failed to record observed limits');
    });

    return { limits, observed, wrote: true };
  }


  /* ─────────────────── free-tier health (R130, 2026-09-06) ─────────────────
   *
   * The free rows in AIFreeTier are a shopping list, not a promise. Vendors
   * retire a model id without warning (groq/llama-3.1-8b-instant), stop serving
   * a "-Free" variant (together), or recycle a ":free" slug (openrouter) — and
   * because selection sorted only on provider priority, the same dead row was
   * picked first on every call, forever. The three methods below are the memory
   * that stops that: a hard failure cools the *row*, not the provider, and the
   * next call picks the next live row instead.
   *
   * This is row-level and orthogonal to two things that already existed and
   * stay untouched:
   *   - `rotationManager.markProviderCooling` / `isCooling` — provider-level,
   *     minutes long. It used to gate the all-provider rotation walk; with
   *     that walk gone (Phase 2) it is written on every 429 and read by
   *     `getServiceStats().rotation` and `getPriorityList`'s ordering, which
   *     is the honest scope for a provider-level signal in a row-level world.
   *   - `markRateLimited` — per-provider 429 handling, also unchanged. A 429 is
   *     not a hard failure here; a retired model is.
   *
   * The Map exists so a failure recorded 40 ms ago is honoured even though its
   * Mongo write is still in flight; the Mongo document is what survives a
   * restart. Both are read, and whichever observed the row more recently wins.
   */

  freeTierKey(provider, modelId) {
    return `${provider}/${modelId}`;
  }

  /**
   * Merge the in-process mirror over a row's stored health. Never awaits.
   * @param {string} provider
   * @param {string} modelId
   * @param {object|null} stored  the `health` subdocument off the AIFreeTier row
   */
  getFreeTierHealth(provider, modelId, stored = null) {
    const base = {
      consecutiveFailures: stored?.consecutiveFailures ?? 0,
      lastFailureAt: stored?.lastFailureAt ?? null,
      lastFailureCode: stored?.lastFailureCode ?? null,
      lastSuccessAt: stored?.lastSuccessAt ?? null,
      coolingUntil: stored?.coolingUntil ?? null
    };
    const live = this.freeTierHealth.get(this.freeTierKey(provider, modelId));
    if (!live) return base;

    // Whichever side observed the row more recently wins, whole. The mirror is
    // usually it — our own Mongo write is still in flight — but not always:
    // `scripts/probe-free-tier.js --mark` and any sibling process write
    // straight to the document, and a stale mirror must not resurrect a row
    // the probe just buried.
    const asOf = (h) => Math.max(
      h?.lastFailureAt ? new Date(h.lastFailureAt).getTime() : 0,
      h?.lastSuccessAt ? new Date(h.lastSuccessAt).getTime() : 0
    );
    return asOf(base) > asOf(live) ? base : { ...base, ...live };
  }

  /**
   * Record a hard failure against one free-tier row: bump the counters and put
   * the row to sleep. Six hours for the first, twenty-four once it has failed
   * three times running — a model that is gone is gone, and re-proving that
   * every six hours costs a user-visible timeout each time.
   *
   * Fire-and-forget on the Mongo side: the caller is in the middle of a request
   * and the mirror already carries the answer selection needs.
   */
  /**
   * Take a withdrawn model out of circulation.
   *
   * Deliberately NOT a cooldown: a cooldown says "try again later", and there
   * is no later for a slug the vendor deleted. `isActive: false` is the same
   * flag `deactivateUnlisted` uses when a provider stops listing a model, so
   * the catalog, the resolver and the admin UI all already understand it —
   * this just reaches the same conclusion from a live failure instead of
   * waiting up to 24h for the next discovery sweep.
   *
   * Fire-and-forget: a write that fails must not take the caller's request
   * with it, and the next failure will try again.
   */
  retireModel(provider, modelId, code) {
    if (!provider || !modelId) return;

    logger.warn(
      { provider, modelId, code },
      `[Catalog] ${provider}/${modelId} answered ${code} — retiring the row rather than cooling it`
    );

    AIModel.updateOne(
      { provider, modelId },
      { $set: { isActive: false, retiredAt: new Date(), retiredReason: code, lastChecked: new Date() } }
    ).catch((err) => {
      logger.warn({ err, provider, modelId }, '[Catalog] failed to persist retirement');
    });

    // A free row for the same slug should stop being picked too. Its health
    // record is the mechanism that selection already reads.
    AIFreeTier.updateOne(
      { provider, modelId },
      { $set: { isFree: false, 'health.lastFailureAt': new Date(), 'health.lastFailureCode': code } }
    ).catch(() => {});
  }

  markFreeTierFailure(provider, modelId, code, storedHealth = null) {
    const key = this.freeTierKey(provider, modelId);
    // Count from the merged view, not the mirror alone: after a restart the
    // mirror is empty and the row may already be two hard failures deep.
    const previous = this.getFreeTierHealth(provider, modelId, storedHealth);
    const consecutiveFailures = (previous?.consecutiveFailures ?? 0) + 1;
    const now = new Date();
    const cooldownMs = consecutiveFailures >= FREE_TIER_LONG_COOLDOWN_AFTER
      ? FREE_TIER_LONG_COOLDOWN_MS
      : FREE_TIER_COOLDOWN_MS;
    const health = {
      consecutiveFailures,
      lastFailureAt: now,
      lastFailureCode: code,
      lastSuccessAt: previous?.lastSuccessAt ?? null,
      coolingUntil: new Date(now.getTime() + cooldownMs)
    };
    this.freeTierHealth.set(key, health);

    logger.warn(
      { provider, modelId, code, consecutiveFailures, coolingUntil: health.coolingUntil },
      `[FreeTier] ${provider}/${modelId} failed hard — cooling for ${Math.round(cooldownMs / 3600000)}h`
    );

    AIFreeTier.updateOne(
      { provider, modelId },
      {
        $set: {
          'health.consecutiveFailures': consecutiveFailures,
          'health.lastFailureAt': health.lastFailureAt,
          'health.lastFailureCode': code,
          'health.coolingUntil': health.coolingUntil
        }
      }
    ).catch((err) => {
      logger.warn({ err, provider, modelId }, '[FreeTier] failed to persist health');
    });

    return health;
  }

  /**
   * A row answered. Clear its failure memory so one bad afternoon does not
   * follow it around, and record when it last worked — selection prefers the
   * most recently proven row within a provider tier.
   */
  markFreeTierSuccess(provider, modelId) {
    const key = this.freeTierKey(provider, modelId);
    const now = new Date();
    const health = {
      consecutiveFailures: 0,
      lastFailureAt: null,
      lastFailureCode: null,
      lastSuccessAt: now,
      coolingUntil: null
    };
    this.freeTierHealth.set(key, health);

    AIFreeTier.updateOne(
      { provider, modelId },
      {
        $set: {
          'health.consecutiveFailures': 0,
          'health.lastFailureAt': null,
          'health.lastFailureCode': null,
          'health.lastSuccessAt': now,
          'health.coolingUntil': null
        }
      }
    ).catch((err) => {
      logger.warn({ err, provider, modelId }, '[FreeTier] failed to persist health');
    });

    return health;
  }

  /**
   * The ordered free-tier candidate list for one call.
   *
   * Rows are dropped when the provider has no key or is disabled, and set
   * aside when the row is cooling (R130) or when the provider's own headers
   * said this row has zero requests left before a reset that has not happened
   * yet — the one case where we *know*, rather than guess, that a call would
   * 429 (`observed`, written by `recordObservedLimits`).
   *
   * What is left is ordered within each provider tier by:
   *
   *   1. the provider's auto-router first, where it has one. `openrouter/free`
   *      is alive whenever any free OpenRouter model is, which beats any
   *      single row's odds;
   *   2. `fitness: 'structured'` above `'basic'` above never-probed. Every AI
   *      feature in this suite asks for structured output, so a model that
   *      proved it can produce JSON is worth more than one that only proved it
   *      can talk. Nothing is excluded for being small — it is ranked;
   *   3. most recently proven — a row that answered ten minutes ago outranks
   *      one that has never been tried;
   *   4. fewest failures, so a row that has been failing softly sinks.
   *
   * @returns {{live: object[], cooling: object[]}}
   */
  async selectFreeTierCandidates(now = Date.now()) {
    const freeModels = await AIFreeTier.find({ isFree: true });
    const priorityList = this.rotationManager.getPriorityList();
    const live = [];
    const cooling = [];

    for (const fm of freeModels) {
      // A human's `deny` beats every health signal: the row is out, however
      // healthy it looks. `/models/alive` applies the same rule, so the
      // picker and the router cannot disagree.
      if (fm.override === 'deny') continue;
      /*
       * Modality, checked at selection and not only at listing.
       *
       * The listing filter decides what becomes a candidate, so it protects
       * rows discovered AFTER a term is added to it and does nothing for rows
       * already in the table — a gap of up to a day, and longer if discovery
       * fails. On 2026-09-16 `google/lyria-3-pro-preview`, a MUSIC model, was
       * sitting fourth in the free walk: `basegeek-free` picked it three times
       * running once groq rate-limited, and returned prose where the caller
       * wanted YAML.
       *
       * Two lines here mean a non-chat row can never be served, whatever the
       * table says and whenever it was written.
       */
      if (CHAT_EXCLUDE.test(fm.modelId)) continue;
      const pc = this.providers[fm.provider];
      if (!pc || !pc.apiKey || pc.enabled === false) continue;

      const health = this.getFreeTierHealth(fm.provider, fm.modelId, fm.health);
      const candidate = {
        provider: fm.provider,
        modelId: fm.modelId,
        limits: fm.freeLimits,
        fitness: fm.fitness ?? null,
        probedAt: fm.probedAt ?? null,
        observed: fm.observed ?? null,
        // Measured by the probe. The need resolver ranks on it; nothing else
        // reads it, and the rotation's own ordering is unchanged.
        latency: fm.latency ?? null,
        // Measured by the golden set, and the reason a good model beats a fast
        // one. Omitted here until 2026-09-16, which made the resolver report
        // "golden set not run against this row yet" for every row — including
        // rows that had just been scored.
        quality: fm.quality ?? null,
        // Stated by the vendor's listing, and the only thing that makes a
        // `vision` need resolvable. Omitted here until 2026-09-17 — the third
        // field in this object to be forgotten, after `latency` and `quality`,
        // and the most damaging of the three.
        //
        // The other two degraded a ranking. This one silently disabled a
        // feature: with the field absent the resolver saw no vision-capable
        // row anywhere, returned null, and `/feature` did what it does with a
        // null resolution — fell through to the ordinary rotation, which
        // cheerfully sent a body-composition scan to a text-only model on
        // groq. The extraction came back with nothing readable and the gate
        // refused to save it, which is the system working, for a failure that
        // began here.
        //
        // This hand-copied projection is the hazard: the row in Mongo is
        // correct, the schema declares the field, discovery writes it, and a
        // field missing from THIS list is invisible to every reader
        // downstream. `aiFreeTierProjection.test.js` now pins it.
        acceptsImageInput: fm.acceptsImageInput ?? null,
        // `isFree` and `override` — forwarded defensively (§1.7 of the
        // 2026-09 review). `aiNeedResolver.exclusionFor` checks
        // `row.isFree === false` and `row.override === 'deny'`, and until now
        // neither field was on this object, which made both checks permanent
        // no-ops for every caller of `selectFreeTierCandidates`.
        //
        // Harmless TODAY, and only today: the query above already filters to
        // `isFree: true`, and a `deny`d row is skipped by the `continue`
        // above before this literal is even built — so both fields, if
        // present, could only ever read `true` / not-`'deny'` here regardless.
        // But that safety is upstream filtering, not a promise this object
        // makes for itself, and this is the exact literal that has already
        // silently dropped three fields (`latency`, `quality`,
        // `acceptsImageInput`) that real callers needed. If either upstream
        // filter is ever loosened or reordered, these two checks fail closed
        // instead of silently doing nothing — that trade costs two lines.
        isFree: fm.isFree ?? null,
        override: fm.override ?? null,
        health
      };

      const resetAt = fm.observed?.resetAt ? new Date(fm.observed.resetAt).getTime() : null;
      const exhausted = fm.observed?.remainingRequests === 0 && Number.isFinite(resetAt) && resetAt > now;

      // `allow` sets aside the cooling memory, not the quota reading: a row
      // whose provider just said 0-remaining would still 429, and a human
      // cannot override that.
      if (fm.override !== 'allow' && isFreeTierCooling(health, now)) cooling.push(candidate);
      else if (exhausted) cooling.push({ ...candidate, exhausted: true });
      else live.push(candidate);
    }

    const priorityOf = (provider) => {
      const idx = priorityList.indexOf(provider);
      return idx === -1 ? 999 : idx;
    };
    const routerFirst = (candidate) =>
      ROUTER_MODEL_IDS[candidate.provider] === candidate.modelId ? 0 : 1;
    const FITNESS_RANK = { structured: 0, basic: 1 };
    const fitnessOf = (candidate) => FITNESS_RANK[candidate.fitness] ?? 2;
    const successAt = (candidate) =>
      candidate.health?.lastSuccessAt ? new Date(candidate.health.lastSuccessAt).getTime() : 0;
    /** When a set-aside row may be tried again: its cooling, or its quota reset. */
    const wakeAt = (candidate) => {
      const until = candidate.health?.coolingUntil ?? candidate.observed?.resetAt ?? null;
      const at = until ? new Date(until).getTime() : 0;
      return Number.isFinite(at) ? at : 0;
    };

    /*
     * Two tiers, then the old order inside each.
     *
     * `fitness` used to be the THIRD key, behind provider priority, so a row
     * the probe had proved could not produce JSON still outranked every
     * structured row at a less-preferred provider. Live on 2026-09-16:
     * `basegeek-free` fell past groq (rate-limited) onto two OpenRouter `basic`
     * models sitting ahead of six structured ones, and returned prose to a
     * caller that wanted YAML. "basic" means exactly that — it answers, in
     * prose — so this was the catalog correctly reporting a model that cannot
     * do the job and the sort preferring it anyway.
     *
     * Structured is a superset: those models produce prose perfectly well when
     * that is what is asked for, so putting them first costs a prose caller
     * nothing. Provider priority and the router preference are unchanged
     * WITHIN each tier — this splits the list, it does not reorder it.
     */
    const tierOf = (candidate) => {
      // The auto-router keeps its exemption. It is ranked first within its
      // provider precisely BECAUSE its fitness reading is unreliable — it is a
      // meta-model that forwards to whatever that vendor has free, so one probe
      // says little about it, and it is alive whenever any of those rows is.
      // That availability hedge is not what served prose to a YAML caller: two
      // ordinary `basic` nemotron rows were.
      if (ROUTER_MODEL_IDS[candidate.provider] === candidate.modelId) return 0;
      return candidate.fitness === 'structured' ? 0 : 1;
    };
    live.sort((a, b) =>
      tierOf(a) - tierOf(b) ||
      priorityOf(a.provider) - priorityOf(b.provider) ||
      routerFirst(a) - routerFirst(b) ||
      fitnessOf(a) - fitnessOf(b) ||
      successAt(b) - successAt(a) ||
      (a.health?.consecutiveFailures ?? 0) - (b.health?.consecutiveFailures ?? 0)
    );
    // Soonest to wake first: if every row is cooling we try the one closest to
    // being allowed back rather than answering nothing.
    cooling.sort((a, b) => wakeAt(a) - wakeAt(b));

    return { live, cooling };
  }

  /**
   * A caller's `need` resolved against the live catalog, or `null`.
   *
   * `null` means "no opinion", and the caller must honour it by falling
   * through to the ordinary rotation. A resolver that always named something
   * would, on a bad day, name the least-bad row and present a guess as a
   * decision — which is the failure this whole feature exists to end.
   *
   * Free rows only. Resolving into the paid set would put model choice on the
   * money path, and the paid walk is already governed by its own caps; stage 2
   * deliberately changes nothing about what gets billed.
   *
   * @param {string} need  e.g. `'structured:fast'`
   * @returns {{provider, modelId, task, weight, why}|null}
   */
  /**
   * The rows that meet a need, best first — THE ordering, for both pickers.
   *
   * Until 2026-12-01 there were two. A call that named a `need` was ranked by
   * `rankNeed` on measured quality and latency; a call that named none took
   * the sort at the bottom of `selectFreeTierCandidates`, which reads provider
   * priority and never reads quality — so it handed every such caller
   * `groq/allam-2-7b`, the row the golden set exists to keep away from people
   * (score 0.4, and the one model in nineteen that answered a story prompt
   * with "As an AI, I abide by guidelines"). StoryGeek's narrator sent no
   * need. Now a call with no need is ranked as `DEFAULT_NEED` — see
   * `planAutoAttempts`.
   *
   * A row that failed a need pick in the last few minutes goes behind the
   * rows that did not (§7.10), order kept — demoted, not dropped: if nothing
   * else qualifies it is still tried. That now holds in both pickers, where it
   * used to be the resolver's alone.
   *
   * @returns {Array<{provider, modelId, tasks, weight, why}>} `rankNeed`'s picks
   */
  orderLiveForNeed(live, need, { now = Date.now() } = {}) {
    const ranked = rankNeed(live, need, { now, allowPaid: false });
    const failedRecently = (p) => {
      const f = this.recentNeedFailures.get(`${p.provider}/${p.modelId}`);
      return f != null && now - f.at < needDemoteMs(f.count);
    };
    return [...ranked.filter((p) => !failedRecently(p)), ...ranked.filter(failedRecently)];
  }

  /**
   * The model this conversation is already on, if it still meets the need.
   *
   * Sticky used to live only in the no-need walk: a `need` resolves to a pin,
   * and a pin has no sticky, so a caller chose between a model picked on
   * quality and a conversation kept on one model. A story wants both.
   *
   * Returns the stored pick only while the routing row asks for
   * per-conversation stickiness AND the row is still live, still ranked for
   * this need and has not just failed; otherwise null, and the caller takes
   * the need's own order. A stored PAID pick is never returned — a need's
   * picks are free rows.
   */
  async stickyNeedPick(need, { appId, conversationId, now = Date.now() } = {}) {
    const key = appId ? stickyKey(appId, conversationId) : null;
    if (!key || !parseNeed(need)) return null;
    try {
      const row = await this.findAppConfig(appId);
      if (row?.sticky !== 'per-conversation') return null;
      const stored = await AIStickyPick.findOne({ key }).lean();
      if (!stored || stored.paid) return null;
      const failed = this.recentNeedFailures.get(`${stored.provider}/${stored.modelId}`);
      if (failed && now - failed.at < needDemoteMs(failed.count)) return null;
      const { live } = await this.selectFreeTierCandidates(now);
      const hit = this.orderLiveForNeed(live, need, { now })
        .find((p) => p.provider === stored.provider && p.modelId === stored.modelId);
      return hit
        ? { ...hit, why: [...(hit.why || []), 'the model this conversation is already on'], sticky: true }
        : null;
    } catch (err) {
      logger.debug({ err, appId }, '[Sticky] could not read the pick for a need — using the need\'s own order');
      return null;
    }
  }

  /**
   * Remember which model answered a need for a conversation, when the app's
   * routing row asks for stickiness. A failed write costs consistency on the
   * next turn, never the answer to this one, so nothing here throws.
   */
  async recordNeedSticky({ appId, conversationId, provider, modelId, need = null, now = Date.now() } = {}) {
    const key = appId ? stickyKey(appId, conversationId) : null;
    if (!key || !provider || !modelId) return null;
    try {
      const row = await this.findAppConfig(appId);
      if (row?.sticky !== 'per-conversation') return null;
      const stored = await AIStickyPick.findOne({ key }).lean();
      if (stored && stored.provider === provider && stored.modelId === modelId) return key;
      // A conversation that already has a model keeps it through a blip. The
      // model that covered for one rate-limited turn is a stand-in, not the
      // new narrator: the first StoryGeek playtest on this code went
      // gemini → qwen → cohere inside ten turns, because each 429 handed the
      // story to whoever answered next. The stored pick is replaced only when
      // it is really gone — no longer among the live rows ranked for the need
      // (retired, cooling, denied). A recent-failure demotion is not "gone".
      if (stored && !stored.paid && parseNeed(need)) {
        const { live } = await this.selectFreeTierCandidates(now);
        const stillThere = rankNeed(live, need, { now, allowPaid: false })
          .some((p) => p.provider === stored.provider && p.modelId === stored.modelId);
        if (stillThere) return key;
      }
      return await this.recordStickyPick(key, {
        appId,
        conversationId,
        provider,
        modelId,
        paid: false,
        retired: stored ? { provider: stored.provider, modelId: stored.modelId, reason: 'need_repick' } : null,
      });
    } catch (err) {
      logger.debug({ err, appId }, '[Sticky] could not record the pick for a need');
      return null;
    }
  }

  async resolveNeed(need, now = Date.now()) {
    if (!parseNeed(need)) return null;
    const { live } = await this.selectFreeTierCandidates(now);
    return resolveNeed(live, need, { now, allowPaid: false });
  }

  /**
   * Up to `limit` rows that meet a need, best first, the retry preferring a
   * different PROVIDER (as `planFreeTierAttempts` does): a provider-level
   * failure — OpenRouter relaying an Nvidia capacity error — tends to hit that
   * provider's other rows too. Empty array = no opinion. Free rows only, as
   * `resolveNeed`.
   *
   * @returns {Promise<Array<{provider, modelId, tasks, weight, why}>>}
   */
  async resolveNeedCandidates(need, { limit = 3, now = Date.now() } = {}) {
    if (!parseNeed(need)) return [];
    const { live } = await this.selectFreeTierCandidates(now);
    const ordered = this.orderLiveForNeed(live, need, { now });
    return this.planFreeTierAttempts(ordered, limit);
  }

  /** A need call to this row failed (any failure, soft ones included). */
  noteNeedFailure(provider, modelId, now = Date.now()) {
    if (!provider || !modelId) return;
    // Escalating: a row that keeps failing stays demoted longer (10, 20, 40
    // min… up to 6 h), so a user composing every half hour doesn't rediscover
    // it every time. A success resets it.
    const key = `${provider}/${modelId}`;
    const prev = this.recentNeedFailures.get(key);
    this.recentNeedFailures.set(key, { at: now, count: (prev?.count || 0) + 1 });
  }

  /** A need call to this row succeeded — it is not demoted any more. */
  noteNeedSuccess(provider, modelId, ctx = null) {
    if (provider && modelId) this.recentNeedFailures.delete(`${provider}/${modelId}`);
    // The row that answered is the one the conversation stays on (when the
    // app's routing row is sticky). Not awaited: see `recordNeedSticky`.
    if (provider && modelId && ctx?.conversationId) {
      this.recordNeedSticky({ ...ctx, provider, modelId }).catch(() => {});
    }
  }

  /**
   * Turn the ordered candidates into at most `limit` attempts, preferring a
   * *different provider* for the retry. One vendor having retired a model is
   * weak evidence about its other models and strong evidence about nothing;
   * a 401 on that vendor's key is strong evidence about all of them. Spreading
   * the retry across providers is right in both cases.
   */
  planFreeTierAttempts(candidates, limit = MAX_FREE_TIER_ATTEMPTS) {
    const attempts = [];
    const remaining = [...candidates];
    while (remaining.length && attempts.length < limit) {
      const usedProviders = new Set(attempts.map(a => a.provider));
      let index = remaining.findIndex(c => !usedProviders.has(c.provider));
      if (index === -1) index = 0;
      attempts.push(remaining.splice(index, 1)[0]);
    }
    return attempts;
  }

  /**
   * The app's routing row, with its `lastSeen` touched and a default row
   * created for an app nobody has configured yet.
   *
   * Every `auto` call reads this now, not only the ones that said
   * `useAppConfig` — the row is where `allowPaid`, `sticky` and the token
   * defaults live, and "nothing at all" is `auto` reading the app's row per
   * DOCS/ARCHIVE/AIGEEK_FRONT_DOOR.md §1. A pin skips it (see `callAI`), so the extra
   * query is one indexed `findOne` on the path that was already doing it for
   * the majority of callers.
   *
   * Auto-discovery writes the *normalized* id, so the collection stops growing
   * a row per spelling, and writes `tier: 'auto'` — the legacy default was
   * `free`, which is read as `auto` anyway but leaves a row that lies about
   * what it does.
   *
   * Never throws: a routing row we cannot read is a reason to fall back to
   * plain `auto`, not a reason to fail the call.
   */
  /**
   * The paid-first model this app's row names, or null. Read-only — the
   * feature runner asks this before deciding whether a need becomes a free
   * pin, so it must not upsert or touch `lastSeen` the way `routingRowFor`
   * does. Same gate as `resolveRoute`: `allowPaid` AND `paidFirst` AND a model.
   */
  async paidFirstFor(appId) {
    try {
      const row = await this.findAppConfig(appId);
      if (row?.allowPaid === true && row.paidFirst === true && row.paidProvider && row.paidModel) {
        return { provider: row.paidProvider, model: row.paidModel };
      }
    } catch {
      // A lookup failure is "no paid-first", never a failed call.
    }
    return null;
  }

  async routingRowFor(appId) {
    try {
      const row = await this.findAppConfig(appId);
      if (row) {
        row.lastSeen = new Date();
        row.save().catch(() => {}); // fire-and-forget
        return row;
      }
      AIAppConfig.findOneAndUpdate(
        { appName: appId },
        { appName: appId, tier: 'auto', autoDiscovered: true, lastSeen: new Date() },
        { upsert: true, new: true }
      ).catch(() => {});
      logger.info(`[Route] ${appId} → auto-discovered, defaulting to auto`);
      return null;
    } catch (error) {
      logger.error({ err: error, appId }, '[Route] failed to resolve the routing row');
      return null;
    }
  }

  /**
   * Can this pin actually serve a request? Asked only of a pin that did *not*
   * say `noFallback` — §1: a pin is a promise for callers that said so, and a
   * preference for everyone else.
   *
   * "Absent from the catalog" is read narrowly and deliberately. A model id we
   * have simply never heard of is *attempted*: the catalog is observed, it is
   * incomplete by construction (a provider we hold no key for lists nothing),
   * and refusing every unknown id would turn an empty catalog into a total
   * outage. What counts as evidence against a pin is evidence:
   *
   *   - the provider has no key, or is disabled — nothing to call;
   *   - an `AIFreeTier` row for this exact model that is cooling (R130);
   *   - an `AIModel` row for this exact model marked `isActive: false`, which
   *     is what discovery writes when a vendor stops listing it;
   *   - the provider has an active catalog and this id is not in it.
   *
   * @returns {Promise<{ok: boolean, reason: string|null}>}
   */
  async pinIsUsable(provider, modelId) {
    const providerConfig = this.providers[provider];
    if (!providerConfig || !providerConfig.apiKey || providerConfig.enabled === false) {
      return { ok: false, reason: 'provider_unavailable' };
    }
    // A pin that named no model rides the provider's default, which is a
    // roster constant rather than a catalog row — there is nothing to check.
    if (!modelId) return { ok: true, reason: null };

    try {
      const [freeRow, modelRow] = await Promise.all([
        AIFreeTier.findOne({ provider, modelId }).lean(),
        AIModel.findOne({ provider, modelId }).lean()
      ]);

      if (freeRow) {
        if (freeRow.override === 'deny') return { ok: false, reason: 'pin_denied' };
        const health = this.getFreeTierHealth(provider, modelId, freeRow.health);
        if (freeRow.override !== 'allow' && isFreeTierCooling(health)) {
          return { ok: false, reason: 'pin_cooling' };
        }
      }
      if (modelRow && modelRow.isActive === false) {
        return { ok: false, reason: 'pin_retired' };
      }
      if (!modelRow) {
        // Only actionable when we demonstrably *have* a catalog for this
        // provider. No catalog means no opinion.
        const hasCatalog = await AIModel.exists({ provider, isActive: true });
        if (hasCatalog) return { ok: false, reason: 'pin_absent' };
      }
      return { ok: true, reason: null };
    } catch (error) {
      // A catalog we cannot read is not evidence against the caller's pin.
      logger.debug({ err: error, provider, modelId }, '[Route] pin check failed — keeping the pin');
      return { ok: true, reason: null };
    }
  }

  /**
   * A pin is one attempt at one model. `model: null` means the provider's own
   * default, which is what `aiProviders.js` keeps `defaultModel` for now that
   * the rotation no longer walks it (§2).
   */
  async planPinAttempt(route) {
    const modelId = route.model || this.providers[route.provider]?.model || null;
    // A pin used to be planned `paid: false` unconditionally, and the governor
    // only runs for paid attempts — so every pin was ungoverned and unpriced:
    // `/openai/v1` with a paid OpenRouter slug, `/feature` and `/parse-json`
    // with an explicit provider+model, a `tier: 'specific'` row. None of them
    // met `allowPaid` or a cap (hardening pass, 2026-11-06). A pin is now FREE
    // only when the free-tier catalog lists it; anything else is a paid
    // attempt, priced from `AIPricing` (or unpriced, which the governor
    // refuses). Whether the app may spend at all is `callAI`'s next question.
    const cost = await this.classifyPinCost(route.provider, modelId);
    if (cost.free) {
      return {
        attempts: [{ provider: route.provider, modelId, freeRow: null, paid: false, knownFree: true, sticky: false, pin: true }],
        hints: []
      };
    }
    return {
      attempts: [{ provider: route.provider, modelId, freeRow: null, paid: true, sticky: false, pin: true, pricing: cost.pricing }],
      hints: ['paid_pin']
    };
  }

  /**
   * Is this pinned model free, and if not, what does it cost?
   *
   * Free means the free-tier catalog says so: an `AIFreeTier` row for this
   * provider/model with `isFree: true`. `config/aiProviders.js` carries no
   * per-provider "always free" fact to lean on (it says every provider is a
   * free-tier one, while OpenRouter sells paid models through the same key),
   * so the catalog row is the only evidence. Everything else is paid, priced
   * by `trustedPricing` — `null` when unknown. A catalog that cannot be read
   * says "paid, unknown price", which the governor refuses: fail closed.
   *
   * @returns {Promise<{free: boolean, pricing: {inputPrice: number, outputPrice: number}|null}>}
   */
  async classifyPinCost(provider, modelId) {
    if (!provider || !modelId) return { free: false, pricing: null };
    try {
      const [freeRow, priceRow] = await Promise.all([
        AIFreeTier.findOne({ provider, modelId, isFree: true }).lean(),
        AIPricing.findOne({ provider, modelId }).lean()
      ]);
      if (freeRow) return { free: true, pricing: null };
      return { free: false, pricing: trustedPricing(priceRow) };
    } catch (error) {
      logger.warn({ err: error, provider, modelId }, '[Paid] could not classify a pin — treating it as paid with no price');
      return { free: false, pricing: null };
    }
  }

  /**
   * The `auto` walk, as a plan (§2): sticky pick, then health-ranked free
   * rows, then — if the row permits and the governor agrees — one paid
   * fallback attempt.
   *
   * This is now the walk for *every* auto caller, not only `freeOnly`. What it
   * replaced was the "generic provider walk": every provider in
   * `fallbackOrder`, each called with *its own default model*. That was the
   * right answer for a caller that asked for "an answer" and the wrong one for
   * everybody, because it answered — and billed — a request for one app's
   * routing row with whichever vendor's default happened to reply first
   * (R130, 2026-09-06: StartGeek's Ask fell through groq 404 → cerebras 401 →
   * together 400 → openrouter 404, well past its 3 s budget, and nothing
   * remembered any of it). A free-tier caller retries inside the free tier;
   * an auto caller now does the same, and money is a separate, gated step.
   *
   * @param {import('./aiRoute.js').Route} route
   * @param {{appId: string}} ctx
   */
  async planAutoAttempts(route, { appId, need = null } = {}) {
    const limit = route.singleAttempt ? 1 : MAX_FREE_TIER_ATTEMPTS;
    const hints = [];
    const attempts = [];

    // ── 0. paid-first ─────────────────────────────────────────────────────
    // The row's named paid model, as a GOVERNED paid attempt (the governor
    // prices it at dispatch and a refusal falls through), ahead of every free
    // row. A pin would skip the governor entirely — `planPinAttempt` marks
    // nothing paid — which is why this is not `tier: 'specific'`.
    if (route.paidFirst) {
      let pricing = null;
      try {
        const row = await AIPricing.findOne({ provider: route.paidFirst.provider, modelId: route.paidFirst.model }).lean();
        pricing = trustedPricing(row);
      } catch {
        pricing = null;
      }
      // Unpriced is not free: without a price the governor cannot cap it, so
      // the paid attempt is not planned at all (Phase 1's rule).
      if (pricing) {
        attempts.push({
          provider: route.paidFirst.provider,
          modelId: route.paidFirst.model,
          freeRow: null,
          paid: true,
          sticky: false,
          pricing,
        });
        hints.push('paid_first_planned');
      } else {
        hints.push('paid_first_unpriced');
        logger.warn({ appId, model: `${route.paidFirst.provider}/${route.paidFirst.model}` }, '[Paid] paid-first model has no price — not attempted');
      }
      if (route.paidOnly) return { attempts, hints };
    }

    let live = [];
    let cooling = [];
    try {
      ({ live, cooling } = await this.selectFreeTierCandidates());
    } catch (freeError) {
      logger.error({ err: freeError }, '[Auto] Failed to query free tier');
    }

    // The walk's order is the need's order (see `orderLiveForNeed`): the rows
    // ranked for the caller's need — `DEFAULT_NEED` when it named none — and
    // then, at the back and in their old order, any row the ranking had no
    // place for. The walk would rather try a poor row than nothing; a caller
    // that named a need and wanted only rows meeting it went through the
    // resolver instead.
    {
      const wanted = parseNeed(need) ? need : DEFAULT_NEED;
      const keyOf = (c) => `${c.provider}/${c.modelId}`;
      const byKey = new Map(live.map((c) => [keyOf(c), c]));
      const picks = this.orderLiveForNeed(live, wanted);
      const seen = new Set(picks.map(keyOf));
      live = [
        ...picks.map((pick) => byKey.get(keyOf(pick))),
        ...live.filter((c) => !seen.has(keyOf(c))),
      ];
    }

    let chosen = live;
    if (chosen.length === 0 && cooling.length > 0) {
      // Everything is asleep. Answering nothing is worse than one attempt at
      // whichever row wakes soonest, so the free tier is never a total outage
      // just because the probe marked a batch of rows dead.
      logger.warn(
        { coolingRows: cooling.length },
        '[Auto] every free-tier row is cooling — trying the one closest to waking'
      );
      chosen = cooling.slice(0, 1);
    }

    // ── 1. the sticky pick ────────────────────────────────────────────────
    // Attempt one, ahead of the fitness ranking, because the point of a
    // sticky row is that it does not change while the conversation is alive.
    // It has to be a row selection already considers live: a stored pick that
    // is cooling, no longer free, or no longer in the catalog is not a voice
    // worth keeping.
    let stickyCandidate = null;
    let stored = null;
    if (route.sticky) {
      stored = await AIStickyPick.findOne({ key: route.sticky.key }).lean().catch(() => null);
      if (stored) {
        stickyCandidate = chosen.find(
          c => c.provider === stored.provider && c.modelId === stored.modelId
        ) || null;
        if (stickyCandidate) {
          hints.push('sticky_hit');
          chosen = [stickyCandidate, ...chosen.filter(c => c !== stickyCandidate)];
        } else if (stored.paid && route.allowPaid) {
          // A paid sticky pick is not in the free candidate list at all. It
          // still goes first, and still through the governor at dispatch.
          hints.push('sticky_hit_paid');
          attempts.push({
            provider: stored.provider,
            modelId: stored.modelId,
            freeRow: null,
            paid: true,
            sticky: true
          });
        } else {
          // The pick has died, or `allowPaid` was switched off under it. The
          // ordinary walk re-picks and `callAI` files the old one in
          // `previous` when the replacement answers.
          hints.push('sticky_stale');
        }
      }
    }

    // ── 2. the free rows ──────────────────────────────────────────────────
    for (const candidate of this.planFreeTierAttempts(chosen, Math.max(0, limit - attempts.length))) {
      attempts.push({
        provider: candidate.provider,
        modelId: candidate.modelId,
        freeRow: candidate,
        paid: false,
        sticky: !!(stickyCandidate && candidate === stickyCandidate)
      });
    }

    if (attempts.length > 0) {
      logger.info(
        {
          picked: `${attempts[0].provider}/${attempts[0].modelId}`,
          retries: attempts.slice(1).map(a => `${a.provider}/${a.modelId}`),
          skippedCooling: cooling.length,
          hints: [...route.hints, ...hints]
        },
        `[Auto] Selected ${attempts[0].provider}/${attempts[0].modelId}`
      );
    } else {
      // No row at all — not even a cooling one. There is nothing free to
      // call, and an auto caller must not be answered by a paid default
      // model, so this fails as itself unless the paid step below applies.
      logger.warn('[Auto] No free-tier models available with configured API keys');
    }

    // ── 3. the governed paid fallback ─────────────────────────────────────
    // One attempt, cheapest first, and only for a routing row that opted in.
    // The governor itself runs at dispatch, not here: the estimate needs the
    // preprocessed prompt, and a plan is not a decision to spend.
    if (route.allowPaid && !route.singleAttempt) {
      const paid = await this.selectPaidFallbackCandidates();
      const already = new Set(attempts.map(a => `${a.provider}/${a.modelId}`));
      const next = paid.find(p => !already.has(`${p.provider}/${p.modelId}`));
      if (next) {
        attempts.push({
          provider: next.provider,
          modelId: next.modelId,
          freeRow: null,
          paid: true,
          sticky: false,
          pricing: next.pricing
        });
        hints.push('paid_fallback_planned');
      } else if (paid.length === 0) {
        hints.push('paid_fallback_none');
      }
    }

    return { attempts, hints };
  }

  /**
   * The `paid-fallback` set, cheapest first.
   *
   * Written by the catalog job and nothing else: the three cheapest OpenRouter
   * paid rows that report `structured_outputs` (see
   * `apps/basegeek/DOCS/AIGEEK_CATALOG_JOB.md`). No human picks a paid model —
   * that is D4, and it is also the only way the price stays current.
   *
   * A row with no `AIPricing` entry is kept in the list with `pricing: null`
   * and refused by the governor, which is louder than dropping it silently: a
   * paid-fallback row with no price is a catalog bug, and Phase 3's status
   * page should be able to see it.
   */
  async selectPaidFallbackCandidates() {
    try {
      const rows = await AIModel.find({ role: 'paid-fallback', isActive: true }).lean();
      const usable = rows.filter((row) => {
        const providerConfig = this.providers[row.provider];
        if (!providerConfig || !providerConfig.apiKey || providerConfig.enabled === false) return false;
        // A paid row that just failed hard is skipped like any other; the
        // health mirror is keyed provider/model and does not care about price.
        return !isFreeTierCooling(this.getFreeTierHealth(row.provider, row.modelId));
      });
      if (usable.length === 0) return [];

      const prices = await AIPricing.find({
        $or: usable.map(row => ({ provider: row.provider, modelId: row.modelId }))
      }).lean();
      // A price of zero and no price at all are different facts, and this is
      // the one place where confusing them spends money: `|| 0` on a missing
      // field would present an unpriced paid row to the governor as free, and
      // the governor would wave it through. Only a finite number counts as a
      // price; a row with neither side priced is `null` — unpriced — and the
      // governor refuses it (Phase 1's rule: unknown is never free).
      // (and a 0/0 row — the schema's defaults — is no price either; see
      // `trustedPricing`).
      const priceOf = new Map();
      for (const p of prices) {
        const pricing = trustedPricing(p);
        if (pricing) priceOf.set(this.freeTierKey(p.provider, p.modelId), pricing);
      }

      return usable
        .map(row => ({
          provider: row.provider,
          modelId: row.modelId,
          pricing: priceOf.get(this.freeTierKey(row.provider, row.modelId)) || null
        }))
        .sort((a, b) => {
          // Unpriced rows last: they cannot pass the governor, so they must
          // not stand in front of a row that can.
          const cost = (row) => row.pricing
            ? row.pricing.inputPrice + row.pricing.outputPrice
            : Number.POSITIVE_INFINITY;
          return cost(a) - cost(b);
        });
    } catch (error) {
      logger.warn({ err: error }, '[Paid] failed to read the paid-fallback set');
      return [];
    }
  }

  /** Today's total spend across every provider, in dollars (UTC day). */
  async spentTodayUsd(now = new Date()) {
    try {
      const rows = await AISpend.aggregate([
        { $match: { day: spendDay(now) } },
        { $group: { _id: null, costUsd: { $sum: '$costUsd' } } }
      ]);
      return Number(rows?.[0]?.costUsd) || 0;
    } catch (error) {
      // A ledger we cannot read is not permission to spend. Report the cap as
      // already consumed so the paid attempt is skipped.
      logger.warn({ err: error }, '[Paid] failed to read the spend ledger — refusing the paid attempt');
      return Number.POSITIVE_INFINITY;
    }
  }

  /**
   * May this paid attempt happen? The governor of §3, in two layers:
   *
   *   estimate = AIPricing per-1M × (prompt tokens + maxTokens)
   *   estimate ≤ AI_PAID_PER_CALL_USD   (default $0.01)
   *   today's AISpend total + estimate ≤ AI_PAID_PER_DAY_USD   (default $0.05)
   *
   * The arithmetic is pure (`aiRoute.paidBudgetVerdict`); this method is the
   * two reads it needs. Above both caps sits the credit limit on the
   * OpenRouter key, which Chef sets and this code cannot see.
   */
  async paidGovernorVerdict({ provider, modelId, promptTokens = 0, maxTokens = 0, pricing = undefined, reserve = false }) {
    let priced = pricing;
    if (priced === undefined) {
      try {
        // `|| 0` on each side used to turn a row with no usable price into a
        // $0 estimate — which every cap waves through. A sticky paid pick
        // reaches here with no `pricing` of its own, so this lookup was its
        // only price check (2026-11-06).
        priced = trustedPricing(await AIPricing.findOne({ provider, modelId }).lean());
      } catch {
        priced = null;
      }
    }
    const estimateUsd = estimatePaidCostUsd(priced, promptTokens, maxTokens);
    const caps = paidCaps();
    const spentTodayUsd = await this.spentTodayUsd();
    const verdict = paidBudgetVerdict({ spentTodayUsd, estimateUsd, caps });
    if (!verdict.ok || !reserve) return { ...verdict, caps, reservation: null };

    // The read above is advice; this is the decision. "Read today's total,
    // compare, call, book afterwards" let N concurrent paid attempts all read
    // the same total and all pass — eight $0.01 calls against a $0.05 day
    // spent $0.08 (2026-11-06). The estimate is now RESERVED on the day's
    // budget document with one conditional update, so two attempts cannot
    // both take room only one of them fits; `callAI` settles it to the real
    // cost or releases it. A ledger we cannot write is not permission to
    // spend: any failure here refuses the attempt.
    let reservation = null;
    try {
      reservation = await reserveDailyBudget({
        estimateUsd: verdict.estimateUsd,
        perDayUsd: caps.perDayUsd,
        externalSpentUsd: spentTodayUsd
      });
    } catch (error) {
      logger.warn({ err: error, provider, modelId }, '[Paid] could not reserve against the daily budget — refusing the paid attempt');
      return { ok: false, reason: 'paid_ledger_unreadable', estimateUsd: verdict.estimateUsd, spentTodayUsd, caps, reservation: null };
    }
    if (!reservation) {
      return { ok: false, reason: 'paid_budget_per_day', estimateUsd: verdict.estimateUsd, spentTodayUsd, caps, reservation: null };
    }
    return { ...verdict, caps, reservation };
  }

  /**
   * Remember which model answered this conversation, and what it replaced.
   *
   * Written only when a sticky auto call succeeds on a row that differs from
   * the stored one — a hit rewrites nothing, so a long story is not one write
   * per turn. `retired` is the pick that just stopped working, if there was
   * one; it is appended to `previous`, which is what Phase 3's needs-attention
   * list reads to say the GM changed model.
   *
   * Never rejects. A sticky pick is an optimization; failing a turn because we
   * could not write down which model answered it would be absurd.
   */
  recordStickyPick(key, { appId, conversationId, provider, modelId, paid = false, retired = null }) {
    if (!key) return Promise.resolve(null);
    const now = new Date();
    const update = {
      $set: {
        key,
        app: appId || 'unknown',
        conversationId: conversationId ?? null,
        provider,
        modelId,
        paid: !!paid,
        pickedAt: now
      }
    };
    if (retired && (retired.provider !== provider || retired.modelId !== modelId)) {
      update.$push = {
        previous: {
          provider: retired.provider,
          modelId: retired.modelId,
          retiredAt: now,
          reason: retired.reason || 'repin'
        }
      };
    }
    return AIStickyPick.updateOne({ key }, update, { upsert: true })
      .catch((err) => {
        if (err?.code !== 11000) throw err;
        return AIStickyPick.updateOne({ key }, update);
      })
      .catch((err) => {
        logger.debug({ err, key }, '[Sticky] failed to record the pick');
      })
      .then(() => key);
  }

  /**
   * Generic AI call method that walks the resolved route's attempt plan.
   */
  async callAI(prompt, config = {}) {
    // Wait for service to be initialized
    if (!this.initialized) {
      logger.info('Waiting for AI service to initialize...');
      let attempts = 0;
      while (!this.initialized && attempts < 10) {
        await new Promise(resolve => setTimeout(resolve, 100));
        attempts++;
      }
      if (!this.initialized) {
        throw new Error('AI service failed to initialize');
      }
    }

    // What the request is *asking for* rather than where it should go. The
    // eleven ways of saying "where" — `provider`, `model`, `tier`, `freeOnly`,
    // `autoRotate`, `useAppConfig`, `noFallback`, the `basegeek-*` aliases —
    // are no longer read here at all: `services/aiRoute.js` owns that whole
    // vocabulary and answers it with a Route. This destructure is deliberately
    // silent about routing so there is exactly one place to look.
    let {
      maxTokens,
      temperature,
      userId = null,
      appName = 'unknown',
      feature = null,
      messages = null,
      cacheNamespace = 'default',
      responseFormat = null,
      tools = null,
      toolChoice = null,
      // Sampling controls (F-09). Every one of these is a documented
      // CreateChatCompletionRequest field; they are carried here so
      // callProvider can hand them to an adapter that knows what to do with
      // them, and dropped by the adapters that genuinely cannot honour them.
      topP = null,
      stop = null,
      seed = null,
      presencePenalty = null,
      frequencyPenalty = null
    } = config;

    // The caller's AbortSignal. Only a real one: `/parse-json` spreads a
    // request body's `config` into this object, and a JSON `{aborted: true}`
    // handed to axios as a `signal` would throw inside the adapter.
    const signal = typeof AbortSignal !== 'undefined' && config.signal instanceof AbortSignal
      ? config.signal
      : null;
    if (signal?.aborted) throw callAbortedError();

    // Where THIS call's metadata goes — which provider and model answered,
    // the tool calls, the finish reason, the cost. It used to be written onto
    // `this.lastProviderInfo`, a field on a process-wide singleton that every
    // front door read back *after* its await, so two overlapping calls raced
    // and whichever finished writing last was reported to both: the wrong
    // `model`, `tool_calls` and `finish_reason` to an OpenAI SDK, the wrong
    // `costUsd` in a feature's provenance (hardening pass, 2026-11-06). The
    // metadata is call-local now; `callAIWithInfo` below is how a caller asks
    // for it. Never allowed to throw into the call it is reporting on.
    const reportInfo = (info) => {
      if (typeof config.onInfo !== 'function') return;
      try {
        config.onInfo(info);
      } catch (err) {
        logger.debug({ err }, '[AIService] onInfo callback threw — ignored');
      }
    };

    // Fingerprint for structured-output cache-key segregation (item 2).
    const structuredFingerprint = this.structuredOutputFingerprint(responseFormat, tools, toolChoice);

    // The app id reaches here from the caller's credential (see
    // services/callerIdentity.js), never from a body field — routing decides
    // which model answers and at whose expense, and a request body is not a
    // credential. Normalizing again here covers in-process callers.
    const appId = AIAppConfig.normalizeAppName(appName) || 'unknown';
    const featureId = typeof feature === 'string' && feature.trim()
      ? feature.trim().toLowerCase()
      : null;
    const conversationId = typeof config.conversationId === 'string' && config.conversationId
      ? config.conversationId
      : null;

    // ── Where does this go? ─────────────────────────────────────────────────
    //
    // One pure function, one Route, two modes. What this replaced was ~150
    // lines of interacting branches in which the explicit-pin block switched
    // off `autoRotate`/`freeOnly`/`useAppConfig`, the app-config block
    // switched them back on, and the free-tier block overwrote
    // `requestedProvider` again — three writers to the same four variables,
    // each correct on its own and none of them able to say what the caller
    // had actually asked for. See DOCS/ARCHIVE/AIGEEK_FRONT_DOOR.md §1 for the table.
    const providerIds = Object.keys(this.providers);
    const routeCtx = { providerIds, appId, conversationId };
    let appRow = null;
    // There is no way to hand `callAI` a pre-built Route. There used to be —
    // `config.route` was taken verbatim when it had a `mode` — and
    // `/parse-json` spreads a request BODY's `config` into this object, so any
    // `ai:call` credential could send `{route: {mode: 'auto', allowPaid: true,
    // paidFirst: …}}` and spend against an app whose row says no (2026-11-06).
    // Nothing in the codebase used it.
    let route = null;
    {
      // A pin does not read the routing row, so it does not pay for the
      // query. Everything else does: `allowPaid`, `sticky` and the token
      // defaults all live on the row, and "nothing at all" is `auto` reading
      // the app's row.
      if (!explicitPinOf(config, providerIds)) {
        appRow = await this.routingRowFor(appId);
      }
      route = resolveRoute(config, appRow, routeCtx);
    }

    // A pin whose row the catalog says is cooling, retired or absent degrades
    // to `auto` — **unless** the caller said `noFallback`, in which case the
    // pin is a promise and failing as itself is the honest answer (F-22: "a
    // model pin is a promise"). `/openai/v1` sets `noFallback` on every
    // concrete-model request, so no pinned OpenAI-SDK call is ever silently
    // answered by a different model.
    if (route.mode === 'pin' && !route.singleAttempt) {
      const usable = await this.pinIsUsable(route.provider, route.model);
      if (!usable.ok) {
        if (!appRow) appRow = await this.routingRowFor(appId);
        logger.info(
          { appId, pin: `${route.provider}/${route.model ?? '(default)'}`, reason: usable.reason },
          '[Route] pin unavailable — degrading to auto'
        );
        route = degradePin(route, config, appRow, routeCtx);
      }
    }

    // Server-side defaults from the row, applied only where the request was
    // silent. The row is the app's standing preference; a per-call value is
    // the caller knowing better about this one call.
    if (appRow) {
      if (appRow.maxTokens && !config.maxTokens) maxTokens = appRow.maxTokens;
      if (appRow.temperature != null && config.temperature == null) temperature = appRow.temperature;
    }

    // ── The attempt plan ────────────────────────────────────────────────────
    const planned = route.mode === 'pin'
      ? await this.planPinAttempt(route)
      : await this.planAutoAttempts(route, { appId, need: config.need });

    // A paid pin needs the same permission the auto walk's paid step does:
    // the caller app's own `allowPaid`. A request pin does not otherwise read
    // the routing row, so it is read here, read-only — and a row that cannot
    // be read, or no row at all, is not permission.
    for (const attempt of planned.attempts) {
      if (!attempt.pin || !attempt.paid) continue;
      let gateRow = appRow;
      if (!gateRow) {
        try {
          gateRow = await this.findAppConfig(appId);
        } catch (error) {
          logger.warn({ err: error, appId }, '[Paid] could not read the routing row — refusing the paid pin');
          gateRow = null;
        }
      }
      // An app id the caller's credential did not prove (`appTrusted:
      // false`) cannot spend that app's money, whatever its row says.
      if (gateRow?.allowPaid !== true || config.appTrusted === false) {
        attempt.refused = 'paid_not_allowed';
        planned.hints.push('paid_pin_refused');
      }
    }
    const attemptPlan = planned.attempts;
    const routeHints = [...route.hints, ...planned.hints];

    // The provider whose roster defaults stand in for a silent caller. Under
    // the old code this was `requestedProvider`, which for an auto call was
    // the first free pick — same thing, said once.
    const primaryProvider = attemptPlan[0]?.provider || this.currentProvider;

    maxTokens = maxTokens || this.providers[primaryProvider]?.maxTokens || 4000;
    temperature = temperature ?? (this.providers[primaryProvider]?.temperature || 0.7);

    const normalizedMessages = normalizeMessages(messages);

    let basePrompt = prompt;
    if (!basePrompt && normalizedMessages) {
      basePrompt = normalizedMessages.map(m => `${m.role}: ${m.content ?? ''}`).join('\n');
    }

    // What the cache is actually keyed on: the whole conversation, not the
    // last turn of it (F-03). The structured fingerprint above covers tools
    // and response_format; together they make two requests share an entry only
    // when they would genuinely produce the same answer.
    const cacheSubject = this.conversationCacheSubject(normalizedMessages, basePrompt);

    // Deliberate dead end (R130): an `auto` caller with nothing free to call
    // stops here. Before, it fell through to the generic provider walk, so a
    // caller whose routing row said `tier: free` could be answered — and
    // billed — by whatever default model happened to answer first. Phase 2
    // extends that rule from `freeOnly` callers to every `auto` caller: money
    // is reached only through `allowPaid` plus the governor, never by
    // accident.
    //
    // The wording is load-bearing: `aiFailureEnvelope.classifyFailure` reads
    // `/no .*providers/i` as `unavailable`, so this surfaces as a 503
    // `upstream_unavailable` — "nothing left in the rotation", which is exactly
    // what it is — rather than a 500 that says nothing.
    let lastError = attemptPlan.length === 0
      ? new Error('No free-tier model is available — no free providers left to try')
      : null;

    // The pick that just stopped working, carried out of the loop so a
    // successful re-pick can file it in `AIStickyPick.previous`.
    let retiredSticky = null;
    // The sticky row was tried and failed in a way that says nothing about
    // tomorrow (a 429, a 5xx). Whoever answers instead is a stand-in for this
    // turn; the conversation's model is not replaced. See `recordNeedSticky`.
    let stickyBlipped = false;

    for (const attempt of attemptPlan) {
      // A cancelled call starts no new attempt — above all no paid one. Checked
      // at the top of every attempt and again after each await below that
      // could have outlived the caller.
      if (signal?.aborted) throw callAbortedError();

      const currentProvider = attempt.provider;
      if (!currentProvider) continue;

      const providerConfig = this.providers[currentProvider];
      if (!providerConfig || !providerConfig.apiKey || providerConfig.enabled === false) {
        continue;
      }

      // A pin to a paid model from an app that may not spend (see the plan
      // step above). Refused before the cache and before any I/O, and counted
      // like a governor refusal so "the cap bit" and "the app may not pay"
      // both show up in the ledger. The wording keeps `aiFailureEnvelope`'s
      // `/no .*providers/` match: to the caller this is a 503, nothing left to
      // try — not a 500 that says nothing.
      if (attempt.refused) {
        const model = attempt.modelId || providerConfig.model;
        logger.info({ app: appId, feature: featureId, model: `${currentProvider}/${model}`, reason: attempt.refused }, 'paid pin refused — the app does not allow paid calls');
        recordRefusal(currentProvider, appId, featureId);
        const refusal = new Error(`paid_not_allowed: no providers left to try — ${currentProvider}/${model} is not a free-tier model and this app does not allow paid calls`);
        refusal.code = 'paid_not_allowed';
        lastError = refusal;
        continue;
      }

      const freeRow = attempt.freeRow;
      // Every attempt now names its own model: a free row names the row's
      // model, a paid-fallback row names the catalog's, and a pin names the
      // caller's (or the provider's default when the pin named only a
      // provider). The old three-way `isRequestedProvider` conditional is
      // gone with the walk that needed it — nothing is called with a model
      // nobody asked for any more.
      const providerModel = attempt.modelId || providerConfig.model;

      // Structured / tool-calling requests bypass the cache entirely.
      // The cache is tuned for idempotent text completions; for tool_use
      // responses it causes two problems:
      //   1. max_tokens and similar params aren't in the cache key, so a
      //      stale truncated response can survive a caller's max_tokens bump.
      //   2. Instructor's internal retries hit the cache on the second
      //      attempt and get whatever was wrong with the first — masking
      //      every real error behind a frozen-bad-response.
      // Tool-call responses are typically single-use per PR / per session
      // anyway; the cache saves little and breaks the Instructor contract.
      // `cache: false` is the caller saying the same words should not get the
      // same answer — a story turn asked for again, a "regenerate". Without it
      // an identical call is served the stored text for thirty minutes, at any
      // temperature.
      const bypassCache = !!(tools || responseFormat || config.cache === false);
      const cacheKeyBase = bypassCache
        ? null
        : this.getCacheKey(cacheSubject, currentProvider, providerModel, temperature, cacheNamespace, structuredFingerprint, maxTokens);
      const cached = bypassCache ? null : this.getCachedResponse(cacheKeyBase);
      if (cached) {
        reportInfo({
          provider: currentProvider,
          model: providerModel,
          cached: true,
          toolCalls: cached.toolCalls || null,
          finishReason: cached.finishReason || 'stop',
          hints: routeHints,
          // A cache hit spends nothing. Zero, not null: "we did not pay for
          // this" is a fact, unlike "we were not told what it cost".
          costUsd: 0
        });
        return cached.content;
      }

      const preprocessed = await this.preprocessContext(basePrompt, normalizedMessages, {
        provider: currentProvider,
        model: providerModel,
        paid: !!attempt.paid,
        signal
      });
      if (signal?.aborted) throw callAbortedError();
      const processedPrompt = preprocessed.prompt;
      const processedMessages = normalizeMessages(preprocessed.messages);
      // What this request will actually put in front of the model: the whole
      // conversation — system prompt, history and the current turn — when
      // there is one, and the bare prompt only when there is not. This counted
      // `processedPrompt` alone until 2026-11-06, which for the feature runner
      // and `/openai/v1` is just the LAST user turn: a 20,000-token system
      // prompt plus history estimated as a one-liner, so the context gate
      // below waved it at a model that could not hold it and the paid
      // governor priced a long call as a short one. Both read this number.
      const estimatedTokens = Array.isArray(processedMessages) && processedMessages.length > 0
        ? countMessageTokens(processedMessages)
        : this.estimateTokens(processedPrompt);

      if (userId) {
        const availability = await aiUsageService.checkIfModelAvailable(currentProvider, providerModel, userId);
        if (!availability.available) {
          lastError = new Error(`Model not available for ${currentProvider}: ${availability.reason}`);
          continue;
        }
      }

      // Skip if provider context is insufficient
      if (providerConfig.maxContextTokens && estimatedTokens > providerConfig.maxContextTokens) {
        logger.debug(`Skipping ${currentProvider}: request size (${estimatedTokens} tokens) exceeds context limit (${providerConfig.maxContextTokens})`);
        continue;
      }

      // The provider's own 429 is the only rate-limit signal here now; the
      // static table that used to predict one is gone (see `this.rateLimits`).
      if (this.isRateLimited(currentProvider)) {
        logger.debug(`Skipping ${currentProvider}: still inside its retry-after`);
        continue;
      }

      // Tool-calling capability check (ahead of the governor, so a skip never
      // has a budget reservation to undo): unlike structured output (which has a
      // prompt-injection fallback), tool calling demands a machine-parseable
      // tool_calls response shape that can only come from native provider
      // support. Skip incapable providers — the rotation will try the next.
      if (tools && Array.isArray(tools) && tools.length > 0 &&
          !aiModelCapabilitiesService.supportsTools(currentProvider, providerModel)) {
        logger.debug(`Skipping ${currentProvider}/${providerModel}: tools requested but provider lacks native tool-calling`);
        continue;
      }

      // ── The governor (§3) ─────────────────────────────────────────────────
      //
      // The only place in this codebase that decides to spend money, and it
      // decides here rather than in the plan because the estimate needs the
      // preprocessed prompt. A refusal is a *skip*, not a queue: the point of
      // a daily cap is that the calls above it do not happen, and a feature
      // that would have been answered by a paid model falls to its
      // deterministic fallback like any other free-tier miss.
      // This attempt's hold on the day's paid budget, if it has one. Settled to
      // the real cost after the call, released on failure or abort — exactly
      // once (`takeReservation` hands it out and forgets it).
      let reservation = null;
      const takeReservation = () => {
        const held = reservation;
        reservation = null;
        return held;
      };
      if (attempt.paid) {
        const verdict = await this.paidGovernorVerdict({
          provider: currentProvider,
          modelId: providerModel,
          promptTokens: estimatedTokens,
          maxTokens,
          pricing: attempt.pricing,
          reserve: true
        });
        if (!verdict.ok) {
          logger.info(
            {
              provider: currentProvider,
              model: providerModel,
              app: appId,
              feature: featureId,
              reason: verdict.reason,
              estimateUsd: verdict.estimateUsd,
              spentTodayUsd: verdict.spentTodayUsd,
              caps: verdict.caps
            },
            'paid_budget — paid fallback skipped'
          );
          // The log line above was the only trace a refusal left, and a log
          // line cannot answer "did the cap bite this month" a week later.
          // One `$inc` on the day's bucket; never rejects, never awaited —
          // a refusal is already the cheap path and must not become slower
          // than the call it declined (Phase 3, `paid_budget_hit`).
          recordRefusal(currentProvider, appId, featureId);
          lastError = lastError || new Error('No free-tier model is available — no free providers left to try');
          continue;
        }
        logger.info(
          {
            provider: currentProvider,
            model: providerModel,
            estimateUsd: verdict.estimateUsd,
            spentTodayUsd: verdict.spentTodayUsd
          },
          '[Paid] governor cleared a paid fallback attempt'
        );
        reservation = verdict.reservation;
      }

      // Structured-output dispatch decision (items 4 + 5):
      // - If responseFormat is requested and the provider/model supports it
      //   natively (see aiModelCapabilitiesService), pass it through.
      // - Otherwise, apply the prompt-injection fallback here, strip
      //   responseFormat from the downstream call, and flag the response for
      //   JSON repair after it returns. This keeps every provider in rotation.
      let dispatchPrompt = processedPrompt;
      let dispatchMessages = processedMessages;
      let dispatchResponseFormat = responseFormat;
      let needsJSONRepair = false;

      if (responseFormat) {
        const wantSchema = responseFormat.type === 'json_schema';
        const wantObject = responseFormat.type === 'json_object';
        const native = wantSchema
          ? aiModelCapabilitiesService.supportsJSONSchema(currentProvider, providerModel)
          : wantObject
          ? aiModelCapabilitiesService.supportsJSONMode(currentProvider, providerModel)
          : false;

        if (!native) {
          logger.debug(`[structured-output] ${currentProvider}/${providerModel} lacks native ${responseFormat.type}; applying prompt-injection fallback`);
          const wrapped = this.wrapMessagesForStructuredFallback(processedMessages, processedPrompt, responseFormat);
          dispatchMessages = wrapped.messages;
          dispatchPrompt = wrapped.prompt;
          dispatchResponseFormat = null;
          needsJSONRepair = true;
        }
      }

      // The last await before money can move was the governor's; a caller that
      // gave up while it read the ledger is not dispatched, and its
      // reservation goes back.
      if (signal?.aborted) {
        await releaseDailyBudget(takeReservation());
        throw callAbortedError();
      }

      try {
        const result = await this.callProvider(currentProvider, dispatchPrompt, {
          signal,
          maxTokens,
          temperature,
          model: providerModel,
          messages: dispatchMessages,
          responseFormat: dispatchResponseFormat,
          tools,
          toolChoice,
          topP,
          stop,
          seed,
          presencePenalty,
          frequencyPenalty
        });

        // An answer that arrived after the caller gave up (a provider that
        // ignored the abort, or answered in the same tick) is dropped whole:
        // no cache entry, no health, no sticky repin, no stats. Nobody is
        // reading it, and the post-call writes are each a claim that the call
        // *served* someone.
        if (signal?.aborted) {
          // The provider DID answer, so the money moved: the reservation is
          // reconciled to what it reported (or held at the estimate when it
          // reported nothing), not released.
          await settleDailyBudget(takeReservation(), result?.costUsd ?? null);
          throw callAbortedError();
        }

        if (needsJSONRepair && result?.content) {
          result.content = this.repairJSONContent(result.content);
        }

        // Cache only plain-text responses; structured/tool-call responses
        // bypassed the cache at lookup (see comment there). cacheKeyBase is
        // null for those.
        if (cacheKeyBase) {
          this.setCachedResponse(cacheKeyBase, {
            content: result.content,
            toolCalls: result.toolCalls || null,
            finishReason: result.finishReason || 'stop'
          });
        }
        // What the provider just told us about our own quota, straight off the
        // response. Debounced, fire-and-forget, never blocking the answer.
        this.recordObservedLimits(currentProvider, providerModel, result.headers);
        // `updateStats` returns what it booked, so the feature door can report
        // `provenance.costUsd` from the same figure the ledger holds rather
        // than pricing the call a second time. `undefined` when a test has
        // stubbed it out, which becomes a null cost — honestly unknown.
        const booked = await this.updateStats(
          currentProvider,
          result.inputTokens || 0,
          result.outputTokens || 0,
          providerModel,
          appId,
          featureId,
          result.costUsd ?? null,
          // A free-tier row, or a pin the free-tier catalog lists: a missing
          // price means $0 for these and "unknown" for everything else.
          { knownFree: !!(freeRow || attempt.knownFree) }
        );
        // Reconcile the reservation to what the ledger just booked. An unknown
        // or unreported cost keeps the whole estimate counted (`booked` is
        // undefined only when a test has stubbed `updateStats`).
        await settleDailyBudget(takeReservation(), booked?.costUsd ?? null);

        const trackingUserId = userId || 'session';
        // trackUsage RESOLVES with `{success:false, error}` rather than
        // throwing, so awaiting it without looking at the result meant a
        // failed quota write was completely silent — and the free-tier
        // ceiling this feeds is what stops the rotation overspending.
        const usageResult = await aiUsageService.trackUsage(currentProvider, providerModel, trackingUserId, {
          inputTokens: result.inputTokens || 0,
          outputTokens: result.outputTokens || 0,
          requests: 1
        });
        if (usageResult && usageResult.success === false) {
          logger.warn(
            { provider: currentProvider, model: providerModel, err: usageResult.error },
            '[AIService] free-tier usage was not recorded — quota accounting is behind for this model'
          );
        }

        // A free row that answers with no text at all (gpt-oss through the
        // Cloudflare and Ollama adapters, 2026-09-06) is as useless as a dead
        // one: cool it and move to the next candidate. A *paid* row that does
        // it is worse — we were billed for nothing — so it counts too. A pin
        // is exempt: the caller named that model, an empty completion with
        // `finish_reason: tool_calls` is a legitimate answer, and there is
        // nowhere else to go anyway.
        if ((freeRow || (attempt.paid && !attempt.pin)) && !String(result?.content ?? '').trim()) {
          if (freeRow) {
            this.markFreeTierFailure(currentProvider, providerModel, 'empty_content', freeRow.health);
          }
          throw new Error(`empty_content: ${currentProvider}/${providerModel} returned no text`);
        }

        // The row answered: clear its failure memory and stamp it proven.
        if (freeRow) {
          this.markFreeTierSuccess(currentProvider, providerModel);
        }

        // Remember the pick for the rest of this conversation, and file
        // whatever it replaced. Only when it *changed*: a sticky hit rewrites
        // nothing, so a long story is not one write per turn. Awaited, unlike
        // the health writes: the next turn may arrive before a fire-and-forget
        // upsert lands (the full suite showed exactly that race), and a repin
        // nobody can read is not sticky. recordStickyPick never rejects.
        if (route.sticky && route.mode === 'auto' && (!attempt.sticky || retiredSticky) && !(stickyBlipped && !retiredSticky)) {
          await this.recordStickyPick(route.sticky.key, {
            appId,
            conversationId,
            provider: currentProvider,
            modelId: providerModel,
            paid: !!attempt.paid,
            retired: retiredSticky
          });
        }

        reportInfo({
          provider: currentProvider,
          model: providerModel,
          cached: false,
          toolCalls: result.toolCalls || null,
          finishReason: result.finishReason || 'stop',
          // Which legacy field, row value or degradation produced this route.
          // Reported so a log line — and `provenance.hints` over HTTP — can
          // say *why* a request landed where it did without re-deriving it.
          hints: routeHints,
          costUsd: booked?.costUsd ?? null
        });
        return result.content;
      } catch (error) {
        // A failed call spent nothing we know of: hand the reservation back.
        // (One that was already settled — an empty paid answer, thrown after
        // it was booked — is gone from `reservation` and stays spent.)
        await releaseDailyBudget(takeReservation());

        // Our own cancellation is not the provider's failure: no rate-limit
        // mark, no cooling, no retirement, and no next attempt.
        if (isAbortFailure(error, signal)) {
          throw error?.code === 'aborted' ? error : callAbortedError();
        }
        lastError = error;

        if (error.message.includes('429') || error.message.includes('rate limit') || error.message.includes('quota')) {
          // For as long as the provider asked, not a flat minute.
          const retryAfter = this.retryAfterFrom(error);
          this.markRateLimited(currentProvider, retryAfter ?? 60);
          // Unconditional now. This used to be gated on `autoRotate`, which
          // was the only mode that read `isCooling` back — so with the
          // rotation walk gone the gate would have made the cooldown map
          // write-only. It still feeds `getServiceStats().rotation`, which is
          // what the status page shows, so the signal is worth keeping.
          this.rotationManager.markProviderCooling(currentProvider, (retryAfter ?? 60) * 1000);
        }

        // A free-tier row that fails *hard* — the model is gone, the slug was
        // recycled, the key is refused — is put to sleep so tomorrow's first
        // call does not spend the same three seconds proving it again. A 429,
        // a 5xx or a timeout is not hard and leaves the row's health alone;
        // markRateLimited above already owns that case.
        const classification = classifyFreeTierFailure(error);

        // A WITHDRAWN slug is not a cooldown case. 404/410/model_not_found
        // means the vendor took it away, and no amount of waiting brings it
        // back — so it stops being offered now instead of being retried every
        // cooldown forever. This runs outside the `freeRow` gate below on
        // purpose: a paid or pinned model has no free-tier row, and therefore
        // no other failure memory at all. Three retired OpenRouter slugs sat
        // in our catalog 404-ing all of 2026-09-15 while every pin to them
        // fell back silently.
        if (isRetirement(classification.code)) {
          this.retireModel(currentProvider, providerModel, classification.code);
        }

        if (freeRow) {
          if (classification.hard) {
            this.markFreeTierFailure(currentProvider, providerModel, classification.code, freeRow.health);
            // If the row that just died was this conversation's sticky pick,
            // carry it out so the successful re-pick can file it in
            // `previous` — which is how Phase 3's needs-attention list knows
            // the GM changed model rather than leaving you to notice.
            if (attempt.sticky) {
              retiredSticky = { provider: currentProvider, modelId: providerModel, reason: classification.code };
            }
          } else if (attempt.sticky) {
            stickyBlipped = true;
          }
        }

        logger.warn({ err: error }, `Provider ${currentProvider} failed`);
      }
    }

    throw lastError || new Error('All AI providers failed');
  }

  /**
   * `callAI`, plus the metadata of *this* call: `{ content, info }`, where
   * `info` is `{ provider, model, cached, toolCalls, finishReason, hints,
   * costUsd }` — the object every front door used to read off the shared
   * `lastProviderInfo` after its await, and got the wrong call's copy whenever
   * two requests overlapped. `info` is `{}` only when something stood in for
   * `callAI` and reported nothing (a test stub).
   */
  async callAIWithInfo(prompt, config = {}) {
    let info = null;
    const content = await this.callAI(prompt, { ...config, onInfo: (i) => { info = i; } });
    return { content, info: info || {} };
  }

  /*
   * `callAISmart` was deleted here in Phase 2 (2026-09-07).
   *
   * It was the front of a SECOND routing stack — aiRouterService picked a
   * "family" out of families.json, aiBalancerService scored providers out of
   * Redis, aiHealthJobService swept cooldowns every 60 s while mutating a
   * local copy of the map, so it logged "✓ Cleared cooldown" forever without
   * clearing anything. Phase 0 deleted that stack and left this 57-line shim
   * because `POST /api/ai/conversation/message` read its `{success, content,
   * routing}` shape on both branches and three test files pinned it (Q46).
   *
   * Phase 2 has one front door, so the shim has no reason to exist: the route
   * calls `callAI` directly and builds `routing` from the call's own metadata
   * (`callAIWithInfo` — it read the shared `lastProviderInfo` until that field
   * was removed on 2026-11-06). The Q46 rule it
   * carried — a provider's own words never reach the caller — moved with it
   * and is enforced by the route's `resolveFailure` catch, which is where the
   * other three front doors have always enforced it.
   */

  /**
   * Call one specific AI provider.
   *
   * Signature is fixed by its callers (`aiCatalogDiscovery`'s probe, the
   * OpenAI-compat surface, every feature through `callAI`). The result gained
   * two *additive* fields in Phase 1: `headers`, the raw response headers, so
   * `recordObservedLimits` can learn the quota; and `costUsd` on OpenRouter,
   * the provider's own dollar figure for the call. Nothing has to read either.
   */
  async callProvider(provider, prompt, config = {}) {
    const providerConfig = this.providers[provider];
    if (!providerConfig.apiKey) {
      throw new Error(`${provider} API key not configured`);
    }

    const {
      maxTokens = providerConfig.maxTokens,
      temperature = providerConfig.temperature,
      model = providerConfig.model,
      messages = null,
      responseFormat = null,
      tools = null,
      toolChoice = null,
      topP = null,
      stop = null,
      seed = null,
      presencePenalty = null,
      frequencyPenalty = null,
      signal = null,
      timeoutMs = undefined
    } = config;

    // Pass messages + structured-output + sampling params to every adapter.
    // Providers that don't support one ignore it — an unsupported sampling
    // knob is dropped at the adapter, by its descriptor's `dropSampling`,
    // never sent upstream to become a 400 and never silently swallowed at this
    // layer (F-09).
    const request = {
      prompt,
      maxTokens, temperature, model, messages, responseFormat, tools, toolChoice,
      topP, stop, seed, presencePenalty, frequencyPenalty,
      ...(signal ? { signal } : {}),
      ...(timeoutMs ? { timeoutMs } : {})
    };

    // Until Phase 2 this was a ten-case switch over ten `call<Provider>`
    // methods — about 600 lines, five of them the same OpenAI-compatible
    // request with a different base URL, and a `default:` that threw
    // `Unknown provider` for any roster id whose case someone forgot (cohere
    // spent months in exactly that state: a fully configured connection, a
    // working `callCohere`, and no `case 'cohere'` to reach it). The registry
    // reads the shape off the provider's descriptor, so a missing adapter is
    // now a missing *row*, which the roster test catches.
    return await callAdapter(provider, providerConfig, request);
  }

  /**
   * The ten `call<Provider>` methods that used to sit here — callCloudflare,
   * callOllama, callLLMGateway, callGroq, callGemini, callTogether, callCohere,
   * callOpenRouter, callCerebras, and the `geminiContentsFrom` translator they
   * shared — moved to `services/ai/adapters/` in Phase 2 of
   * DOCS/AIGEEK_ELEVATION_PLAN.md. About 600 lines became five files, because
   * five of them were one OpenAI-compatible request with a different base URL
   * and a different bearer token.
   *
   * Every incident note went with its code, not into a changelog:
   *
   *   F-02  the tool-loop translation (`geminiContentsFrom`) and the
   *         synthesized tool-call ids            → adapters/gemini.js
   *   F-04  which adapters really forward `tools` → the `forwardsTools`
   *         descriptor, honoured in openaiCompatible.js and gemini.js, and
   *         deliberately absent from cohere.js and ollama.js
   *   F-09  the five sampling knobs, in each provider's own spelling
   *                                              → openAISamplingFields /
   *                                                stopSequencesFrom /
   *                                                `dropSampling`
   *   F-23  the provider's raw body never reaching a caller → AdapterError
   *   R130 / 2026-09-07 Ask outage  Cloudflare in chat mode with the bare
   *         json_schema and no `stop`            → adapters/cloudflare.js
   *
   * `callProvider` above is the only door, and it keeps its
   * `(provider, prompt, config)` signature and its result shape — the probe
   * (`aiCatalogDiscovery.probeRow`), the OpenAI-compat surface and `callAI`
   * all depend on both.
   */

  /**
   * Parse JSON response from AI
   */
  parseJSONResponse(responseText) {
    try {
      // Extract JSON from response (handle markdown formatting)
      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        throw new Error('No JSON found in response');
      }

      return JSON.parse(jsonMatch[0]);
    } catch (error) {
      logger.error({ err: error }, 'Failed to parse AI response');
      throw new Error('Invalid AI response format');
    }
  }

  /**
   * Find the routing row for a resolved app id.
   *
   * Two lookups, in this order:
   *   1. the exact normalized id — what every row written from now on uses;
   *   2. a case-insensitive match on the id or any `id:feature` spelling —
   *      the legacy rows (`fitnessGeek`, `fitnessGeek:mealPlan`) an admin
   *      configured before routing was keyed by credential.
   *
   * Without (2), collapsing `fitnessGeek` to `fitnessgeek` would silently
   * un-route an app that has been pinned to a specific model for months.
   * Migrating those rows is an admin decision, not a side effect of a deploy.
   *
   * @param {string} appId  normalized app id
   * @returns {Promise<object|null>}
   */
  async findAppConfig(appId) {
    if (!appId) return null;

    const exact = await AIAppConfig.findOne({ appName: appId, enabled: true });
    if (exact) return exact;

    const escaped = appId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return AIAppConfig.findOne({
      appName: new RegExp(`^${escaped}(:|$)`, 'i'),
      enabled: true
    });
  }

  /**
   * What one call cost, in dollars.
   *
   * Three sources, in order of how much we trust them:
   *
   *   1. **The response.** OpenRouter reports `usage.cost` in dollars, exact,
   *      per call. When the adapter hands one back it is used verbatim — no
   *      price table, no arithmetic, no drift when the vendor reprices.
   *   2. **`AIPricing`.** Dollars per 1,000,000 tokens, per model, written by
   *      the catalog job from the provider's own listing. Cached for ten
   *      minutes so a busy minute is not a Mongo query per call.
   *   3. **Zero.** Which is the truth for every free row, and the honest
   *      answer for a provider whose price we have never been told.
   *
   * The `costPer1kTokens` table this replaced was one blended rate per
   * provider in a *different unit* from AIPricing — see the note on
   * `this.providers`.
   */
  async resolveCostUsd(provider, modelId, inputTokens, outputTokens, reported = null, { knownFree = false } = {}) {
    if (reported != null && Number.isFinite(Number(reported))) return Number(reported);
    // 3., revised 2026-11-06: zero is the truth for a row the free-tier
    // catalog lists, and `null` — unknown — for anything else. Booking an
    // unpriced call as $0 made it indistinguishable from a free one, on the
    // ledger, on the status page and in `provenance.costUsd`.
    const unknown = knownFree ? 0 : null;
    if (!modelId) return unknown;

    const key = this.freeTierKey(provider, modelId);
    const now = Date.now();
    let price = this.pricingCache.get(key);
    if (!price || now - price.at > 10 * 60 * 1000) {
      try {
        const row = await AIPricing.findOne({ provider, modelId }).lean();
        price = { at: now, pricing: trustedPricing(row) };
        this.pricingCache.set(key, price);
      } catch (error) {
        // Not cached: a failed read is not a fact about the model.
        logger.warn({ err: error, provider, modelId }, '[AIService] price lookup failed — cost booked as unknown');
        return unknown;
      }
    }
    if (!price.pricing) return unknown;

    // AIPricing stores dollars per 1,000,000 tokens (priceUnit: per_1m_tokens).
    const cost = (inputTokens / 1e6) * price.pricing.inputPrice + (outputTokens / 1e6) * price.pricing.outputPrice;
    return Number.isFinite(cost) ? cost : unknown;
  }

  /**
   * Book one call against the daily ledger: one upsert `$inc` per call, keyed
   * (UTC day, provider, app, feature). Free rows book zero cost and still book
   * the call, so "free" is a number rather than an absence.
   *
   * Fire-and-forget for callers: the ledger feeds Phase 2's governor and
   * Phase 3's "dollars left", and neither is worth making a user wait for. The
   * promise is returned anyway — never rejecting — so a test can await the
   * write instead of guessing how many ticks it takes.
   */
  recordSpend(provider, appId, featureId, costUsd, now = new Date()) {
    const key = { day: spendDay(now), provider, app: appId || 'unknown', feature: featureId || '' };
    // An unknown cost books the call and counts it in `costUnknown`, never as
    // $0 — "free" and "we were not told" are different facts (2026-11-06).
    const known = costUsd !== null && costUsd !== undefined && Number.isFinite(Number(costUsd));
    const inc = known
      ? { $inc: { calls: 1, costUsd: Number(costUsd) } }
      : { $inc: { calls: 1, costUnknown: 1 } };
    return AISpend.updateOne(key, inc, { upsert: true })
      // Two calls in the same millisecond both find no document and both try
      // to insert one; the unique index refuses the loser with E11000. The
      // document exists by then, so the retry is a plain `$inc` and cannot
      // race again. Without this, a burst silently loses calls from the
      // ledger, which is the one collection that has to add up.
      .catch((err) => {
        if (err?.code !== 11000) throw err;
        return AISpend.updateOne(key, inc);
      })
      .catch((err) => {
        logger.debug({ err, ...key }, '[AIService] failed to book spend');
      })
      .then(() => key);
  }

  /**
   * Update usage statistics.
   *
   * `appName` is the resolved app id and `feature` an optional slice of it.
   * Both are grouped here rather than being separate apps: the breakdown used
   * to show `fitnessGeek`, `fitnessgeek` and `fitnessGeek:mealPlan` as three
   * unrelated consumers, which made "what does fitnessgeek cost" unanswerable.
   * Now there is one app row with a `features` map inside it. The map is
   * additive — existing readers of `appUsage[app].calls` are unaffected.
   *
   * `reportedCostUsd` is the provider's own figure where it gave one
   * (OpenRouter). Everything else is priced from `AIPricing`.
   *
   * What is gone from here (Phase 1, 2026-09-07): a per-call `AIFreeTier`
   * lookup followed by `AIUsage.findOne({ date: new Date().toDateString() })`
   * — a Date field compared to a string, so it never matched and the branch it
   * guarded never ran — which decided whether to charge the blended
   * `costPer1kTokens` rate. Cost is resolved once now, from the response or
   * from the price table, and a call is "free" when it cost nothing.
   */
    async updateStats(provider, inputTokens, outputTokens, modelId = null, appName = 'unknown', feature = null, reportedCostUsd = null, { knownFree = false } = {}) {
    const totalTokens = inputTokens + outputTokens;
    const resolvedCost = await this.resolveCostUsd(provider, modelId, inputTokens, outputTokens, reportedCostUsd, { knownFree });
    // `null` is an unknown cost: booked as such on the ledger, counted as a
    // paid call here (unknown is never free), and summed as 0 only in the
    // in-process session totals, which have no way to say "unknown".
    const costUnknown = resolvedCost === null;
    const actualCost = costUnknown ? 0 : resolvedCost;
    const isFreeUsage = !costUnknown && actualCost === 0;

    this.sessionStats.totalCalls++;
    this.sessionStats.totalTokens += totalTokens;
    this.sessionStats.totalCost += actualCost;

    logger.debug(`Updated session stats: calls=${this.sessionStats.totalCalls}, tokens=${this.sessionStats.totalTokens}, cost=${this.sessionStats.totalCost}`);

        if (!this.sessionStats.providerUsage[provider]) {
      this.sessionStats.providerUsage[provider] = {
        calls: 0,
        tokens: 0,
        cost: 0,
        freeCalls: 0,
        paidCalls: 0,
        appUsage: {}
      };
    }

    this.sessionStats.providerUsage[provider].calls++;
    this.sessionStats.providerUsage[provider].tokens += totalTokens;
    this.sessionStats.providerUsage[provider].cost += actualCost;

    logger.debug(`Updated provider stats for ${provider}: calls=${this.sessionStats.providerUsage[provider].calls}, tokens=${this.sessionStats.providerUsage[provider].tokens}, cost=${this.sessionStats.providerUsage[provider].cost}`);

    // Track app usage, grouped by the resolved app id.
    const appId = AIAppConfig.normalizeAppName(appName) || 'unknown';
    const featureId = typeof feature === 'string' && feature.trim()
      ? feature.trim().toLowerCase()
      : null;

    if (!this.sessionStats.providerUsage[provider].appUsage[appId]) {
      this.sessionStats.providerUsage[provider].appUsage[appId] = {
        calls: 0,
        tokens: 0,
        cost: 0,
        freeCalls: 0,
        paidCalls: 0,
        features: {}
      };
    }

    const appStats = this.sessionStats.providerUsage[provider].appUsage[appId];
    // Rows recorded before features existed have no map; give them one rather
    // than letting the first featured call throw.
    if (!appStats.features) appStats.features = {};

    appStats.calls++;
    appStats.tokens += totalTokens;
    appStats.cost += actualCost;

    let featureStats = null;
    if (featureId) {
      if (!appStats.features[featureId]) {
        appStats.features[featureId] = {
          calls: 0,
          tokens: 0,
          cost: 0,
          freeCalls: 0,
          paidCalls: 0
        };
      }
      featureStats = appStats.features[featureId];
      featureStats.calls++;
      featureStats.tokens += totalTokens;
      featureStats.cost += actualCost;
    }

    logger.debug(`Updated app stats for ${provider}/${appId}${featureId ? `:${featureId}` : ''}: calls=${appStats.calls}, tokens=${appStats.tokens}, cost=${appStats.cost}`);

    if (isFreeUsage) {
      this.sessionStats.providerUsage[provider].freeCalls =
        (this.sessionStats.providerUsage[provider].freeCalls || 0) + 1;
      appStats.freeCalls++;
      if (featureStats) featureStats.freeCalls++;
    } else {
      this.sessionStats.providerUsage[provider].paidCalls =
        (this.sessionStats.providerUsage[provider].paidCalls || 0) + 1;
      appStats.paidCalls++;
      if (featureStats) featureStats.paidCalls++;
    }

    // sessionStats above is in-process and dies with the container. The ledger
    // is the part that survives a deploy, and the only place a month of
    // spending can be read from.
    this.recordSpend(provider, appId, featureId, resolvedCost);

    return { costUsd: resolvedCost, totalTokens, isFreeUsage, costUnknown };
  }

  /**
   * Get session statistics
   */
  getSessionStats() {
    logger.debug({ stats: this.sessionStats }, 'Getting session stats');
    return {
      ...this.sessionStats,
      averageCostPerCall: this.sessionStats.totalCalls > 0 ? this.sessionStats.totalCost / this.sessionStats.totalCalls : 0
    };
  }

  /**
   * Reset session statistics
   */
  resetSessionStats() {
    this.sessionStats = {
      totalCalls: 0,
      totalTokens: 0,
      totalCost: 0,
      providerUsage: {}
    };
  }

  /**
   * Set the current provider
   */
  setProvider(provider) {
    if (this.providers[provider]) {
      this.currentProvider = provider;
      return true;
    }
    return false;
  }

  /**
   * Enable/disable smart summarization
   */
  setSummarizationEnabled(enabled) {
    this.summarizationEnabled = enabled;
    logger.info(`📊 Smart summarization ${enabled ? 'enabled' : 'disabled'}`);
  }

  /**
   * Set summarization threshold
   */
  setSummarizationThreshold(tokens) {
    this.summarizationThreshold = tokens;
    logger.info(`📊 Summarization threshold set to ${tokens} tokens`);
  }

  /**
   * Get comprehensive service stats
   */
  getServiceStats() {
    return {
      session: this.getSessionStats(),
      cache: this.getCacheStats(),
      summarization: {
        enabled: this.summarizationEnabled,
        threshold: this.summarizationThreshold,
        modelLoaded: this.summarizer !== null
      },
      providers: {
        current: this.currentProvider,
        available: this.getAvailableProviders(),
        // Only what a provider actually told us: which ones are inside their
        // own retry-after, and until when. The declared RPM/TPM columns that
        // used to be here were the static table, and it was wrong — per-row
        // ceilings now live on `AIFreeTier.freeLimits`, observed.
        rateLimited: Object.entries(this.rateLimits)
          .filter(([, limits]) => limits.rateLimitedUntil && Date.now() < limits.rateLimitedUntil)
          .map(([provider, limits]) => ({ provider, until: new Date(limits.rateLimitedUntil).toISOString() })),
        rotation: this.rotationManager.getState()
      }
    };
  }

  /**
   * Simple chat interface - sends a prompt and returns the response text
   */
  async chat(prompt, config = {}) {
    return this.callAI(prompt, config);
  }

  async chatWithHistory(messages, config = {}) {
    // Extract the last user message as the prompt for routing
    const lastUser = [...messages].reverse().find(m => m.role === 'user');
    const prompt = lastUser?.content || '';
    return this.callAI(prompt, { ...config, messages });
  }

  /**
   * Get available providers
   */
  getAvailableProviders() {
    return Object.keys(this.providers).filter(provider =>
      this.providers[provider].apiKey &&
      this.providers[provider].apiKey.length > 10 &&
      // `GET /api/ai/providers` used to filter on key length alone, while
      // `GET /api/ai/capabilities` filtered the same map on `.enabled` — so a
      // provider an admin had switched off still appeared in StoryGeek's
      // settings picker, and picking it failed at call time.
      this.providers[provider].enabled !== false
    );
  }
}

export default new AIService();
