# TodoGeek: overnight pass, 2026-11-29

TodoGeek is the suite's daily to-do list: type a line, Enter, it is on the list; tick it and it is crossed
off. It had already been reviewed and partly reworked the same day (`UX_REVIEW_2026-11-29.md`, "One list,
one flag"). What was still in the way was the half of the app the owner said he would use "if they weren't
so complicated to figure out": **repeats** could only be made while typing, with `(daily)`-style brackets,
and nothing on a row said a task repeated; **reminders** worked but were invisible (per device, off until
found in the account menu, and nothing said whether a row would buzz). Smaller frictions: a passed time
turned bold red, a tag filter followed you to Done and Search, Upcoming gave a phone 40% of its width for
a day number and had no way to add, tags were typed from memory, the move sheet was stock Material, and the
add box spent 110px on a Private button.

Nothing here touches data, migrations, auth, the generated service worker or the PWA config. The gateway
changes are additive (no schema change). Built and tested locally, not deployed.

## Units (commit in this order)

### 1. Shared grammar: plain-word repeats (`packages/task-grammar`)
- **What a person sees:** in the add box (and in StartGeek, GeekDay and NoteGeek, which use the same
  parser) `every day`, `every weekday`, `every monday` (any weekday, plural too), `every week`,
  `every 2 weeks`, `every other week`, `every month`, `every 3 months`, `every 3 days` make a repeat,
  optionally with a time (`take meds every day 9pm`). "every monday" starts on the next Monday (today on a
  Monday); "every weekday" typed at the weekend starts on Monday.
- **Rules:** like a plain-word date, only as the first or last words, never mid-sentence ("tickets for
  every friday show" stays words) and never the whole task. "notes for every team" stays words. The
  bracket forms are unchanged and win if both are typed.
- **Under it:** `buildRecurrenceRule(freq, start, { interval, byDay })` (old calls give the same string);
  new `reanchorRecurrenceRule` (moves DTSTART, keeps INTERVAL/BYDAY) now used by `toCreateInput`, which
  used to rebuild the rule from its frequency alone; new `recurrenceParts`, `WEEKDAYS_BYDAY`.
- **Changed parse:** only lines containing those phrases. `water plants every monday` was plain words
  and is now a weekly repeat (the one existing TodoGeek test that pinned the old reading was updated).

### 2. Gateway: weekday repeats and the 9am fix (`graphql/todogeek/services`)
- **BYDAY is the local weekday** for a timed, zoned series (`expandableRule` in `taskService.js`, used by
  the list expansion, `firstOccurrenceOf`, `splitSeriesAt` and the reminder sweep). Without it "every
  weekday at 9pm" in Chicago fired Sunday to Thursday. Rules without BYDAY expand exactly as before.
- **Clearing the time "for every one" makes a series cleanly date-only** (`shiftSeries`): DTSTART, the
  master's date, exdates, the late floor and override keys are rounded to the day's UTC midnight, so a
  series written in summer does not land a day early; `hasDueTime: false`, reminder stamps cleared. This
  is the path `REMINDERS.md` said was never checked; it now has an end-to-end test.
- New test file `todogeekRepeatRules.test.js` (12 tests).

### 3. Repeats, made obvious (TodoGeek UI)
- **Every task's editor has a Repeats menu** under the date: Never · Every day · Weekdays (Mon–Fri) ·
  Every week on <its weekday> · Every month on the <its date> · Every few days… / weeks… (which shows a
  "Days apart" / "Weeks apart" number). No RRULE text anywhere (`utils/repeats.js`). A task with no date
  given a repeat starts today (the Date field fills in); Weekdays on a weekend task moves it to Monday.
  On a repeating task, changing the repeat saves for every one with a single Save and a line that says
  so; "Never" leaves the task on the day shown, not on its first day. An occurrence that has its own row
  (moved or edited alone) shows no menu. A rule written some other way shows "Its own pattern (kept)".
- **A grey ↻ beside the date** of any repeating row (after the words when there is no date to show),
  named for screen readers ("Repeats every weekday").
- **Ticking a repeat says what happens next:** "Done. Next: Mon 30 Nov", with Undo.
- **The add box** underlines the repeat, says it in the grey line ("Monday 23 November · every Monday")
  and in the screen-reader sentence; the help sheet leads with `every day  every monday`.
- A change to a repeat or to every one re-reads the list (the rows are the series' expansion).
- Replaced: the Repeats select that only a task already repeating had (Never/Daily/Weekly/Monthly).

### 4. Reminders you can see
- **A bell beside a row's time** when THIS device has reminders on (open, timed, not late).
- **One offer, once per device:** the first time a task is added with a time (add box) or given one
  (editor) while this device has reminders off, a line offers "Turn on reminders for this phone"
  (tablet/computer on those) with "Not now". Either answer is remembered in localStorage (guarded) and it
  never comes back. Never offered when the browser cannot push or notifications were blocked. The rule
  stays "a task with a time reminds"; no per-task switch was added.
- **Done and Tomorrow on the notification** (`public/push-sw.js`, Android; iOS shows the plain one).
  They do NOT write from the service worker: a write needs the CSRF header read from `document.cookie`
  and, on some devices, the token in localStorage, neither of which a worker can reach, and a worker
  cannot refresh an expired session. So a button opens `/today?task=<id>&act=done|tomorrow` and the app
  does it with its own session and the usual Undo (`hooks/useNotificationAction.js`); a plain tap opens
  that task's editor. The address is cleaned so a reload does not repeat it.
- **"Remove time"** next to "Remove date" in the editor. On an old repeat stored at 9am (before
  2026-11-28) this plus "Save every one" is the fix the person can apply; with unit 2 it is now correct.
- Shared state without Apollo: `hooks/reminderStatus.js` (the hook publishes; rows and the offer read).

### 5. A passed time is grey (review §6)
"2pm · passed" is in the same grey as any time. Red is for late and important. Nothing removed.

### 6. The tag filter belongs to Today and Upcoming (review §8)
Done and Search show no tag chips and clear a filter left on from Today, so it can no longer silently
hide rows there. Search with `#work` is the filter there. Upcoming keeps its chips. **No longer
reachable:** filtering Done by a pinned chip (use Search `#tag`, which lists finished tasks too).

### 7. Upcoming: a day line on a phone, and an add box (review §10, §11)
- Phone: each day is a heading line ("Tomorrow · Mon 30 Nov", "Thu 3 Dec") above full-width rows. The
  big numerals stay on tablet and desktop.
- The add box is on Upcoming too (docked on a phone and portrait tablet, at the top on a desktop). A
  line with no date has none (it goes on Today, and the toast says "Added for today"); "friday" puts it
  here. The dock moved from `TodayPage` to `components/pen/AddDock.jsx` (no behaviour change on Today).

### 8. Your tags in the editor (review §12)
Under the Tags field, the pinned tags then the most used (eight at most, minus those already on the
task) as small chips; a tap adds `#tag`.

### 9. The move sheet on ruled paper (review §13)
Quick dates are lines of ink on hairlines; "Another day" is a grey label above a date on a line, with
Move beside it; "No date" is a quiet underlined word. It also reads the task's own date flag now (a
known gap in `CONTEXT.md`).

### 10. The Private button leaves the add box (review §2) — reverses plan item 3.17
The eye-slash "Private" tick box beside the line is gone (about 110px of a phone's add box, all day).
`(private)` typed still works, is underlined and says "private" in the grey line; the editor's Private
tick box stays; the help sheet still lists `(private)`. **This reverses a deliberate earlier placement**,
so it is its own unit: reverting it brings the button back.

## Evaluated and left alone
- The add box's behaviour, Undo for everything, the three swipes, Done by day, private masking, the
  editor's "Save this one / Save every one", no settings page, tablet rail and two panes: the review's
  "leave alone" list, and nothing tonight argued otherwise.
- §14 offline outbox: skipped as instructed.
- A per-task "Remind me" switch (the plan's idea): not built, as decided.
- `?`, `$^note`, `~blocked` in the shared grammar: StartGeek still depends on them; untouched.

## Questions only you can answer
1. The reminder offer says "for this phone". Would you rather it never appear and reminders stay where
   they are (account menu)? It shows once per device at most.
2. Should Done keep pinned-chip filtering? It went with §8; Search `#tag` covers it.
3. Upcoming's add box defaults to no date. Would you rather a line typed there with no date land on
   tomorrow?
4. The notification's Done opens the app to tick the task (with Undo) rather than ticking silently in the
   background. Background ticking would need a separate, worker-safe auth path on the gateway; worth it?
5. "Every few days/weeks" is behind one menu entry each. Do you use intervals at all, or should the
   menu be the five plain choices only?
