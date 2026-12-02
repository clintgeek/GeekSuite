# Work log — December 2026

Shipped work, newest first. Wanted work lives in `SUITE_TODO.md`.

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
