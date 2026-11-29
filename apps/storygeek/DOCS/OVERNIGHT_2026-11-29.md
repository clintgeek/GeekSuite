# StoryGeek — overnight UI/UX pass, 2026-11-29

StoryGeek is a solo tabletop-style story game: you write what your character
does, an AI Game Master narrates, and a continuity engine keeps the world's
facts straight ("provenance canon", `CONTINUITY.md`). One player, on a phone and
a desktop. The two real jobs are **carry on my tale** and **start a new one**.
The app was already in good shape and has a strong identity (Candlelit Table).
What was in the way: there were two different ways to start a tale that behaved
differently; the list gave every tale the same weight, so "carry on" was not
the obvious first thing; on a phone the play screen spent about 176px (a
quarter of the screen) on chrome before the prose, with the tale's title in it
twice; the canon answer showed the engine's working (per-fact seals, "Canon",
"T7") above the fold of a scroll that already had a plain-language answer; and
a sidebar row linked to the page you were already on.

Screenshots used: `tools/mobile-harness/out/final1/storygeek/` (2026-11-26, the
newest phone/dark set) plus `out/cq-storygeek/storygeek/` for desktop.

## Units (commit in this order)

### 1. Begin a tale: one page, prompt first
**Now:** "Set the Scene" is one column. The first field is "How it begins".
Right under it: "Need a spark?" with *Roll for inspiration* and the four hooks
as compact buttons (a hook still fills in prompt, title and genre). Then an
optional title (blank is saved as "Untitled Story") and the genre. The
optional extra direction is behind "More for the Game Master". The error
message sits by the Begin button, where you are looking. Begin stays disabled
until there is a prompt.
**Replaced:** a two-column page where, on a phone, four large hook cards came
before the form; a required title; an always-open "Additional Details" field.
**Why:** the prompt is the job; everything else is optional help.
**No longer reachable:** nothing. The same fields are sent (the `description`
field is unchanged, only folded).

### 2. Your Tales: carry on first, one way to start
**Now:** the list opens with "Pick up where you left off": the most recently
played tale that is not finished, as a larger card with a filled, full-width
**Continue**. The rest sit under "Other tales". Each card says "41 turns ·
played yesterday" (local calendar days). Only a tale that is *not* simply under
way gets a tag ("Setting up", "Paused", "Finished"). **New Tale** (the phone FAB,
the desktop button, the empty state's "Begin your first tale") opens the Begin a
Tale page.
**Replaced:** a grid of equal cards each tagged "Active"/"Paused"…, a header
lede ("The table is set · 4 adventures are waiting"), a dice-roll count, and a
**New Tale dialog** that was a second, quieter copy of the create page.
**Why:** opening the app to carry on is now one obvious tap. The dialog
differed in two bad ways: it ignored the model pinned in Settings, and when
the narrator declined (`ai_unavailable`) it navigated to `/play/undefined`.
**No longer reachable:** the dialog (its job is the create page's). The dice-roll
count is no longer shown on the list (it is still in the record).

### 3. Phone play screen: one row of chrome, then the tale
**Now (below `md`):** the top bar shows the tale's name. Under it, one row: back
arrow, the scene strip (place · time, which opens Scene & Character), and the
three worded tools (Party, Journal, Export). Then the page.
**Replaced:** top bar "At the Table", then a second row with the title again and
"FANTASY · TURN 12 · DAY 3", then the scene/tools row.
**Why:** about 64px more prose on a 390×660 phone, and the title said once. The
day is still in the Scene sheet; genre is on the list. Desktop is unchanged
(the page prints the title and the genre/turn/day line large; the top bar keeps
"At the Table" there).
**No longer reachable on a phone:** the turn number (it is still on the list
card and on desktop).
**Mechanism:** `src/store/playTitleStore.js` (zustand, not persisted): StoryPlay
sets the title on load and clears it on leave; TopBar reads it only on a phone
on `/play/*`. The page keeps a visually hidden `h1` with the title.

### 4. Sidebar and titles
**Now:** the sidebar has the same three rows everywhere (Your Tales, Begin a
Tale, Recently deleted); "Your Tales" is lit while a tale is open. The create
page's top bar title is "Begin a Tale" (it said "New Adventure", a third name for
the same thing).
**Replaced:** a "This Tale" section with one row, "At the Table", shown only
while you were on that very page.
**No longer reachable:** nothing.

### 5. Canon scroll: the answer first, the record one tap away
**Now:** a `/recall` answer shows the plain summary and the short "who/where" line;
below it, **The record behind this (N)** opens the per-fact seals, what each
character knows, threads and the engine's footer. With no summary, the record
is the answer and shows open (no toggle). Seals read "Narrator · turn 3" (was
"T3"); the "Canon" overline and "· as recorded" are gone.
**Why:** the assignment's explicit allowance: continuity machinery leaking into
the reading surface as jargon. **Nothing about canon/continuity computation, the
prompts, model routing or what is sent changed**: this is `CanonCard.jsx` and
`WaxSeal.jsx` only. The Journal uses the same seal and now also says "turn 7".

## Evaluated and deliberately left alone
- **The reading surface itself**: ~38rem measure, 17px/19px Alegreya, line-height
  1.7, drop caps on scene openings, the page sheet. Already right for prose.
- **The composer and the "/" commands menu.** Commands are syntax, but the menu
  lists each with a sentence and only writes it into the box; `/back` already
  asks first. Nothing to take away without losing a real job.
- **Party / Journal / Export tools**: worded at 44px after the 2026-11-18 review;
  kept.
- **Settings ("AI Oracle")**: model routing is out of bounds, and it is already one
  select with Automatic as the default.
- **Recently deleted**, the delete confirm with Undo, the turn-in-progress
  states, Bookify/EPUB: recent, deliberate, and fine.
- **The Journal's per-fact seals**: smaller than the canon scroll's and part of
  "what your character knows"; left visible.
- **Desktop play layout** (two rails + page): fine at 1280+.

## Questions only the owner can answer
1. The **paused / abandoned** statuses exist in the schema and the PATCH route,
   but no screen sets them. Keep them (and add a way to set them), or let a tale
   simply be "under way" or "finished"?
2. **Dice-roll counts** were on every list card. Are they something you look at?
   (Hidden from the list tonight; trivially restored.)
3. Should opening the app go **straight into the last tale** (skipping the list)?
   Tonight it is one big tap from the list instead; going straight in felt too
   surprising to do unasked.
4. `/list-checkpoints`, `/char`, `/info` in the commands menu: used? They answer
   from the record; the Party panel and Journal cover most of it.
