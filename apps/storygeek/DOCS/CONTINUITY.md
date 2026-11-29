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

1. GM system rules (agency, canon, knowledge boundaries, scale, dice protocol)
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
7. Recent events (last 6, clipped), latest summaries, dice result, player action.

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

### Dice

Unchanged and deterministic: `diceService` rolls, never the model. The model
requests at most one roll per turn via the `ROLL: d20 | situation=… | reason=…`
protocol; the engine rolls; a second GM call narrates the outcome **with the
pre-roll draft included** so narrative intent survives the round-trip.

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

- `npm test` — 36 offline tests, no DB, no network, no AI:
  - `canonValidation.test.js` — every invariant, including same-turn chains.
  - `contextBuilder.test.js` — knowledge boundaries in the rendered prompt,
    presence selection, dormant flagging, canon alerts, token budget.
  - `campaign.test.js` — **a scripted 100-turn campaign** through the real
    pipeline with deliberate drift attacks: a resurrection attempt, a
    gate-repair contradiction, an NPC knowledge leak, a thread reopen — all
    must bounce; a secret told to one NPC at turn 4 verified unleaked at turn
    61; checkpoint at turn 20 restored at turn ~63 and play continued.
- `scripts/liveCampaign.js` — env-gated live playtest against a running
  backend with real inference; plays a drift-hunting script, dumps canonical
  state, then runs an AI evaluator over transcript+canon as a lead-generator
  (canon stays authoritative). Not part of `npm test`; costs real calls.

## What deliberately did NOT change

Dice mechanics, slash commands (`/checkpoint /back /char /info /end`), the
setup flow, the frontend chat UI, the master prompt's player-agency and
no-moralizing rules (strengthened, not weakened), baseGeek/aiGeek as the only
inference path, and the free-tier-first cost posture.
