# StoryGeek Continuity Architecture

*Written August 2026 — the code is the source of truth; this explains the shape.*

## The problem this solves

StoryGeek worked, but long campaigns drifted: facts got contradicted, NPCs
became omniscient or generic, unresolved threads evaporated, destroyed
locations healed themselves, and stakes inflated. Root cause analysis found
the model was playing with amnesia — the controller built a rich context and
then **discarded it**, sending the model only the last 3 events with
`currentSituation` hardcoded to `"Story continues..."` every turn. The
fact/thread schemas existed but nothing ever wrote to or read from them.

## The architecture

```
AUTHORITATIVE GAME STATE  (Story document: facts, threads, characters+knowledge, locations+state)
        ↓
CONTEXT BUILDER           (contextService.buildTurnContext — deliberate, budgeted package)
        ↓
AI GAME MASTER            (pinned model via aiGeek; ROLL protocol for engine dice)
        ↓
STATE EXTRACTION          (stateExtractionService — cheap aux model → proposed changes JSON)
        ↓
VALIDATION                (canonValidationService — deterministic invariants)
        ↓
COMMIT                    (stateCommitService — the only AI→canon write path)
```

The application owns truth. The model narrates.

### Canonical state (models/Story.js)

- **Established facts** — `storyState.establishedFacts[]`: stable `id`,
  `subjects` (entity names for relevance selection), `visibility`
  (public/secret), `turn`, and **`source` (provenance)**: `player` (the
  player asserted it), `narrator` (the GM's narration introduced it), or
  `setup` (opening-scene seed). Canon is a **timeline, not a set** — "what
  did we know, from whom, as of turn N" is answerable historically. Facts
  are never deleted; superseded facts are *retired* with a reason,
  preserving the audit trail.
- **Characters** — `status` (dead stays dead), `motivation`, `locationName`,
  and **`knowledge[]`**: the facts each character knows and *how they learned
  them* (witnessed / told / inference / initial). `isPlayer` marks the PC.
- **Locations** — `state` (intact/damaged/destroyed/altered) + `stateNotes`.
  Destroyed stays destroyed.
- **Threads** — typed open loops (quest/promise/debt/secret/hunt/consequence)
  with `openedTurn`/`updatedTurn`. Resolved stays resolved.
- **worldState.turnNumber** — the monotonic timeline spine.

### Context package (per turn)

Sections in priority order (lowest-value trimmed first under a ~24k-char
budget — the answer to long stories is better *selection*, not bigger dumps):

1. The narrator's contract, as a system turn (`NARRATOR_RULES`, ~3,000 chars: the outcome
   is given, agency, canon, people, length and voice, form) plus the story's voice.
   It replaced a 7,300-char rule sheet on 2026-12-01; turns are 120–180 words now.
2. Story header, current scene (location + canonical state), player sheet
3. **Present characters** — co-located + mentioned NPCs, each with
   personality, motivation, relationship to player, and their **KNOWS list**
   (rendered from knowledge links). The model is instructed the list is
   exhaustive: an NPC must never act on information not in it.
4. Active threads — always *all* of them (few and precious); threads
   untouched for 12+ turns are flagged `DORMANT — consider resurfacing`.
5. Canon alerts — contradictions caught last turn, rendered as gentle
   course-corrections.
6. Relevant established facts — scored by subject overlap with the scene and
   the player's input; capped.
7. Mysteries (questions only), latest summaries, recent story (last 5; the previous
   narration whole), phrases worn out in this story (`gameMasterService.bannedPhrases`),
   the player's action, and THIS TURN — the engine's outcome and move — last.

Budget ~16k chars; a typical turn is under 9k. The package is built BEFORE the player's
line joins `story.events`, so the last event is the previous narration.

### Validation invariants (deterministic — the engine knows, not the model)

- Dead characters stay dead (no move, no learn, no status change) unless the
  change is an explicit `isRevival`.
- Destroyed locations stay destroyed unless explicit `isRebuild`.
- Resolved/abandoned threads never reopen — follow-ups are new threads.
- Knowledge only flows through valid vectors: `witnessed` requires presence
  **and the fact being born that turn** (seeing aftermath later is
  `inference`); `told` requires a teller who actually knows the fact.
- New facts that contradict live facts (subject overlap + oppositional
  keywords) do **not** enter canon — they surface as next-turn CANON ALERTS.
- `auditStoryConsistency()` sweeps for dangling references (used after
  checkpoint restore and by tests).

### Canon queries (canonQueryService)

"What do we know about Jim's truck?" is a question to the **engine**, not an
action in the fiction. Routed to the creative GM it produces canon plus fresh
invention, and one turn later the invention has laundered itself into
"something we've always known" (observed in play — the GM even invented a
justification for how the player had "gleaned" details the GM itself made up
a turn earlier).

Canon queries — `/recall …`, `/canon …`, and conservatively auto-detected
questions ("what do we know about…", "remind me", "recap"; never in-fiction
actions like "I ask the guard what he knows") — bypass the GM entirely:

- **Deterministic retrieval** from canonical state: live facts by
  subject/keyword in timeline order with provenance, entity state cards,
  related threads. The payload IS the answer.
- **Zero-turn**: no event, no turn increment, no dice. Asking what you know
  doesn't advance the world.
- The optional aux-model summary runs under a report-only contract
  (attribute provenance, add nothing, admit gaps) with a deterministic
  fallback; the UI renders the whole thing as a provenance-badged CANON card
  (YOU / NARRATOR / OPENING · turn) with an explicit "anything not listed
  has not been established" footer.
  (Presentation, 2026-11-29: when the summary is present it reads first and
  the per-fact record — seals, who-knows-what, threads, the footer — folds
  behind one tap, "The record behind this (N)"; with no summary it shows
  open. Seals read "Narrator · turn 3", and the "Canon" overline is gone.
  Nothing about the payload changed. See DOCS/OVERNIGHT_2026-11-29.md.)

Anti-laundering on the write side: the extractor distinguishes durable facts
from vivid embellishment (sensory color is prose, not canon, unless the
player engages with it or it's plot-relevant), never restates an existing
fact reworded, and classifies each new fact's `origin` (player vs narrator).
The GM context tags facts with provenance (`[you, T3]` / `[narrator, T5]`)
and the GM contract forbids presenting just-invented details as things the
player already knew.

### Dice — changed 2026-12-01

Still deterministic, still the engine's: `diceService` rolls, never the model. What
changed is the ORDER. The model used to narrate first and ask for a roll with a `ROLL:`
line, and a second full narration call rewrote the draft around the result. Now the
engine decides before the narrator is called, and the narrator is called once:

1. **Ruling** (`gameMasterService.rule`) — one small structured call (`structured:fast`):
   is the outcome uncertain, which of the character's traits applies, how hard is it,
   what is at stake. Fail-soft: a keyword read of the action stands in.
2. **Check** (`diceService.check`) — d20 + trait (0–3) against a difficulty (easy 9,
   normal 12, hard 15, desperate 18). Five outcomes: critical (natural 20), success,
   **success at a cost** (within 6 under), failure, disaster (natural 1).
3. **Direction** (`directorService.direct`) — see "The game master" below.
4. **Narration** — told the outcome and the move in a THIS TURN section, last in the package.

The `ROLL:` protocol is gone from the narrator's rules. `generateStoryResponse` still
honours it for the single-string prompts that remain (setup questions, `/reset-scene`).

### The game master — added 2026-12-01

The continuity engine remembered what was true and had no idea what the story was. The
one story played on it, *The Reboot*, spent seventeen turns at a gas station
(`REVIEW_2026-12.md` §5a). Three things were added, and none of them touches canon's rules.

**The author pass** (`authorService`, once, at setup). From the player's prompt and their
answers, one call writes:

- the **bible** — premise, tone, a sample of the voice, setting, tech level, up to three
  world rules. The narrator reads it every turn; the sample is what holds the voice.
- the **sheet** — the player character's traits (the dice use them), gear with counts
  (the engine tracks them), a goal.
- the **plan**, hidden — *truths* (a mystery, its real answer, a ladder of three clues),
  *fronts* (a person or force with an agenda and four to six steps, the last being what
  happens if nobody stops it), a *cast* who each want something and may be hiding
  something, *situations*, and the player's own open questions as threads from turn one.

Fail-soft: a story no model will plan starts on a plan made of the player's own words.

**The director** (`directorService`, every turn, no model). It makes the game master's move:

- A failed roll is never "nothing happens": it picks a hard move (a front takes a step,
  the player is put in a spot, something is lost, someone arrives at the worst moment).
  A near miss succeeds at a cost. A clean success at searching turns up the next clue.
- Two turns with no move and it makes a soft one unasked: a cast member walks in wanting
  something, a front shows its next step, a clue surfaces, a dropped thread returns.
- Fronts are clocks. One step per `FRONT_COOLDOWN_TURNS` across all fronts; a full clock
  is the doom, which happens and leaves a consequence thread.

**Hidden state** — `story.gm` (`bible`, `plan`, `director`). The schema's `toJSON` drops
it, and drops it from checkpoints, so no response built from a story document can carry
the answers. A `.lean()` read must project it out itself (there is one, in
`storyTrashService`, and it selects fields). Checkpoints snapshot and restore it, so
clocks rewind with the story. The narrator is shown the mysteries' QUESTIONS and each
cast member's HIDING line, never a truth's answer or a front's agenda: a narrator shown
an answer says it.

**The sheet in play** — the scribe proposes `inventoryChanges` and `playerConditions`;
`stateCommitService.applyPlayerState` decides. A count never goes below zero, a new item
needs a positive count, a gun is not its ammunition. Nothing wrote `inventory` before this.

### Where things stand — added 2026-12-02

`sceneLedgerService`, stored at `story.gm.scene`. Four fixed slots:

| Slot | Holds | Changed by |
|---|---|---|
| `place` | exactly where the player's character is | replaced when the scribe gives one |
| `with` | who is physically at the player's side | names are added freely; a name is removed only when the same proposal says where that person went (a `people` entry), or they are dead |
| `people` | others, and where each is or was last seen | upsert by name; `where: "gone"` removes |
| `things` | vehicles and key objects: working condition, and where | upsert by name; untouched entries keep their state |

Why it exists: established facts reach the narrator by relevance to the player's
words. "I press on" matches nothing about fuel, so a truck recorded as out of fuel
drove, was switched off and idled within six turns, and the boy in the passenger seat
was "hiding behind" a stranger by turn 2 (`PLAYTEST_2026-12-01.md`). These slots are
not scored. They are shown every turn.

Who reads it:

- **The narrator** — `=== WHERE THINGS STAND ===`, directly above `PLAYER ACTION`.
  Rule 3 names it: a person is where it says, a thing does what its condition allows.
- **The referee** — the ruling call gets the ledger and `CARRYING` and returns
  `premise: ok | wrong` with a `correction`. A wrong premise is not rolled for, and
  the narrator's `THIS TURN` opens with the fact and an instruction to show it in the
  story (the key turns and nothing happens). Measured alone on twelve labelled
  actions: 11 right, no false alarms. When no referee model answers, the keyword
  stand-in rules and **nothing checks the premise**; `ruling.fallbackReason` says so.
- **The scribe** — sees the record before the turn and is told the record stands when
  the prose merely contradicts it.
- **Present characters** — anyone in `with` is in `CHARACTERS PRESENT`, whatever their
  location string says.

Setup: companions the author named go into `with` before the opening is written, and
the opening prompt names them. (An opening told only about the stranger put her in the
passenger seat and left the boy out; the scribe then recorded him as left behind.)

**Answers come from the plan.** `MYSTERIES` now lists, under each question, the clues
that have come out. When every clue to a truth has been given, the director's next
clue slot is a `reveal:<id>` move that hands the narrator the author's answer word for
word; from then on the question is shown as `ANSWERED`. Before this the narrator, asked
"who are you?", invented its own.

**Speech is not a canon query.** A line opening with a quotation mark, or asking what
"you" know, goes to the game master.

### Checkpoints (checkpointService)

Full state snapshots: events, worldState, characters (incl. knowledge),
locations, threads, facts, summaries, dice history, stats. Restore rewinds
all of it and runs the consistency audit. Pre-continuity checkpoints (missing
the new fields) restore what they captured.

### Model choice (aiService) — Phase 2, 2026-09-07

**StoryGeek does not pick models.** Every call goes to aiGeek's feature door,
`POST /api/ai/feature`, as one of two features:

- `gm` — narration. Carries `conversationId: <storyId>` and a 45s
  `timeoutMs`. aiGeek's routing row for `storygeek` is
  `sticky: per-conversation`, so its *sticky pick* keeps one story on one
  model for as long as that model is alive. That is what narrative
  consistency is bought with now.
- `aux` — state extraction, canon queries, summaries, bookify passes. Low
  temperature, never pinned.

The five env vars are gone: `STORYGEEK_GM_PROVIDER`, `STORYGEEK_GM_MODEL`,
`STORYGEEK_GM_FALLBACKS`, `STORYGEEK_AUX_PROVIDER`, `STORYGEEK_AUX_MODEL` —
along with `STORYGEEK_FREE_ONLY`, which is `allowPaid` on the routing row now.
So are `resolveGMModel`, `getFreeProviderModels`, `getDirectorModels` and
`recommendProviderModel`: the whole apparatus for asking "is this model free?"
over `ai:director` on every single turn. Chef's decision D4 — nobody types a
model id, consumer env vars included.

**The player's picker** (Settings) reads `GET /api/ai/models/alive` and offers
**Automatic** first. A chosen row becomes `provider` + `model` on that
player's turns — a *pin*. A pin aiGeek cannot honour degrades to the automatic
pick, the response's `provenance.hints` carries `pin_unavailable`, and the
turn lands with a one-line notice. Before this, a dead pin failed every turn
until an operator changed an env var.

**Which model answered** is observed, not predicted: it comes back in
`provenance` and surfaces as `modelUsed` on a turn, `payload.debug.gmModel`
under `debug: true`, and `modelUsed` on `GET /api/stories/test-ai`.

**A turn that cannot be served says why.** `ok: false` and aiGeek envelope
errors become an `AIUnavailableError` (`code: 'AI_UNAVAILABLE'`) carrying
aiGeek's own words plus its `reason` (`cap`, `unavailable`, `timeout`,
`empty`, `unparseable`, `paid_budget`), and the controller answers **200**
`{ type: 'ai_unavailable', reason, message }` — nothing was persisted, so the
player gets their words back. The string "Failed to generate story response",
which swallowed every cause this service ever had, is gone.

## Testing

- `npm test` — offline tests, no DB, no network, no AI (177 node + 124 jest on 2026-12-01):
  - `canonValidation.test.js` — every invariant, including same-turn chains.
  - `contextBuilder.test.js` — knowledge boundaries in the rendered prompt,
    presence selection, dormant flagging, canon alerts, token budget.
  - `campaign.test.js` — **a scripted 100-turn campaign** through the real
    pipeline with deliberate drift attacks: a resurrection attempt, a
    gate-repair contradiction, an NPC knowledge leak, a thread reopen — all
    must bounce; a secret told to one NPC at turn 4 verified unleaked at turn
    61; checkpoint at turn 20 restored at turn ~63 and play continued.
- `gameMaster.test.js` — 55 cases for the 2026-12-01 work: the check, the ruling and its
  fallback, the director's moves and clocks, the author's plan and its secrecy, the
  narrator's package, the sheet. Each was reverted and seen to fail.
- `scripts/playtest.js` — plays a story through the REAL pipeline with real inference and
  no database (the document is never saved), with the game master's side printed. `--auto N`
  puts a model in the player's chair. `scripts/gmGate.js` — the "will it play" gate across
  every alive free model. Neither is part of `npm test`.
- `scripts/liveCampaign.js` — env-gated live playtest against a running
  backend with real inference; plays a drift-hunting script, dumps canonical
  state, then runs an AI evaluator over transcript+canon as a lead-generator
  (canon stays authoritative). Not part of `npm test`; costs real calls.

## What deliberately did NOT change

Slash commands (`/checkpoint /back /char /info /end`), the frontend chat UI, the master prompt's player-agency and
no-moralizing rules (strengthened, not weakened), baseGeek/aiGeek as the only
inference path, and the free-tier-first cost posture. (Dice order and the setup flow
DID change on 2026-12-01 — see "Dice" and "The game master" above.)
