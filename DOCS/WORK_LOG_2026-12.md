# Work log — December 2026

Shipped work, newest first. Wanted work lives in `SUITE_TODO.md`.

## 2026-12-02 — NoteGeek: circle to make a task

`apps/notegeek/DOCS/CONTEXT.md` §28. GeekDay's lasso, on a handwritten note. Client only.

- A lasso on the drawing toolbar ("Circle to make a task"). On a phone it is in More; on a
  tablet pane or wider it is on the bar (at the tablet's 800px the full bar loses its gaps
  to make room, and keeps every tool). Circle some writing, or tap one stroke.
- The circled ink is read on its own (never stored as the page's transcript) and shown
  beside the crop for correction. "Add to TodoGeek" makes one task, built the way Send
  tasks builds one: no date means today, a line saying which note it came from, a 1:1's
  person tag.
- One circle is one task, however many lines it was written across.
- The sketch remembers what went, so Send tasks does not offer the same line again as new.
- Not checked on a device: how the loop feels under the pen, and whether not being able to
  pan while the lasso is on gets in the way.

## 2026-12-02 — StoryGeek: where things stand (pushed 2026-12-02, 9f7bdcc1)

`apps/storygeek/DOCS/CONTINUITY.md` ("Where things stand"), `REVIEW_2026-12.md` §5d.
Built after Chef read the first playtest and found the boy changing hands and a dry truck
driving. Pushed to main; the storygeek container is still stopped, so nothing is running it.

- A scene ledger (`story.gm.scene`): where the player is, who is at their side, where
  everyone else is, and the condition of vehicles and key objects. Shown to the narrator
  every turn, not chosen by relevance.
- The referee checks the player's action against it. A wrong premise is not rolled for
  and the narrator is told to show the fact in the story.
- A companion leaves the player's side only when the scribe says where they went.
  Companions are named in the opening scene's prompt.
- A mystery's answer reaches the narrator in the author's words once every clue is out,
  and is then kept in front of it as established.
- Quoted speech is no longer mistaken for a canon query. Hooks lifted whole from the
  brief are no longer threads.
- `scripts/playtests/reboot-premise.json` plants false premises on purpose; the robot
  player now sees the last few exchanges, not one paragraph.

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
