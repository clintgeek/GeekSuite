# baseGeek console: overnight UI pass, 2026-11-29

baseGeek's web UI is two things. For everyone, it is the suite's sign-in door
(`/login`, `/register`). For the owner alone, it is the admin console: the
Signal Box home (is everything up), the AI page (what did AI cost, which
provider is failing, app routing and keys), Databases, Users, Account and
Settings. The console had already had a lot of careful work, so this pass is
small. What was in the way: the AI page opened scrolled halfway down, at a
provider key box with the keyboard up, instead of at its instruments and
attention list; each app card on the AI page was about a phone screen of
switches and paragraphs, for settings changed once in a while; the sidebar
named pages by service name (DataGeek, UserGeek, AIGeek) rather than by what
they hold; and the Users page offered a delete button on the owner's own
admin record.

Sign-in, register, tokens, cookies, SSO, CSRF, the API and anything that
stores or shows a secret were out of bounds tonight and were not touched.

Screenshots looked at: `tools/mobile-harness/out/final1/basegeek/` (phone,
2026-11-26) and `tools/mobile-harness/out/cq-basegeek/basegeek/` (desktop).

## Units

### 1. AI page: a provider row that opens itself no longer grabs focus

- **Now:** the AI page opens at the top: instruments, then Needs attention.
  A provider whose listing was refused still opens its key row by itself (the
  owner's earlier decision), but the cursor is not put in it.
- **Before:** that self-opened row's key field had `autoFocus`. A browser
  scrolls to a focused field, so every visit while a listing was failing
  landed past the dials and the attention list, at a password box, with the
  phone keyboard up. The harness's `11-aigeek-status` screenshot showed it:
  the "status" scene was a picture of the Cerebras key box.
- A row you open yourself (Add key / Replace key) still puts the cursor in the
  field.
- Nothing is less reachable.

### 2. AI page, Apps and keys: routing is one line per app, controls behind a tap

- **Now:** each app card shows its routing as a sentence, for example
  "Automatic · free only · cap 200 a day" or "Pinned to groq · llama-3.3-70b ·
  cap 200 a day", with a **Change routing** button. Opening it shows exactly
  the controls that were there before (Automatic | Pinned, the model picker,
  Sticky per conversation, May spend, Daily cap) plus More routing options and
  Remove routing. Mint key stays on the card; an app with no routing row keeps
  its Add routing button on the card.
- **Before:** every card had all of those open, so about a screen per app on
  a phone, ten-odd apps deep, between Usage and the provider keys.
- The blue "aiGeek names the caller from the API key's own appName…" info box
  above the cards is now one muted line saying the same thing.
- Nothing is less reachable; every routing control is one tap away.

### 3. Sidebar: plain words, most-checked first

- **Now:** Services reads **AI** ("Cost, providers, app keys"), **Databases**
  ("Mongo, Redis, Postgres, Influx"), **Users** ("Who can sign in"), and the
  top bar uses the same words. Home's annunciator button says "Open the AI
  page".
- **Before:** DataGeek, UserGeek, AIGeek, in that order: service names that do
  not say what is behind them, with the most-visited page last.
- Routes are unchanged (`/aigeek`, `/datageek`, `/usergeek`, `/api-keys`
  still redirects), so bookmarks and runbooks still work.
- `DOCS/API_KEYS.md`'s "Navigate to API Keys in the sidebar" step was stale
  (that row went months ago) and now points at the AI page's Mint key.

### 4. Users: plain words, named delete buttons, no delete on your own row

- **Now:** the caption reads "3 users · 1 admin. One account signs a person in
  to every GeekSuite app."; rows say "joined …" and "last signed in …"; your
  own row is marked "(you)" and has no trash button; every other trash button
  is labelled "Delete <username>". The delete dialog says the person "will no
  longer be able to sign in".
- **Before:** "3 tokens issued", "issued …", "last in …"; every trash button
  was labelled just "delete"; and the owner's own row had one. The API
  (`DELETE /api/users/:id`) does not refuse an admin deleting themselves, so
  with one admin that was a one-confirmation lockout from this console.
- The "Token board" plate stays: it is the identity, and the words under it
  now say what it means.
- No longer reachable from the UI: deleting your own account. (Still possible
  from another admin account or the database, as it should be.)

## Evaluated and left alone

- **Sign-in and register pages.** They look right on the phone screenshots
  (clear title, "to continue to NoteGeek", two fields, one button), the
  password-manager autocomplete work was done on 2026-11-18, and this app's
  limits say presentation-only changes there need a strong reason. None found.
- **Home (Signal Box).** Already answers "is everything up" first (line status
  flaps, the line folded to a summary on the phone), then the AI gauges. No
  change.
- **Databases (DataGeek).** Four short tabs that fit a phone (fixed
  2026-11-18), lamp + readouts per store. The tabs carry no up/down lamp, but
  Home's depot row already answers that across all four.
- **Settings.** Already reduced to real switches on 2026-09-27.
- **The "sends no rate-limit headers — a 429 is the only signal" line** on
  most provider rows. Repetitive, but it is true and it is the thing that
  tells two quiet providers apart; left.
- **Catalog and Try it** already start collapsed.

## Questions for the owner

- The Users page's "Token board" metaphor: keep the plate, or call it "Users"
  like the sidebar now does?
- Should the API also refuse `DELETE /api/users/:id` on your own id (or on the
  last admin)? Tonight's change only removes the button.
- Would a lamp on each Databases tab (Mongo / Redis / Postgres / Influx) help,
  or is Home's depot row enough?
