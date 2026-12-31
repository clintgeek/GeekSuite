# MailGeek — Design ("Airmail")

The look of the inbox PWA (`apps/mailgeek/web`). Built 2026-12-25 on the suite
design language (`DOCS/GEEK_SUITE_DESIGN_LANGUAGE.md`): spacing unit 4px, 44px
targets, 8px controls, 2px focus rings, "colour on a surface". The suite theme
(`createGeekSuiteTheme`) is consumed, never edited; everything below lives in
this app.

## Identity

**A letter on a desk.** Warm airmail paper, navy fountain-pen ink, one airmail
blue for everything that can be pressed, and the airmail red kept for two
jobs only: the flag, and the red-and-blue envelope-edge stripe. At night it is
the same letter under a lamp.

The object shows up in exactly four places, and nowhere else:

| Piece | Where | Why |
|---|---|---|
| Envelope-edge stripe (4px) | under the top bar; on the top edge of the compose sheet | the one loud thing. Decorative, `aria-hidden` |
| Stamp (40px, 10px corners) | the sender's initial on every row and on the open letter | solid blue = unread, quiet tint = read. Unread is also bold, and says "Unread" to a screen reader |
| Serif letterhead | the wordmark, the folder title, the subject of the open letter, dialog titles | the hand that wrote the letter; everything you operate is sans |
| Postmark | empty folder, the empty reading pane | an empty state that belongs to the app |

It is not BookGeek's navy cloth and serif body text (here only headings are
serif), not TodoGeek's paper and red pen (red never marks a task or an error
state of its own here), not NoteGeek's graphite.

## Palette

Source of truth: `web/src/theme/airmail.js`. Components read it through
`useAirmail()`, so they draw correctly under any MUI theme (the tests render
without ours).

| Token | Light | Dark | Used for |
|---|---|---|---|
| `desk` | `#F1EEE6` | `#0E131B` | the page behind the letter (wide screens) |
| `paper` | `#FFFDF9` | `#161D28` | lists, the letter, dialogs, the bars |
| `sheet` | `#F7F4EC` | `#1E2735` | attachment chips |
| `ink` | `#1A2433` | `#EEF1F5` | primary text |
| `ink2` | `#4F5B6B` | `#AAB4C2` | secondary text, resting icons |
| `accent` | `#1F4E8C` | `#8FB8F2` | buttons, links, unread, focus |
| `accentPress` | `#173B6B` | `#A9C9F6` | hover and press |
| `onAccent` | `#FFFFFF` | `#0E131B` | label on the accent |
| `red` | `#B3261E` | `#F28B82` | the flag |
| `rule` | `#E3DED2` | `#263142` | hairlines |
| `border` | `#8C8474` | `#6B7A90` | the edge of a control (3:1) |
| success / warning / error / info | `#2E7D32` `#A35F00` `#B00020` `#01639C` | `#66BB6A` `#FFB74D` `#F27C74` `#4FC3F7` | suite semantics (info darkened in light) |
| stripe | `#C8372D` + `#1F4E8C` | `#D9665C` + `#6C9BDB` | the envelope edge only |

Tints are an alpha of one token over the paper: unread row = accent 6%,
selected row = accent 12%, read stamp = ink 7% / 10%, search field = ink 5% /
8%, a note (standard alert) = its severity 8% / 14% with **ink** text on it.

### Contrast (computed)

From `web/src/__tests__/themeContrast.test.js`, which composites every tint
over the paper before measuring and fails the suite below the floor. Reprint
with `MAILGEEK_CONTRAST_TABLE=1 npx vitest run src/__tests__/themeContrast.test.js`.

| Pair (ink on ground) | Light | Dark | Floor |
|---|---|---|---|
| ink on paper | 15.43 | 14.95 | 4.5 |
| ink on desk | 13.52 | 16.55 | 4.5 |
| ink on sheet | 14.25 | 13.24 | 4.5 |
| ink on unread row | 14.09 | 13.43 | 4.5 |
| ink on selected row | 12.73 | 11.73 | 4.5 |
| ink2 on paper | 6.80 | 8.08 | 4.5 |
| ink2 on desk | 5.96 | 8.95 | 4.5 |
| ink2 on sheet (attachment chip) | 6.28 | 7.16 | 4.5 |
| ink2 on unread row | 6.21 | 7.26 | 4.5 |
| ink2 on selected row | 5.61 | 6.34 | 4.5 |
| ink2 on search field | 6.18 | 6.51 | 4.5 |
| ink2 on read stamp | 5.95 | 6.11 | 4.5 |
| accent on paper | 8.21 | 8.31 | 4.5 |
| accent on desk | 7.19 | 9.20 | 4.5 |
| accent on unread row (the date) | 7.49 | 7.46 | 4.5 |
| accent on selected row | 6.77 | 6.52 | 4.5 |
| label on accent (button, unread stamp, 12px count pill) | 8.33 | 9.20 | 4.5 |
| label on pressed accent | 11.17 | 11.05 | 4.5 |
| red on paper (flag) | 6.42 | 7.10 | 4.5 |
| red on unread row | 5.86 | 6.38 | 4.5 |
| red on selected row | 5.30 | 5.57 | 4.5 |
| warning on paper (draft status) | 4.92 | 9.79 | 4.5 |
| ink on info / success / warning / error note | 13.73 / 13.91 / 13.87 / 13.31 | 11.30 / 11.73 / 11.04 / 12.04 | 4.5 |
| ink2 on info / warning / error note | 6.05 / 6.11 / 5.87 | 6.11 / 5.96 / 6.51 | 4.5 |
| severity icon on its own note (info / success / warning / error) | 5.64 / 4.55 / 4.42 / 6.24 | 6.39 / 5.62 / 7.23 / 5.14 | 3 |
| label on error fill (toast) | 7.34 | 7.07 | 4.5 |
| label on success fill (toast) | 5.12 | 7.93 | 4.5 |
| label on warning fill (problems badge) | 5.00 | 10.84 | 4.5 |
| control edge on paper / desk | 3.65 / 3.20 | 3.89 / 4.30 | 3 |
| focus ring on paper / desk | 8.21 / 7.19 | 8.31 / 9.20 | 3 |

The lowest text pair is `warning on paper` in light, 4.92:1.

An HTML message is always shown on white, in both modes: mail is written for a
white page. A hairline holds its edge on the dark paper.

## Type

No webfonts (no new dependency, nothing to download on a phone): two system
stacks.

- **Serif** (`SERIF`): Iowan Old Style → Palatino → Noto Serif → Georgia.
  Wordmark, folder title, subject, dialog titles. Weight 700, tracking −0.01em.
- **Sans** (`SANS`): `system-ui` → Segoe UI → Roboto. Everything else.

| Role | Size | Weight |
|---|---|---|
| Subject of the open letter | 22px phone / 26px wide, serif | 700 |
| Folder title | 24px, serif | 700 |
| Wordmark, dialog title | 20px, serif | 700 |
| Sender in a row, body copy, field text | 15px (16px in any input on a phone, so iOS does not zoom) | 400; 700 unread |
| Subject in a row, notes, hints | 14px | 400; 600 unread |
| Addresses under the sender | 13px | 400 |
| Dates, counts, draft status | 12px, tabular figures | 400; 700 unread or on a fill |
| Section label | 12px caps, 0.08em | 700 |

## Layout

One breakpoint, the one the code already had: 900px (`md`, the suite's
navigation breakpoint).

**Phone (below 900px) — one column, one thing at a time.**

- Top bar: the suite's (`GeekTopBar`, 60px plus the top safe-area inset; see
  "The suite frame" below). Wordmark, the search toggle, sending problems
  (only when there are any), the app switcher, the account. The stripe sits
  under it.
- List: folder title (the whole title row opens the folder menu), refresh,
  then 68px rows: stamp, sender and date, subject. Search is the toggle in the
  bar: it swaps the wordmark for the search pill; Back or clearing brings the
  wordmark back. What a search found, and Clear search, stay above the rows.
- **New message is a 56px button floating bottom right**, over the list, above
  the bottom safe-area inset. The list keeps 88px clear under its last row.
- Open message: Back is in the top bar (the only Back); mark read/unread and
  flag at the top of the letter; **answering and
  filing in a bar at the bottom** — Reply, Reply all, Forward, Archive, Junk
  (or Not junk), Trash — each 44×44, spread across the width. While a message
  is open, New message is the pencil in the top bar (the floating button would
  sit on the action bar).
- Compose is a full-screen sheet that slides up. Close is top right; Discard,
  the draft status, Close and Send are along the bottom, Send rightmost.
- Toasts sit above the floating button and the action bar.

**Wide (900px and up) — list beside the letter.**

- List column 320–400px on paper; the rest is the desk, with the open letter
  lying on it as a card (12px corners, hairline, soft shadow), its text capped
  at 820px.
- All message actions are in one bar on the letter: answer on the left, mark
  and file on the right.
- The top bar holds the search pill, sending problems (only when there are
  any), notifications and New message as a labelled button, then the suite's
  theme toggle, app switcher and account. The account's address is in the
  account menu.
- Compose is a 760px dialog.

## The suite frame

MailGeek looks like Airmail and behaves like a suite app (SUITE_FIT_SPEC.md).
The frame is shared and is used as it comes, never restyled in `packages/ui`:

- `GeekShell` with a top bar and no nav: folders stay in the list header.
- `GeekTopBar` with MailGeek's controls in its slots. The wordmark is the
  title. On a phone the theme toggle folds into the account menu, which also
  holds Notifications and Sign out. `currentApp="mailgeek"` is passed
  explicitly because the host is `mail.`.
- Light or dark is the suite setting (`@geeksuite/user`), not the phone's, and
  the first paint already has it (`themePreboot`).
- Toasts are the suite's (`GeekToastProvider`); they rise above the floating
  button while it shows.
- Empty screens are `GeekEmptyState` with the postmark; a screen that failed
  to load is `GeekErrorState` with Try again. A failure with mail already on
  screen stays a note above the rows.
- "Updating…" after a deploy is `GeekUpdateIndicator`.

What stays MailGeek's own: the palette, the stripe, the stamp, the serif
letterhead and the postmark.

## Phone-first decisions

- Every target is at least 44×44, including Clear search, Add Bcc, Attach
  files, Remove file and the notification device's Remove.
- Nothing is hover-only. Hover tints are inside `@media (hover: hover)`; a tap
  gets the ripple and the pressed fill.
- Safe-area insets: top bar, compose sheet (top and bottom), the bottom action
  bar, the floating button, toasts, the sending-problems sheet.
- The list and the letter scroll inside themselves with
  `overscroll-behavior: contain`; the page itself never scrolls, so the bars
  never move.
- Compose fields are one line each, label and field on the same line, so the
  message starts as high on the screen as it can with the keyboard up. The
  hints that used to sit under To and Bcc are now their placeholders.
- A focused field shows it on the whole line (blue label, 2px blue underline);
  the message area shows a 3px blue bar on its left edge. Buttons, rows and
  the folder title keep the suite's 2px ring.
- Loading the first page draws six skeleton rows in the shape of the real
  ones; loading more shows a small spinner under the list.

## Motion

Short and quiet: 150ms colour transitions, the open letter rises 6px over
180ms, the phone's compose sheet slides up, the floating button dips to 96% on
press. Under `prefers-reduced-motion: reduce` all animation and transition
durations are cut to nothing (theme, `MuiCssBaseline`), and the letter's rise
is removed outright.

## What did not change

Behaviour. Every accessible name the tests use is as it was. The same
controls exist in the same states; only where they sit and how they look
changed. One addition for assistive tech: an unread row now also carries a
visually hidden "Unread", and the count pill reads "3 unread".

Not done here, because each would be new behaviour rather than a new look:
swipe to archive or trash on a list row, pull to refresh, a message preview
line (the list API sends no snippet), opening an attachment from its chip.

Later (2026-12-26, UI/UX batches D and H): attachments download from their
chips, and the list API sends a `snippet` for rows of a folder the local
mirror has fully synced (the first 140 characters of the letter's text, read
from the mirror; nothing more is asked of the mail server). Wide layouts show
it after the subject, in the secondary ink, in whatever room the subject
leaves. (The phone's rows were left alone then; since 2026-12-28 a phone row
shows the first words on a third line of its own, and a row whose letter
carries files shows a paperclip beside its date.) A real keyboard gets J and K (next,
previous letter), R (reply), E (archive) and # or Delete (Trash); they rest
while a field has focus or any layer is open (`web/src/shortcuts.js`).

Later (2026-12-31): with a mouse, the row under the pointer shows a Trash
button where its date is (`MessageList.jsx`, `onTrashRow`); one click moves
that letter or conversation to Trash, with the usual Undo. It is an extra, not
the only way: it is absent on touch (swipe), is not a tab stop (# or Delete),
and is not shown in Trash, in Drafts, while picking, or in search results. And
the list's first words no longer carry HTML tags a sender left in the plain
part or sent escaped (`threads.js` `wordsOf`; index version 4, so the mirror
writes every letter's words again from its raw file on first start).
