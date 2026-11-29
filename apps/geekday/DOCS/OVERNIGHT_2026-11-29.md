# GeekDay overnight pass, 2026-11-29

GeekDay is the day planner: one page per day with that day's TodoGeek tasks beside a handwriting page
(NoteGeek), designed for a portrait pen tablet and also used on a phone and docked on a desk. Chef checks
his day's tasks in TodoGeek, GeekDay and StartGeek, and TodoGeek changed today (undated tasks, one
priority flag, repeats in plain words). So the main problem was GeekDay speaking a different language from
TodoGeek about the same list: "Overdue" where TodoGeek says "late", "High" / "Medium priority" / "Low
priority" where TodoGeek has one "important" flag, and "Repeats" where TodoGeek now says "every Monday". On
the phone, the date in the header was cut to "Thursda…", and the task list got 42% of the screen, which
showed two tasks; the rest was the pen page.

Screenshots used: `tools/mobile-harness/out/final1/geekday/` (2026-11-26, the newest set with GeekDay in it).

## Units

### 1. One flag: "Important", never Medium or Low
- **Now:** a row with priority 1 (or the old `!` kind) says "Important"; nothing else says a priority.
  Important tasks sort first and all others are equal (they used to sort high, medium, low, none). The add
  box and the circle-to-task confirm step say "Important" for `!high` or a leading `!`; `!medium` and `!low`
  are read out of the words and set nothing; a leading `?` stays in the words. Same rules as TodoGeek's add
  box (`apps/todogeek/frontend/src/utils/parseTaskInput.js`).
- **Replaced:** "High" on rows, "High priority" / "Medium priority" / "Low priority" in the preview, the
  three-level sort.
- **Why:** TodoGeek has had one flag since today. Stored priorities 2 and 3 are untouched and read fine.
- **No longer reachable:** creating a priority-2 or -3 task from GeekDay (TodoGeek cannot either).

### 2. Repeats in plain words
- **Now:** typing "water plants every monday" on a day page previews "Mon, Nov 30 · every Monday" and
  creates a weekly repeat on Mondays; a repeating row with its rule says "every Friday", "every day", etc.
  An occurrence row without its rule still says "Repeats". New `lib/repeats.js` (TodoGeek's words, restated:
  one app cannot import another's source).
- **Replaced:** the bare word "Repeats".
- **Why:** the shared grammar learned plain-word repeats tonight; the preview is the only place you can check
  what it understood before the task exists.

### 3. "Late", not "Overdue"; undated tasks are ordinary to-dos on today only
- **Now:** the day page's first section is "Late"; the docked clock face says "Late"; the week's "Not
  scheduled" cell, when empty, says "Nothing late, and nothing waiting for a day." A task with no date is in
  today's "To do" with no date or late colouring, and is not shown on any other day (past or future). That
  rule already held in code; it is now tested.
- **Why:** TodoGeek says "N late" since today; the same list should use the same word in all three apps.

### 4. Phone header: the whole date
- **Now:** on a phone the buttons share the top line with the "TODAY" marker, and the date has the full width
  under them ("Thursday November 26", 28px). On another day the Yesterday/Tomorrow marker is hidden on the
  phone (the Today button takes that room and says the same). Tablet and desktop look as before.
- **Replaced:** "Thursda…" beside five buttons.

### 5. Phone: the list gets the larger share
- **Now:** below 600px the task list is 60% of the height and the pen page 40% (was 42/58), so a normal day's
  list is visible without scrolling inside a small box. Tablet side-by-side and the docked view untouched.
- **Why:** on the phone Chef looks at the day's tasks; writing is the tablet's job.

## Looked at and left alone
- **Two ways to add (typed box, circle-to-task):** both are spec requirements and do different jobs (keyboard
  vs pen). Kept.
- **Capture still stamps the day on screen.** TodoGeek's add box now saves undated tasks, but a task captured
  on a day page is for that day (assignment, and spec req 3).
- **The week's "Not scheduled" cell** still lists undated tasks (W3: "so they can be given a day"), while the
  day page shows them on today. Not changed: the cell is the planning place; see the question below.
- **More menu** (Open in NoteGeek, Open TodoGeek, Light/Dark paper, Sign out): short and all used. Kept.
- **Ink toolbar and the Page menu** (paper, templates, "Use for new days"): decisions Chef made on
  2026-11-20/21. Kept.
- **The hint "Try “call vet fri 2pm”"** under the empty add box: it is the only place the grammar is taught.
  Kept.
- **Docked layout:** not changed beyond the one word.

## Questions for Chef
- Undated tasks show on today's page but sit in the week's "Not scheduled" cell, not in today's cell. Should
  the week put them in today's cell, like the day page does?
- Should a task typed on TODAY's page follow TodoGeek and be saved with no date (so it never goes late), while
  a task typed on another day's page keeps that day? Left as "stamp the day" tonight, as instructed.
- Is the pen page useful on the phone at all, or should the phone show only the list (with the page one tap
  away)?
