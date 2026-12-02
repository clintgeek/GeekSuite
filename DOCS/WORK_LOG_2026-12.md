# Work log — December 2026

Shipped work, newest first. Wanted work lives in `SUITE_TODO.md`.

## 2026-12-01 — StoryGeek: a game master that drives

`apps/storygeek/DOCS/CONTINUITY.md` ("Dice", "The game master"), `REVIEW_2026-12.md` §5c,
and a sample of play in `PLAYTEST_2026-12-01.md`.

- An author pass at setup writes a story bible, a character sheet and a hidden plan
  (truths with clues, fronts with clocks, a cast who want things).
- The engine rules and rolls BEFORE narration (d20 + trait against a difficulty, with
  success-at-a-cost), a deterministic director turns the outcome or two quiet turns into
  the game master's move, and the narrator is called once and told both.
- Turns are 120–180 words in a held voice; worn phrases are computed and banned.
- The engine tracks inventory and conditions. The plan is hidden from every response.
- The storygeek container is still stopped (Chef's call, 2026-12-01). The image is built;
  `docker compose up -d` in `apps/storygeek` starts it on the new code.

## 2026-12-01 — aiGeek: a conversation keeps its model through a bad turn

Second push of the night. A 429 on a story's model no longer hands the story to the
stand-in (`recordNeedSticky`, and `stickyBlipped` on the walk).

## 2026-12-01 — aiGeek: one ordering for both pickers

Found while testing free models as StoryGeek's narrator. Full account:
`AIGEEK_REQUEST_PATH_2026-12.md`.

- A call that names no `need` is ranked on measured quality (as `prose:balanced`) instead
  of provider priority. It used to get `groq/allam-2-7b`, golden-set 0.4.
- A conversation keeps its model when a `need` is named (sticky used to exist only without one).
- `prose` is measured: two narrations scored by code, run after the six golden questions.
  A row that fails sorts last for a `prose` need.
- `system` sent with `messages` on `/api/ai/feature` is no longer dropped.
- `cache: false` on the door; `maxTokens` is part of the cache key.
- Not done: collapsing the runner's attempt loop into `callAI` (§5 of the doc says why).
