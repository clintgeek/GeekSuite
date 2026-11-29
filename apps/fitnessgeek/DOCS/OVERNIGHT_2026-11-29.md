# FitnessGeek: overnight pass, 2026-11-29

FitnessGeek is where both of you log what you ate, see how much is left for the day, and keep weight, blood
pressure and medications. It was reworked three times on 2026-11-27/28 (one app, Daylight, two blind
reviews), so this pass looked for what was still in the way rather than redesigning anything. What was
left: a few numbers on Today that were shown when nothing had been measured (the app's known habit of
failing in the reassuring direction), the plan note pushing "What did you eat?" off the first phone
screen, and the Medications page, the one list that still had a pencil and a bin on every row and three
export buttons, one of which said nothing whether it worked or not.

Screenshots looked at: `tools/mobile-harness/out/r3full/fitnessgeek/` (2026-11-27 10:21, the last full run,
taken just before the last code commit; `out/cleanup/` has no FitnessGeek set).

## Unit 1: Today never shows a number nobody measured

What you see now:
- **"Days in a row"** says what it counts: "of opening the app". It is a login streak (it counts days the
  app was opened, not days anything was logged), and "12 days in a row" alone read as twelve days of
  logging. If the streak can't be read, the tile is not shown. It used to show **0 days**, which wiped
  the streak on screen during any blip.
- **Steps** belong to today. A PWA left open overnight, resumed in the morning with the watch read
  failing, used to keep last night's total as "8,421 of 8,000 today". Now a failed read keeps only
  today's own count, and a read that answers with no count shows no tile.
- **Protein, carbs and fat** are measured against the plan's targets or against none. When the plan
  gave no number (or could not be read) the rows showed made-up targets of 150 g / 250 g / 65 g with a
  percentage and a bar. Now a row with no target shows only what was eaten. A failed plan read keeps
  today's last good targets.

Nothing is lost.

## Unit 2: Today keeps "What did you eat?" on the first phone screen

When the calorie-plan note showed ("Your details have changed since your target was set. Update / Not
now"), it sat inside the "What's left" card and pushed the page's one filled button below the fold on a
390×844 phone. On a phone the note now sits directly **under** "What did you eat?". On a desktop
(where the add box is beside the card) it stays where it was. Same note, same buttons, same "Not now".

## Unit 3: Medications: one button per row, two export choices, no intro

- **A medication row is one button** (name, strength, what it is for, type, and a chevron) that opens the
  edit dialog, the way a food row and a weight row already work. The pencil and bin icons are gone from
  the list. **Remove** is now the last line of the edit dialog ("Remove this medication", a quiet red
  text button). It closes the dialog, and the toast still has Undo. The bin used to sit a thumb's width
  from the pencil on every row.
- **Export for your doctor** is "Download PDF" and "Copy text". "Download .txt" is gone: it was the same
  text as Copy text, in a file. **Copy text now says whether it worked** ("Copied. Paste it into a message
  or a note." / "Couldn't copy. Try Download PDF instead."). Before, it did nothing visible either way,
  so a blocked clipboard looked like success.
- The intro sentence ("Tick off today's doses, keep your list of medications, and export it for your
  doctor.") is gone. The title, the ticks and "Add a medication" already say it, and the ticks now start
  higher on a phone.

No longer reachable: a `.txt` file download of the medication list (the same text is one tap away with
Copy text, and the PDF holds the same list).

## Evaluated and left alone

- **Navigation, Settings, Weight, Blood pressure, the add sheet, Edit entry, the calorie plan.** Each was
  reworked in the last three rounds and reads well in the screenshots. Changing them again two days later
  would be churn.
- **The check-in pills on Today** ("Weighed ✓ · Blood pressure ✓ · Meds 1 of 3") repeat the meds card
  further down. Left alone because "Meds" scrolls to the ticks, and the pills are the one place that
  answers "what's left to do today" at a glance.
- **"What your household ate"** shows to everyone, including someone with no household (the sheet then
  says how to start one). You are both in one household, so it costs nothing here.
- **Trends > Health watch settings and the "Advanced" InfluxDB panel.** These only show to a person with
  the watch on, and only behind "Watch settings". That is Chef only.
- **The BP card says "a little high" three times** (tag, sentence, guidance line). Round two added the
  guidance line on purpose. Worth a look, but it is a content call.
- **Saved foods > Foods** still has a pencil and a bin on each row (and so may Meals). It is the same
  pattern as the one fixed on Medications, but the delete there goes through a confirm dialog, so a
  stray tap does no harm. The fix needs Delete added to both the food and the recipe dialogs. Left for
  a separate pass rather than half-done tonight.

## Questions for Chef (not removed, your call)

1. **The "Days in a row" tile.** It counts app opens. Do you want it on Today at all, or would a
   *logging* streak (days with any food logged) be the number you'd want? (That needs a new read.)
2. **Source names on Saved foods rows** ("USDA", "Open Food Facts", "My foods"): useful to you, or
   admin detail? Heather is unlikely to care.
3. **Recovery tips with supplement advice** (still open from the 2026-11-27 list): content, your call.
