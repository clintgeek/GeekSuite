/**
 * gamegeek/library.js — "what should I play next?" (DOCS/WHAT_NEXT_SPEC.md).
 *
 * The shape is BookGeek's `library.js` moved onto the catalog vectors:
 * the candidate set is COMPUTED from the taste model (apps/gamegeek/DOCS/
 * TASTE_MODEL.md): the caller's Playing games first — installed and ready —
 * then owned games on Backlog or no shelf. A local shortlist of at most 20 is
 * built from up to five loved seeds by `catalogSemantic.shortlistFromSeeds`,
 * Playing's share first, and ONE model call — through
 * `services/aiFeatureRunner.js` as `{ app: 'gamegeek', feature: 'whatnext' }` —
 * only ranks and explains what it is handed. Candidates travel as short
 * labels ("c1"…"c20"), mapped back after the call; `salvagePicks` keeps the
 * picks it can map and drops the rest — an answer with no salvageable pick
 * settles on the deterministic fallback, which is the shortlist's own order
 * with a "because you loved X" reason — so an off, capped or unreachable
 * model still answers.
 *
 * Unlike BookGeek, the model MAY use outside knowledge about games
 * (WHAT_NEXT_SPEC §2): how they play, how long they run, their reputation.
 * So the payload sends no descriptions — titles, genres, tags, year,
 * hours-to-beat, whether it is on Playing, and which loved game each
 * candidate resembles; plus the games the caller rated 1–3★ as what to steer
 * away from, each with what that rating means in the taste model. Reviews,
 * notes, sessions and GamePlayer data of anyone else's never leave the box.
 *
 * Hours played are not a signal (TASTE_MODEL.md: "Nothing here uses them")
 * and neither is `lastPlayedAt` — it comes from Playnite's activity tracking,
 * which the owner has off — so neither is read here.
 *
 * No vectors or no seeds yet → the pre-vector answer: Playing games, then the
 * most recently added Backlog/unshelved ones, sent to the same model.
 *
 * ## Opt-in
 *
 * `appPreferences.gamegeek.playAssistant`, default off — written by the
 * GameGeek settings switch through `PATCH /api/users/preferences/gamegeek`,
 * read lazily here the way `libraryAssistantEnabled` reads BookGeek's. Off
 * means the deterministic fallback with `provenance.reason = 'disabled'`
 * and no model call; the server-side check is the one that counts.
 */

import logger from '../../lib/logger.js';
import { runAIFeature } from '../../services/aiFeatureRunner.js';
import { Game } from './models/game.js';
import { GamePlayer } from './models/gamePlayer.js';
import { catalogVectors, shortlistFromSeeds, moodQueryVector } from '../catalog/catalogSemantic.js';
import { salvagePicks, shortId } from '../catalog/salvagePicks.js';

export const GAME_APP = 'gamegeek';
export const GAME_FEATURE = 'whatnext';
export const GAME_DAILY_CAP = 20;

export const MAX_PICKS = 10;
export const MAX_WHY_CHARS = 160;
/** Live calls run 3–6 s; the default 6 s cut a mood call on the wire. */
export const WHAT_NEXT_TIMEOUT_MS = 12000;
/** Mood text in a fallback `why` is capped, like every other borrowed phrase. */
export const MAX_MOOD_WHY_CHARS = 40;
export const SHORTLIST_SIZE = 20;
export const SEED_COUNT = 5;
/**
 * Playing's share of the shortlist. Playing comes first (TASTE_MODEL: "draws
 * from Playing first"), but never fills the whole list: the rest stays open
 * to Backlog so a mood that no installed game fits still has somewhere to go.
 */
export const PLAYING_SHORTLIST = 10;
/** Low-rated games sent as "steer away from" — the strongest verdicts first. */
export const MAX_AVOID = 5;
/** The pre-vector path still only sends this many candidates to the model. */
export const PRE_VECTOR_CANDIDATES = 20;

/**
 * What a low rating means to a recommender (TASTE_MODEL.md, Ratings). The
 * model gets these words, not just a number, because 3★ and 2★ are not
 * "a bit worse than 4★".
 */
export const LOW_RATING_MEANING = {
  3: 'well made, but not their type of game: steer away from its type (genres, tags), not its craft',
  2: 'hooked them although they disliked it: avoid games that hook without satisfying',
  1: 'hated it: avoid its type and its closest neighbours',
};

/** A shelf a "what should I play?" candidate may be on, besides Playing. */
const isBacklogShelf = (shelf) => shelf == null || shelf === 'backlog';

// ---------------------------------------------------------------------------
// The computed halves
// ---------------------------------------------------------------------------

/**
 * The taste seeds, chosen from the caller's GamePlayer rows: favourite or
 * rated 4–5★ (TASTE_MODEL.md), favourite first, then rating; up to five.
 * Hours and `lastPlayedAt` are not read (see the header). Only gameIds with a
 * vector in the scope count — `vectorIds` is filtered against BEFORE taking,
 * so a missing vector never wastes a slot.
 *
 * Pure over rows; the DB read is `whatNextSeeds`.
 */
export function pickGameSeeds(rows, vectorIds) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => vectorIds.has(String(r.gameId)))
    .filter((r) => r.favorite || (r.rating ?? 0) >= 4)
    .sort(
      (a, b) =>
        Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) ||
        (b.rating ?? -1) - (a.rating ?? -1),
    )
    .slice(0, SEED_COUNT)
    .map((row) => ({ id: String(row.gameId), why: 'loved', row }));
}

/**
 * The games to steer away from: the caller's 1–3★ ratings, lowest first,
 * up to `MAX_AVOID`. Pure over rows.
 */
export function pickAvoidRows(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r.rating != null && r.rating > 0 && r.rating <= 3)
    .sort((a, b) => a.rating - b.rating)
    .slice(0, MAX_AVOID);
}

/**
 * The candidate pools (TASTE_MODEL.md): owned household games, split into
 *
 *   playing — the caller's Playing shelf: installed and ready tonight;
 *   backlog — the caller's Backlog shelf, or no shelf / no row at all.
 *
 * Finished, On hold (a soft abandon), Abandoned, Wishlist and custom shelves
 * are never candidates, nor is a game the caller rated 1–3★ (a verdict
 * against it). `excludeIds` drops seeds. Hours play no part. Ids only.
 */
export async function candidatePools({ userId, householdId, excludeIds = new Set() }) {
  const [mine, owned] = await Promise.all([
    GamePlayer.find({ userId, householdId }, { gameId: 1, shelf: 1, rating: 1 }).lean(),
    Game.find({ householdId, owned: true }, { _id: 1 }).lean(),
  ]);
  const myRow = new Map(mine.map((r) => [String(r.gameId), r]));
  const playing = [];
  const backlog = [];
  for (const g of owned) {
    const id = String(g._id);
    if (excludeIds.has(id)) continue;
    const row = myRow.get(id);
    if (!row) {
      backlog.push(id);
      continue;
    }
    if (row.rating != null && row.rating > 0 && row.rating <= 3) continue;
    if (row.shelf === 'playing') playing.push(id);
    else if (isBacklogShelf(row.shelf)) backlog.push(id);
  }
  return { playing, backlog };
}

/**
 * Owned household games the caller hasn't started — `gamesLike`'s candidate
 * set (D21): the Backlog pool of `candidatePools`.
 */
export async function unplayedGameIds({ userId, householdId, excludeIds = new Set() }) {
  return (await candidatePools({ userId, householdId, excludeIds })).backlog;
}

/**
 * The caller's seeds (restricted to indexed games) and the low-rated games to
 * steer away from (any game, indexed or not — only titles and genres travel).
 */
export async function whatNextSeeds({ userId, householdId }) {
  const [rows, vecs] = await Promise.all([
    GamePlayer.find({ userId, householdId }, { gameId: 1, favorite: 1, rating: 1 }).lean(),
    catalogVectors('game', householdId),
  ]);
  return {
    seeds: pickGameSeeds(rows, new Set(vecs.map((v) => v.itemId))),
    avoid: pickAvoidRows(rows),
  };
}

// ---------------------------------------------------------------------------
// gameWhatNext
// ---------------------------------------------------------------------------

const GAME_WHAT_NEXT_SCHEMA = {
  name: 'GameWhatNext',
  description: 'A ranked short list of candidate game ids with a one-line reason each.',
  schema: {
    type: 'object',
    properties: {
      picks: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            gameId: { type: 'string' },
            why: { type: 'string' },
          },
          required: ['gameId', 'why'],
          additionalProperties: false,
        },
      },
    },
    required: ['picks'],
    additionalProperties: false,
  },
};

export const GAME_WHAT_NEXT_SYSTEM_PROMPT = `You help one person choose what to play next from games they already own.

You are given JSON with:
- "seeds": up to five games from their library that say what they like —
  each a favourite or rated 4 or 5 stars, with the rating they gave it.
- "avoid": games they rated 1 to 3 stars, each with "meaning" — what that
  rating says about them. Use these to steer AWAY from a type of game; they
  are never candidates.
- "candidates": games they own and could play. Each has a short
  "id" label like "c3" (NOT a database id — copy it exactly), "title",
  "genres", "tags", "year", "hoursToBeat", "modes", "playing" and "because" —
  the title of the seed this candidate most resembles, or null when the
  candidate came from the mood rather than a seed. "playing": true means the
  game is installed and ready tonight; false means owned but not started.
- "limit": how many picks to return.
- "mood": an optional short phrase for what they feel like right now
  ("short", "co-op", "chill"). Absent when they gave none.

Rules, in order of importance:
1. Return at most "limit" picks, each a DISTINCT "gameId" copied verbatim
   from a candidate's "id" — a short label like "c3". Never invent an id.
   Never return an id that is not in "candidates". Fewer picks is fine;
   wrong ids are not.
2. Order them best first. Prefer "playing": true candidates — they are
   ready tonight — and use the others when the playing ones fit poorly or
   run out.
3. "why" is ONE short sentence, at most 90 characters, addressed to them.
4. You MAY use what you know about these games — how they play, how long
   they run, their reputation. Mention a seed in "why" only when the
   resemblance is real and specific; otherwise say what makes the game
   itself a good pick. Never claim a likeness you would not stand behind.
5. When "mood" is given it outranks the seeds and "playing": every pick
   should fit it, and "why" should say how. For length-related moods ("short", "quick",
   "long") use "hoursToBeat" when known and what you know of the game when
   it is null.
6. Prefer variety across the picks — five versions of the same game is not
   a library's worth of options.
7. Avoid candidates that resemble the "avoid" games in the way their
   "meaning" describes.`;

/** The trimmed snapshot the model sees (X6). No descriptions, ever. */
export function gameWhatNextContext({ seedDocs, avoidDocs = [], candidateDocs, becauseById, playingIds, mood, limit }) {
  return {
    limit,
    mood: mood || null,
    seeds: seedDocs.map(({ doc, why, row }) => ({
      title: doc?.title || 'Untitled',
      genres: doc?.genres || [],
      rating: row?.rating ?? null,
      why,
    })),
    avoid: avoidDocs.map(({ doc, row }) => ({
      title: doc?.title || 'Untitled',
      genres: doc?.genres || [],
      rating: row.rating,
      meaning: LOW_RATING_MEANING[Math.min(3, Math.max(1, Math.round(row.rating)))],
    })),
    candidates: candidateDocs.map((doc, index) => ({
      id: shortId(index),
      title: doc.title || 'Untitled',
      genres: doc.genres || [],
      tags: [...new Set([...(doc.tags || []), ...(doc.autoTags || [])])].slice(0, 5),
      year: doc.releaseDate ? new Date(doc.releaseDate).getUTCFullYear() : null,
      hoursToBeat: doc.timeToBeat?.main ?? null,
      modes: doc.modes || [],
      playing: Boolean(playingIds?.has(String(doc._id))),
      because: becauseById?.get(String(doc._id)) ?? null,
    })),
  };
}

/** The deterministic answer: the shortlist's own order, with its reasons. */
export function fallbackGamePicks(shortlist, seedMetaById, limit, preVector, mood) {
  return shortlist.slice(0, limit).map((entry) => {
    let why;
    if (entry.mood && mood) {
      why = `Fits your mood: "${ String(mood).slice(0, MAX_MOOD_WHY_CHARS) }".`;
    } else if (!preVector && entry.because) {
      const seed = seedMetaById.get(entry.because);
      why = `Because you loved ${ seed?.title ?? 'it' }.`;
    } else if (entry.playing) {
      why = 'Installed and ready to play.';
    } else {
      why = 'One of the most recent additions to your library.';
    }
    return { gameId: entry.id, why };
  });
}

function normalizeGamePicks(picks, limit, byId) {
  return (Array.isArray(picks) ? picks : [])
    .slice(0, limit)
    .map((pick) => {
      const gameId = String(pick.gameId);
      return {
        gameId,
        game: byId.get(gameId) || null,
        why: typeof pick.why === 'string' ? pick.why.trim().slice(0, MAX_WHY_CHARS) : null,
      };
    })
    .filter((pick) => pick.game);
}

function disabledProvenance(reason) {
  return {
    source: 'fallback',
    reason,
    model: null,
    provider: null,
    cached: false,
    callsToday: 0,
    cap: GAME_DAILY_CAP,
  };
}

/**
 * @param {object} opts
 * @param {string} opts.userId
 * @param {string} opts.householdId
 * @param {string} [opts.mood]     an optional steering phrase (X4)
 * @param {number} opts.limit
 * @param {boolean} opts.enabled   the caller's opt-in switch
 */
export async function gameWhatNext({ userId, householdId, mood, limit, enabled }) {
  const { seeds, avoid } = await whatNextSeeds({ userId, householdId });
  const seedIds = seeds.map((s) => s.id);
  const pools = await candidatePools({ userId, householdId, excludeIds: new Set(seedIds) });
  const playingIds = new Set(pools.playing);

  // The shortlist, when the vectors can give one: X3 round-robin over the
  // seeds, steered by the mood's vector — run over Playing first (up to its
  // share), then over Backlog for the rest. No vectors or no seeds → the
  // pre-vector answer: Playing, then the newest Backlog games.
  const moodVec = await moodQueryVector(mood, logger);
  let shortlist = [];
  if (seedIds.length) {
    const playingList = pools.playing.length
      ? await shortlistFromSeeds({
          kind: 'game', scope: householdId, seedIds, candidateIds: pools.playing, moodVec, size: PLAYING_SHORTLIST,
        })
      : [];
    const backlogList = pools.backlog.length
      ? await shortlistFromSeeds({
          kind: 'game', scope: householdId, seedIds, candidateIds: pools.backlog, moodVec, size: SHORTLIST_SIZE - playingList.length,
        })
      : [];
    shortlist = [...playingList, ...backlogList];
  }

  let orderedIds;
  let becauseById;
  if (shortlist.length) {
    orderedIds = shortlist.map((s) => s.id);
    becauseById = new Map(shortlist.map((s) => [s.id, s.because]));
  } else {
    const newestFirst = (ids, n) =>
      Game.find({ _id: { $in: ids }, householdId }, { _id: 1, createdAt: 1 })
        .sort({ createdAt: -1, _id: -1 })
        .limit(n)
        .lean();
    const playing = await newestFirst(pools.playing, PLAYING_SHORTLIST);
    const backlog = await newestFirst(pools.backlog, PRE_VECTOR_CANDIDATES - playing.length);
    orderedIds = [...playing, ...backlog].map((g) => String(g._id));
    becauseById = null;
  }

  const avoidIds = avoid.map((r) => String(r.gameId));
  const docIds = [...new Set([...orderedIds, ...seedIds, ...avoidIds])];
  const docs = docIds.length ? await Game.find({ _id: { $in: docIds }, householdId }).lean() : [];
  const byId = new Map(docs.map((g) => [String(g._id), g]));
  const candidateDocs = orderedIds.map((id) => byId.get(id)).filter(Boolean);
  const seedDocs = seeds
    .map((s) => ({ doc: byId.get(s.id), why: s.why, row: s.row }))
    .filter((s) => s.doc);
  const avoidDocs = avoid
    .map((row) => ({ doc: byId.get(String(row.gameId)), row }))
    .filter((a) => a.doc);

  const seedMetaById = new Map(seeds.map((s) => [s.id, { title: byId.get(s.id)?.title, why: s.why }]));

  // Translate `because` seed ids into seed titles for the payload.
  const becauseTitleById = becauseById
    ? new Map([...becauseById].map(([candId, seedId]) => [candId, seedMetaById.get(seedId)?.title ?? null]))
    : null;
  const preVector = !becauseById;

  const moodById = new Map(shortlist.map((s) => [s.id, s.mood === true]));
  const shortlistEntries = orderedIds.map((id) => ({
    id,
    because: becauseById?.get(id) ?? null,
    mood: moodById.get(id) ?? false,
    playing: playingIds.has(id),
  }));

  const fallback = () => ({
    picks: fallbackGamePicks(shortlistEntries, seedMetaById, limit, preVector, mood),
  });

  let result;
  if (!candidateDocs.length) {
    result = { data: { picks: [] }, provenance: disabledProvenance('no_candidates') };
  } else if (!enabled) {
    result = { data: fallback(), provenance: disabledProvenance('disabled') };
  } else {
    // The model sees "c1".."cN" labels, never the real ids (a miscopied
    // 24-hex id used to sink the whole paid answer — the salvage keeps what
    // maps and tops the rest up from the deterministic list).
    const shortToReal = new Map(candidateDocs.map((g, i) => [shortId(i), String(g._id)]));
    let salvaged = null;
    result = await runAIFeature({
      app: GAME_APP,
      feature: GAME_FEATURE,
      userId,
      system: GAME_WHAT_NEXT_SYSTEM_PROMPT,
      user: JSON.stringify(
        gameWhatNextContext({ seedDocs, avoidDocs, candidateDocs, becauseById: becauseTitleById, playingIds, mood, limit }),
      ),
      schema: GAME_WHAT_NEXT_SCHEMA,
      validate: (data) => {
        salvaged = salvagePicks(data, shortToReal, 'gameId', limit);
        return salvaged.picks.length > 0;
      },
      fallback,
      maxTokens: 350,
      maxCallsPerDay: GAME_DAILY_CAP,
      timeoutMs: WHAT_NEXT_TIMEOUT_MS,
    });

    if (result.provenance.source === 'model') {
      const salv = salvaged ?? salvagePicks(result.data, shortToReal, 'gameId', limit);
      if (!salv.picks.length) {
        result = { data: fallback(), provenance: { ...result.provenance, source: 'fallback', reason: 'invalid' } };
      } else {
        const seen = new Set(salv.picks.map((p) => p.id));
        const topUps = fallback().picks.filter((p) => !seen.has(p.gameId)).slice(0, Math.max(0, limit - salv.picks.length));
        if (salv.stats.returned !== salv.stats.kept || topUps.length) {
          // Counts only — never ids or titles.
          logger.warn(
            { app: GAME_APP, feature: GAME_FEATURE, ...salv.stats, toppedUp: topUps.length },
            '[gamegeek] what-next answer salvaged',
          );
        }
        result = {
          ...result,
          data: { picks: [...salv.picks.map((p) => ({ gameId: p.id, why: p.why })), ...topUps] },
        };
      }
    }
  }

  const picks = normalizeGamePicks(result.data?.picks, limit, byId);
  logger.info(
    {
      metric: 'gamegeek.library.whatnext_shown',
      userId,
      picks: picks.length,
      candidates: candidateDocs.length,
      seeds: seedDocs.length,
      source: result.provenance.source,
      reason: result.provenance.reason,
    },
    '[gamegeek] what-next shelf served',
  );
  return { picks, provenance: result.provenance };
}

// ---------------------------------------------------------------------------
// The opt-in switch
// ---------------------------------------------------------------------------

/**
 * `appPreferences.gamegeek.playAssistant`, default false. The User model is
 * imported lazily for the same reason as BookGeek's: it opens its own
 * userGeek connection at module load, and paying for it only when someone
 * asks for suggestions keeps the import graph where it was.
 */
export async function playAssistantEnabled(userId) {
  if (!userId) return false;
  try {
    const [{ User }, { getAppPreferences }] = await Promise.all([
      import('../../models/user.js'),
      import('../../lib/appPreferences.js'),
    ]);
    const user = await User.findById(userId).select('appPreferences');
    if (!user) return false;
    return getAppPreferences(user, 'gamegeek').playAssistant === true;
  } catch (err) {
    logger.warn({ err, userId }, '[gamegeek] play-assistant preference read failed; treating as off');
    return false;
  }
}
