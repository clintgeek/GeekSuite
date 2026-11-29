# StartGeek overnight pass, 2026-11-29

StartGeek is the new-tab console: a clock and the weather, one command box
that searches the web, files a task (`>`) or a note (`<`) and searches or asks
the suite (`?`, `??`), the Tasks panel beside Fitness and Reading, and the app
dock. The 2026-09-03 console redesign stands (Photo backdrop, one module row,
no Flock module); this pass iterated on it. What was in the way: TodoGeek
changed today and StartGeek still filed a dateless task as today, still offered
medium and low priority, and turned "every 2 weeks" into plain weekly when an
Ask draft was involved. The help card was two columns of grammar he no longer
uses (`~blocked`, `$^note`) and was cut off on a phone. Ordinary tasks had the
same red dot as late ones. A today's event was drawn twice. The settings sheet
had three names.

Screens looked at: `tools/mobile-harness/out/final1/startgeek/` (the newest
StartGeek set, 2026-11-26, phone only: 01, 04, 07, 12). There were no desktop
shots in it; desktop was reasoned from the code.

## Units

### 1. Capture works like TodoGeek's add box
- **Now:** `> buy stamps` files a task with **no date** (it sits on Today until
  it is done, in TodoGeek, GeekDay and here) and the toast says
  "Added, no date". `> - …`, `> @ …` and a repeat still get today. One flag:
  `!high` or a leading `!` is important (the toast says "important");
  `!medium`, `!low`, and an Ask draft's priority 2 or 3, are read and send
  nothing. "every 2 weeks" / "every weekday" typed here keep their interval
  and days, through the Ask draft and through its Edit round trip (the typed
  phrase goes back into the box word for word). The toast also says the
  repeat ("every 2 weeks").
- **Replaced:** today's date stamped on every dateless task; three priority
  levels passed through; `buildRecurrenceRule(frequencyFromRecurrenceRule(…))`
  and `(weekly)` rebuilt from the bare frequency.
- **No longer reachable:** sending priority 2 or 3 from StartGeek (TodoGeek
  shows neither).
- Files: `src/lib/capture.js` (`settleFields`, `readTaskLine`, `repeatWords`,
  `taskVariables` with `undated: true`, `draftFields`, `describeCapture`),
  `src/lib/captureDraft.js` (chips, `draftToSyntax`, `typedTokens`),
  `src/components/CommandBox.jsx`, tests in `src/lib/capture.test.js`.

### 2. Tasks panel: each task once, one flag, calm dots
- **Now:** a today's event shows once (the gateway lists it in both `events`
  and `due`; the panel drew both and counted it twice). A task with no date is
  under Today with no date words, and nothing calls it overdue. The dot is red
  only when late, the accent when important, sky for an event, plain otherwise.
  An important task carries a small accent `!` (and "important" for a screen
  reader) instead of the words `!high`.
- **Replaced:** every ordinary task (signifier `*`, the grammar's default) had
  the late red dot; `?`, `#` and priority 2 had colours of their own.
- Files: `src/lib/taskGroups.js` + `.test.js` (new), `src/components/ModuleGrid.jsx`,
  `src/components/TaskRow.jsx`; harness fixture gets an undated task and the
  event in both lists.

### 3. Help card: short, current, scrolls on a phone
- **Now:** one column: the four marks, then "In a task" with TodoGeek's
  grammar as its own help says it (no date, dates, `#tag`, `!high`,
  `every monday`, `(private)`, `^note`, `@`), one line on Ask drafts, and the
  keys (desktop only). The overlay scrolls, so the whole card is reachable at
  390x660; colours are the console's tokens and Close is a 44px target.
- **Replaced:** two columns, `~blocked`, `$^note`, "priority (high · medium ·
  low)", `(daily)` only, two paragraphs about the AI, and a `text-white/35`
  footer. The card had no harness scene, so it had never been audited.
- **No longer in the help (still parsed):** `~blocked`, `$^note`.
- File: `src/components/HelpModal.jsx`.

### 4. One name for Settings, fewer words in it
- **Now:** the rail button, the sheet title and the dialog are all "Settings"
  (they were "Blocks and backdrop", "Modules" and "Modules and backdrop"; the
  2026-11 UX review flagged it). The opening paragraph is gone ("Kept in this
  browser only" sits above Reset); Ask has one short paragraph instead of two;
  the calendar and backdrop notes are one line each; "click for details" says
  "the week behind one tap".
- Files: `src/components/SettingsSheet.jsx`, `src/config/modules.js`,
  `src/App.jsx` (button label, desktop key hint `,  settings`).

### 5. Phone hero gives up a little air
- **Now:** under 640px the hero's top padding is 20px (was 40), the clock to
  weather gap 16px (was 24), and the module row 16px below the box (was 24),
  so the Tasks panel starts about 40px higher on the first screen.
- File: `src/index.css`.

## Evaluated and left alone
- **The weather block on a phone** is still big (temperature, city, a two-line
  stat row). It is the redesign's hero; shrinking it further is a design call.
- **Fitness and Reading modules** stay: both were chosen in the redesign and
  switch off in Settings.
- **Calendar** (off until an ICS link is added) stays; it is hidden by default
  and costs nothing.
- **Five web engines on Tab** stay; on a phone the engine chip is already hidden.
- **The "N blocked" foot** shows only when a task is blocked; harmless.
- **The gateway's Ask draft prompt** (`graphql/glance/askService.js`) still
  tells the model about medium and low. Not changed: a prompt change needs a
  real-model run, and the client now maps 2 and 3 to nothing.
- **`?` (question) kind**: still parsed as the grammar reads it (TodoGeek now
  keeps a leading `?` in the words). StartGeek's own `?` prefix means suite
  search anyway.

## Questions for the owner
- Fitness and Reading on the start page: still looked at, or would Tasks alone
  (full width) be calmer?
- The desktop key-hint row under the clock (`/ focus · Tab engine · Esc close
  · , settings`): keep, or let the help card carry it?
- Should the weather stat line drop humidity and wind on a phone (they are in
  the Details modal)?
