# aiGeek — what happens to a call (2026-12-01)

> **Status 2026-12-01 (night):** §3 and §4 steps 1, 2, 4 and 5 are built and pushed. Step 3
> (one attempt loop) was **not** done, on purpose — see §5. Findings came from a read of the
> request path prompted by StoryGeek's GM gate (`apps/storygeek/DOCS/REVIEW_2026-12.md` §5b).
> Related: `AIGEEK_SIMPLIFICATION.md` (is it too big?), `AIGEEK_CAPABILITY_ROUTING.md` (the
> `need:` design), `aigeek-library-improvements.md` (the curated portfolio proposal, which
> the prose check below is a small first step toward).

## 1. The finding

**aiGeek has two model pickers that do not know about each other, and which one a call
gets depends on whether the caller sent `need`.**

| | The walk (no `need`) | The resolver (`need:`) |
|---|---|---|
| Where | `aiService.selectFreeTierCandidates` + `planAutoAttempts` | `aiNeedResolver.rankNeed`, called from `aiFeatureRunner` |
| Ranks on | JSON fitness, then **provider priority**, then last success | golden-set quality + measured latency |
| Reads quality | no | yes |
| Sticky per conversation | yes | **no** — the pick becomes a pin, and a pin has no sticky |
| Retries | up to N rows inside `callAI` | up to 3 picks, looped in the runner, each a one-row `callAI` |
| Paid-first | `route.paidFirst` in `planAutoAttempts` | a separate `paidOnly` attempt in the runner |
| Paid fallback | yes, if `allowPaid` | no |

Consequences, all observed on 2026-12-01:

1. **A call without `need` gets the worst model.** The walk puts groq first and never reads
   quality, so it returns `groq/allam-2-7b` (golden set 0.4), the row the routing doc
   already calls out by name. StoryGeek's `gm` sends no need. In the gate that model leaked
   "As an AI…", rewrote the outcome and ignored the format.
2. **A caller cannot have both a good model and a consistent one.** `need` buys quality and
   loses sticky; no `need` keeps sticky and gets allam. The need cache lasts 60 seconds, so
   a story on `prose:balanced` can change narrator between turns. StoryGeek's "one story,
   one model" promise (CONTINUITY.md) holds only on the path that picks badly.
3. **`prose` is a label, not a measurement.** `rankNeed` says so itself: "task "prose" has
   no measured discriminator yet — not filtered". `prose:balanced` ranks by a golden set of
   six structured questions plus latency. Nothing stops it choosing `gemma-4` (prints its
   plan as the answer) or `mistral-small-3.1` (incoherent prose); both are `structured` rows.
   Same for `reasoning` and `code`.

## 2. Smaller things on the same path

- **`system` was dropped when `messages` was sent** (fixed, §3).
- **The response cache serves creative calls.** Key = every turn + provider + model +
  temperature; TTL 30 minutes; `maxTokens` is not in the key. Structured calls bypass it.
  A temperature-0.9 narration asked for twice returns the same text, and a caller that
  raises `maxTokens` after a truncation gets the truncated answer back.
- **StoryGeek's key lacked `ai:models`** though its docs said it had it; fixed by Chef
  2026-12-01. Nothing checks a key's permissions against what its app calls.
- **Four ways in.** `/feature`, `/conversation/message`, `/parse-json` and the
  OpenAI-compatible proxy each reach `callAIWithInfo` with their own argument assembly
  (`/test` goes straight to `callProvider`). Only `/feature` and in-process `runAIFeature`
  resolve a `need`.
- **`callAI` is 640 lines** and owns routing, pin degradation, paid gating, the cache,
  context summarising, the attempt loop, health marking, spend and sticky writes.

## 3. Fixed 2026-12-01

`aiFeatureRunner.runFeatureCore`: `system` sent with `messages` is prepended as the first
turn. Every adapter already joins system turns. Two tests in `aiFeatureRunner.test.js`;
the first goes red with the fix reverted. No current caller sends both, so no live
behaviour changes.

## 4. Proposal — one picker

The untangling that matters is small in concept: **make the walk and the resolver one
function**, so every call is ranked the same way and `need` only changes the weights.

1. **Default need.** A call with no `need` is treated as `prose:balanced` (or the routing
   row's `defaultNeed`). The walk's provider-priority ordering goes away. This alone stops
   allam being anyone's default.
2. **Sticky belongs to the conversation, not the path.** After ranking, if the routing row
   is `sticky: per-conversation` and the stored pick is still in the ranked list, it goes
   first. Works with or without `need`.
3. **One attempt loop.** The runner stops looping over picks; `callAI` receives a ranked
   list and walks it, with paid-first and paid-fallback in the one place.
4. **Measure prose.** A row earns `prose` by passing a prose check — the GM gate's three
   scenes are a ready-made one: obeys a length limit, keeps the stated outcome, no refusal,
   no plan-dump. Scored by code where possible (length, refusal, leaked notes), stored on
   the row beside `quality.byClass`. Until a row is measured it is not offered for `prose`.
5. **Cache opt-out.** `cache: false` on the door, and `maxTokens` in the key.

Order: 1 and 5 are small and independent. 2 and 3 are one change and touch the path every
caller uses — the full api suite and a day of watching provenance before trusting it.
4 can follow.

What this does not do: shrink the catalog machinery (`AIGEEK_SIMPLIFICATION.md` Stage 2).
That is a separate decision about whether the free tier earns its 16k lines; this one is
about the path being predictable whichever way that goes.

## 5. What was built, and what was not (2026-12-01)

Tests: `aiOnePicker.test.js` (32) and `aiOnePickerCallAI.test.js` (5, through the real
`callAI` against Mongo). Each behaviour below was reverted in turn and a test went red.

| Step | Built | Where |
|---|---|---|
| 1. Default need | A call with no `need` is ranked as `DEFAULT_NEED` (`prose:balanced`). The walk takes `rankNeed`'s order; rows it has no place for keep their old order at the back | `aiService.orderLiveForNeed`, `planAutoAttempts` |
| 2. Sticky with a need | A conversation's stored model goes first while it is live, ranked for the need and not just failed; the model that answers is recorded | `aiService.stickyNeedPick` / `recordNeedSticky`, `aiFeatureRunner` |
| 4. Measure prose | `PROSE_SET`: two narrations scored by code (length, prose-not-outline, second person, outcome kept; a refusal is zero). A second pass after a clean six; stored as `quality.byClass.prose`, outside the overall score. A row below `PROSE_FLOOR` (0.5) sorts last for a `prose` need | `aiGoldenSet.js`, `aiCatalogDiscovery.runProseSetFor`, `aiNeedResolver.rankNeed` |
| 5. Cache | `cache: false` on the door; `maxTokens` in the key | `aiRoutes.js`, `aiFeatureRunner`, `aiService.callAI` / `getCacheKey` |

Two departures from §4 as written:

- **The prose floor is a demotion, not "not offered".** The resolver's own rule is that
  `prose` never filters, alone or in a compound, and a `vision+prose` need has a pool of
  two. A failed row sorts below every other row; it is still there if nothing else is.
- **Step 3, one attempt loop, was not done.** The runner still loops over a need's picks
  and `callAI` still walks its own plan. Both now take one ordering, one failure-demotion
  and one sticky store, which is what made the two paths disagree. Moving the loop means
  rewriting the need path that sixteen test files pin — the per-attempt timeout rule ("a
  slow failure is not retried"), paid-first ahead of the picks, `requireNeed` for vision,
  the demotion bookkeeping — and each of those tests is an incident. That is not a change
  to make unattended on the night it is pushed. It is still worth doing, with Chef awake.

Things to know after the push:

- **Every app's default model changed**, not just StoryGeek's: anything that names no
  `need` (the OpenAI-compatible proxy, the conversation API, `/parse-json`, in-gateway
  features that name none) is now ranked on quality. Watch `provenance.model`.
- **Prose scores arrive slowly.** The golden sweep asks four rows a day. A row scored
  before the prose check existed now counts as unasked and goes to the front of the queue,
  so the alive free pool should be covered in about five days. Until a row is measured it
  ranks on its other scores, as before.
- **The need path still has no paid fallback** (paid-first, yes). Unchanged.
- ~~A transient failure moves a conversation's sticky model.~~ **Fixed the same night**,
  second push. The first StoryGeek playtest on the new code went gemini → qwen → cohere
  in ten turns, each 429 handing the story to whoever answered next. Now the stand-in is
  not recorded: a stored pick is replaced only when it is gone from the live rows ranked
  for the need (`recordNeedSticky`), or failed hard on the walk (`stickyBlipped`).
- **A 429 pauses the whole provider for 60 seconds, for every feature.** So an app's small
  structured call can take its own conversation's model away for a minute (StoryGeek's
  `ruling` did it to its `gm`, 2026-12-02; `apps/storygeek/DOCS/REVIEW_2026-12.md` §5c
  item 6). The sticky pick survives it now; the turn in between does not.
