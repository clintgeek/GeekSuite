# MailGeek — Reading Spec (approved by Chef 2026-12-27)

Written 2026-12-27 by Server from Chef's "let's do these things" after the functional
review of the inbox. Five slices, in build order. Chef approved it in full the same day, with all six
recommendations in "Decisions" below. Gemmy reviews each slice before it is pushed.

Status (2026-12-27):
- **R1** built and pushed (`4becc665`), flag off (`READS=mirror` not applied). Not reviewed by Gemmy.
- **`App.jsx` split** done (`e8c7dc43`): no behaviour change.
- **R2** built, server and web, flag off (`THREADS=on` not applied). With the flag off the app
  shows one row per letter, as before. Not reviewed by Gemmy; never seen on a real screen.
- **R4** built, server and web. It needs no flag: the app asks for all mail, and the server
  answers for all mail once every folder of the scope is mirrored, else for this folder.
- **R3** built, server and web. No flag: it works wherever the mirror is on.
- **R5** built: pictures and PDF, server and web. No flag.

Every slice is built. What none of it has had: Gemmy's review, or a look on a real phone
with real mail.

**2026-12-28:** `READS=mirror` and `THREADS=on` are **on** on the live container (Chef's
sign-off; `mailgeek-inbox` recreated with `docker-compose.reads.yml` and
`docker-compose.threads.yml` added to the files it already ran with). Undo: the same
command without those two files. Any later `docker compose up` for this container must
name them, or both switch off again.

Goal: the inbox is ready for real volume before the Gmail cutover (INBOX_SPEC phase 3).
Today it is proven on 24 messages.

| Slice | What Chef gets |
|---|---|
| R1 | Mail opens from the local mirror: fast, and readable when IONOS is down |
| R2 | Conversations: a reply sits with the letter it answers |
| R3 | Addresses complete as you type |
| R4 | Search looks in all mail, not one folder |
| R5 | Photos and PDFs open in the app |

Not in this spec: signatures, HTML compose, snooze, rules, quiet hours, mute, undo-send,
unsubscribe, custom folders, emptying Trash, saving attached files in drafts, a live
"new mail" signal to the open app (the 60 s poll stays).

Rules: no EXPUNGE, ever (changed 2026-12-28: Empty Trash, DAILY_USE_SPEC D2, is the one
exception). IONOS is the store of record today (Design A), but it no longer
has to be: Chef, 2026-12-27, "I don't need IONOS to keep the mail." Not POP (it has no
folders, flags or Sent, and would leave the box holding the only copy); IMAP stays, and
IONOS keeps its copy because it costs nothing. What the answer opens is a later slice in
which the box is the authority: a write lands locally at once and is sent up behind, so
writes work while IONOS is down. Not in this spec. Mail HTML is
only ever shown sanitized in the sandboxed frame. Nothing in the mirror goes to an AI or
leaves the box.

---

## R1 — Read from the mirror

### As it is (checked in code, 2026-12-27)
- `GET /folders/:folder/messages` and `GET /folders/:folder/messages/:uid` ask IONOS over
  IMAP every time (`app.js`, `mailbox.listMessages`, `mailbox.fetchSource`). The mirror
  already holds every letter's raw bytes and serves only search and row previews.
- The mirror syncs every 5 minutes and after each triage write (`nudge.js`). **New mail
  does not nudge it**: the INBOX watcher only sends pushes, and only exists when push is on.
- The `folders` table holds path, UIDVALIDITY and last UID: no name, no special use.

### What changes
1. **Open a letter:** when the folder is ready in the mirror and the row has its raw file,
   render from the local file. Otherwise IMAP, as today. Attachments download the same way.
2. **List a folder:** from the mirror when the folder is ready (newest UID first, same
   paging). Otherwise IMAP, as today.
3. **Folder list and unread counts:** from the mirror when every mirrored folder is ready.
   The `folders` table gains `name` and `special_use`, filled on each sync.
4. **Freshness:**
   - New mail nudges the mirror. The watcher's `onNew` calls the nudger; the watcher runs
     whenever the mirror is on, with or without push.
   - The Refresh button asks for a fresh sync and waits up to 3 s for it, then lists what
     the mirror has. The quiet 60 s refresh does not wait.
   - The app's own writes (read, flag, move) update the mirror row at once, before the
     nudge's sync confirms them, so a list read a moment later does not flip back.
5. **UIDs can go stale** (the mirror may be up to 5 minutes behind a folder rebuild on
   IONOS). Every list and message answer carries the folder's `uidValidity`. Every triage
   write sends it back, and the server refuses the write with `uid_validity_changed` if the
   folder's value differs, exactly as Undo already does. The app then reloads the list.
6. **IONOS down:** lists and letters still open. A write fails with today's 502 text. The
   list shows one quiet line: "Showing saved mail. The mail server can't be reached."
7. **Flag:** `READS=mirror` in the inbox env; unset means today's behaviour. Removed once
   it has run for two weeks.

### As built (2026-12-27)
- `inbox/src/reads.js`: a reader with the mailbox's shape, handed to the routes in its
  place when `READS=mirror`. Turned on by the override `inbox/docker-compose.reads.yml`.
- The folder list is the new `folder_meta` table (every folder the server listed at the
  last sync). A mirrored folder's counts are counted from its rows; any other folder keeps
  the server's numbers.
- A letter is served from the mirror only under the UIDVALIDITY the client listed it under
  (`?v=`); any other value goes to IMAP.
- Every triage route, single and bulk, takes `uidValidity`. The web app keeps the value of
  the list on screen and sends it with every read and write of those rows. Refused → a
  toast, the letter closed, the list read again.
- A move the mail server mapped (`uidMap`) moves the mirror row with it, so Undo shows at
  once. An unmapped move drops the row from the source until the next sync.
- A send or a draft save nudges the mirror. The copy in Sent is appended after the send
  answers, so it can still take until the next five-minute sync to show in Sent.
- `fresh=1` is sent by Refresh, after a draft closes, and after a refused write.
- The watcher's mark is kept in memory when push is off.
- Not done: the done-test with the IMAP host really blocked has only been run against
  fakes (`inbox/test/reads.test.js`), not against the live container.

### Done when
- With the IMAP host blocked, the Inbox lists, a letter opens, an attachment downloads,
  and Archive fails with a plain message.
- A new letter appears in the list within 60 s without Refresh, and at once with it.
- A write carrying an old `uidValidity` changes nothing (test, seen red with the check removed).
- Opening a letter makes no IMAP call when the mirror has it (test on a fake IMAP that
  counts calls).

---

## R2 — Conversations

### As it is
Every letter is its own row. The server already writes `In-Reply-To` and `References` on
what it sends (`sendMessage.js`), and nothing reads them. The mirror stores no Message-ID.

### Rules
1. **Grouping is by headers only**: `Message-ID`, `In-Reply-To`, `References`. Never by
   subject: two unrelated "Invoice" mails must not merge. A letter with no link to another
   is a conversation of one.
2. **A conversation spans folders**: Inbox, Archive and Sent. Letters in Spam, Trash and
   Drafts are left out, except when you are standing in that folder.
3. **The list** shows one row per conversation that has a letter in this folder. The row
   shows who is in it ("Ann, me"), a count when over one, the newest letter's date and
   first words, and reads as unread while any letter in it is unread.
4. **The reader** shows the letters oldest first. Earlier read letters are folded to one
   line (sender, date, first words); the newest and any unread are open. Tap a folded one
   to open it. Each letter keeps its own sandboxed frame, images bar and attachments.
5. **Actions:**
   - Archive, Trash, Spam, Not spam, Move to Inbox: every letter of the conversation that
     is **in this folder**. Your copies in Sent are not touched. One Undo for the lot.
   - Read / unread: the whole conversation.
   - Flag: the newest letter; the row shows a flag if any letter has one.
   - Reply, Reply all, Forward: on each open letter. The dock's Reply answers the newest
     letter that is not from you.
6. **Phone first:** one column, the same folding; the dock is unchanged. Opening a long
   conversation lands on the first unread letter, or the newest.

### How
- `messages` gains `message_id`, `in_reply_to`, `refs_json`, `thread_id`, `cc_json`,
  `has_attachments`. `thread_id` is set at upsert: the thread of any letter this one
  names, else its own. A letter that links two threads merges them.
- **Reindex without IONOS:** a schema version (`PRAGMA user_version`) bump re-reads each
  row from its local raw file. No letter is downloaded again.
- New routes `GET /folders/:folder/threads` and `GET /threads/:id?folder=`; the letter and
  triage routes stay. Bulk triage already takes many UIDs of one folder, which is what a
  conversation action is.
- **`App.jsx` is split first**, as its own commit with no behaviour change: list loading,
  history, triage and selection become hooks. Conversations are then built on the pieces.
- Needs the mirror (not R1's flag). Flag: `THREADS=on`; off means today's one-letter rows.

### As built, server side (2026-12-27)
- `mirrorStore.js` `link`: a letter's keys are its own Message-ID, the one it answers and
  the ones it refers to (`msg_refs`). Letters that share a key are one conversation, so the
  order they are indexed in does not matter, and two replies to a letter the mirror never
  saw still meet. A letter that ties two conversations merges them.
- New columns are added to an existing mirror in place; rows are indexed from their raw
  files in the background at start (`threads.js` `indexWaiting`). Until none wait, the
  thread routes answer 503 `threads_not_ready`.
- `GET /api/features` → `{ threads }`. `GET /api/folders/:folder/threads` (paged, `fresh=1`)
  and `GET /api/threads/:id?folder=`. A thread row carries `uids`: its letters in this
  folder, which is what an action there acts on. Each letter of a thread carries its own
  folder and that folder's `uidValidity`.
- A letter held in two folders (mail to yourself) shows once, the copy in view winning.
- Not threaded: the Drafts folder. A draft is edited, not read; the app keeps the plain
  list there.
- The row's people are From addresses in order of first appearance; "me" is the web app's
  job (it knows the identities).

### As built, web side (2026-12-27)
- **One letter is open at a time.** This departs from rule 4 ("the newest and any unread are
  open"). When this was built a letter's frame was sandboxed without same-origin, so the page
  could not measure it (it can since 2026-12-28, INBOX_SPEC §4.2 item 4; this rule was not
  revisited): several open letters would each be a fixed box scrolling inside the page. So the open
  letter gets the pane, as a single letter always has, and the others are one-line rows
  above and below it (who, first words, when). Pressing one opens it in place of the other.
- A conversation opens at its first unread letter, else its newest. Opening it marks every
  unread letter in it read (it is on screen); the folded ones that were unread stay bold
  for that viewing.
- A row is keyed by its newest letter in the folder (`top`) and carries `uids`. Archive,
  Trash, Spam, Not spam and Move to Inbox send those UIDs in one bulk call; if any letter
  stays, the row stays and the list is read again.
- Read / unread: every letter, one bulk call per folder, each under that folder's
  `uidValidity`. Flag: the letter on screen. Unflag: every flagged letter, so the row's
  flag really goes.
- Reply, Reply all and Forward act on the letter that is open (not always the newest one
  that is not from you, as rule 5 said): it is the one being read.
- Picking rows and acting on them names every letter those rows hold in the folder.
- Search results stay letters. Drafts stays a plain list. A notification opens its one
  letter, not the conversation.
- The app asks `GET /api/features` once, before the first list. A 404 `threads_off` or 503
  `threads_not_ready` on a list falls back to letters for that read.
- Files: `web/src/threads.js` (pure parts), `Reader.jsx` (`FoldedLetters`), `App.jsx`.

### Done when
- A letter, your reply and their answer show as one row in the Inbox and open as three
  letters in order.
- Archiving that conversation moves the two Inbox letters, leaves your Sent copy, and Undo
  brings both back.
- Two unrelated letters with the same subject are two rows.
- A mirror made before this slice is reindexed on start with zero IMAP fetches (test).

---

## R3 — Addresses complete as you type

1. **Source:** the mirror only. People you have written to (To and Cc of Sent) rank first,
   by how often and how recently. Then people who wrote to you (From in Inbox and Archive).
   Never from Spam or Trash. Addresses that look like `no-reply`, `noreply`, `donotreply`,
   `bounce` or `mailer-daemon` are left out.
2. **Store:** a `correspondents` table (address, name, sent count, received count, last
   seen), rebuilt by the sync. Rebuildable, so a mirror wipe loses nothing.
3. **API:** `GET /api/correspondents?q=` → at most 8, matching the start of any word of
   the name or of the address.
4. **Compose:** To, Cc and Bcc become chip fields.
   - Type → matches list under the field (4 rows on a phone, 8 on a wide screen).
   - Tap or Enter adds a chip. A comma, a space after a full address, or a paste of
     several addresses adds chips too.
   - Backspace on an empty field takes the last chip back into the field for editing.
   - A chip that is not an address is marked in the error colour; Send refuses as today.
   - With no match, typing a full address works exactly as today.
5. No contact book, no editing, no sync with anything else.

Needs R2's `cc_json`. Independent of the web work in R2 otherwise.

### As built (2026-12-27)
- `mirrorStore.rebuildCorrespondents()` empties and refills the table from `messages`; the
  sync calls it when mail was added or removed, and once at start. Ranking: anyone you
  have written to comes before anyone you have not; within each group, count worn down by
  age (a count halves in weight every 180 days).
- Also left out, beyond rule 1's list: `do-not-reply` and `postmaster`.
- The reply-header and Cc index (R2's) is now made whenever the mirror is on, with or
  without `THREADS=on`, because Cc is only in that index.
- Compose still keeps To, Cc and Bcc as one string each, as before; `RecipientField.jsx`
  draws that string as chips. So drafts, replies and Send did not change, and a full
  address typed and never made a chip is still sent to.
- Enter takes the suggestion arrowed to; else what is typed if it is a whole address; else
  the first suggestion; else what is typed (which then shows as a bad chip).
- Leaving the field makes what was typed a chip. Escape shuts the list first, and only a
  second Escape reaches the compose screen.
- A person already on the line is not offered again.

### Done when
- Typing two letters of someone Chef has written to offers them first.
- A sender that only ever appears in Spam is never offered.
- Pasting `a@x.test, Bob <b@y.test>` makes two chips.
- Drafts made before this slice open with their recipients as chips.

---

## R4 — Search all mail

1. **Scope:** a search looks in Inbox, Archive, Sent and Drafts together. Standing in Spam
   or Trash, it looks in that folder only. Two chips under the field switch it: "All mail"
   and "This folder".
2. **Results are letters**, newest first, each with a small folder name when it is not in
   the folder you are standing in. Opening one opens its conversation at that letter (R2).
3. **A result from another folder** gets that folder's actions (a Sent letter has no Spam).
   Back returns to the results.
4. **Paging:** 50 at a time with "Load more", instead of today's hard stop at 100.
5. **Mirror not ready:** this folder only, over IMAP, as today, and the status line says so.

Needs R1 and R2 (rows carry their folder; the reader no longer assumes one folder).

### As built (2026-12-27)
- Server: `GET /api/folders/:folder/search?q=&scope=all&offset=`. The scope is worked out
  by `mirrorStore.searchScope` from the folders' special uses. Each result carries
  `folder`, `uidValidity`, `snippet` and `threadId`. The answer's `scope` is `all` or
  `folder`; the app believes the answer, not what it asked for.
- Two folders can use the same UID, so a result row's key in the app is a number of its
  own, always negative, and the row carries `at: { folder, uid, uidValidity }`
  (`web/src/results.js`). A key sent to the server by mistake is refused, never acted on.
- A result is one letter. With conversations on it opens in its conversation at that
  letter, but every action is on the letter on screen, in its own folder, with that
  folder's actions. Moving it takes its row off the results.
- **No picking in all-mail results** (the Select button is not shown): a pick across
  folders has no single folder to act in. "This folder" results can be picked as before.
- Rule 5's line reads "Only this folder was searched: the rest of your mail is still being
  read in."
- The field's label is now "Search your mail" (the phone's button that reveals it stays "Search mail").

### Done when
- A word that appears only in a Sent letter is found from the Inbox.
- A word that appears only in Spam is not found from the Inbox, and is found from Spam.
- The 101st match can be reached.
- Archive on a result from Archive is not offered; Move to Inbox is.

---

## R5 — Photos and PDFs open in the app

This amends INBOX_SPEC §4.2 item 7 ("a file is never opened in the app") for two kinds of
file only. Everything else stays download-only. HTML and SVG are still never shown.

1. **Pictures** (PNG, JPEG, GIF, WebP, AVIF, decided by the file's first bytes, not its
   name or the sender's label):
   - Thumbnails under the letter's heading. Tap → a full-screen viewer; swipe or arrow keys
     move between the letter's pictures; Back closes it.
   - Served through the existing `/img/<token>` road with a new token kind `att`: raster
     only, `nosniff`, `default-src 'none'; sandbox`, 10-minute token bound to that file.
   - Over 15 MB: no preview, download only.
   - HEIC (iPhone photos) is not shown by most browsers: download only.
2. **PDF:** rendered by pdf.js to a canvas inside the app. Scripting off, no eval, no
   network. The library loads only when a PDF is first opened. Bytes come through the
   existing attachment route (session + passkey + owner). Over 25 MB: download only.
   - Why not the browser's own viewer: Android Chrome has none inline, and it does not run
     inside a sandboxed frame on desktop.
3. **Download** stays on every file, previewed or not.
4. From R1 the bytes come from the local mirror, so a preview costs IONOS nothing.

Independent of R2–R4.

### As built: pictures (2026-12-27)
- `attachments.js` `previewKind(bytes)`: `image` for PNG, JPEG, GIF, WebP or AVIF up to
  15 MB, `pdf` for `%PDF-` up to 25 MB, else nothing. The name and the sender's type are
  not looked at.
- A picture in the letter's attachment list carries `preview: 'image'` and `previewUrl`
  (`/img/<token>`, kind `att`, bound to folder, UID and the file's index). The route sniffs
  the bytes again before serving.
- App: 96px thumbnails over the file list (`Attachments.jsx`); a tap opens
  `PictureViewer.jsx` on the whole screen. Arrow keys, on-screen arrows and a sideways
  swipe move between the letter's pictures; Back, Escape or the X closes; Download is in
  the viewer and stays on every file in the list.
- A token lasts ten minutes. A thumbnail that fails to load is dropped (the file stays in
  the list); in the viewer a line says to open the letter again. No renewal is built.
- No pinch-zoom of its own: the picture fits the screen.

### After the build: looked at, and what changed (2026-12-28)
The app was looked at for the first time in a browser (the harness's Chromium at phone,
tablet and desktop size, light and dark), against `inbox/dev/demo.js`: the real routes,
mirror, search, conversations and sanitizer over made-up mail, with stand-ins for the mail
server and the sign-in. Not real mail, and not a real phone. What it showed, and what was
changed:
- **Phone list:** a row showed no first words and no sign of an attachment. It now has a
  third line with the letter's first words, and any row whose letter carries files has a
  paperclip by its date (all sizes). The two-line phone row was an earlier choice with no
  reason recorded; undo is `snippets={wide}` in `App.jsx`.
- **Pictures:** a picture was shown twice, as a thumbnail and as a chip under it. A file
  drawn as a thumbnail is no longer listed; one whose thumbnail fails to load is.
- **Conversations:** folded rows are centred and marked with a paperclip. A run of more
  than four folded letters shows its first, its last and "Show N more letters".
- **HTML letters** (`sanitize.js`): the cleaned letter lost its `<body>` tag and with it
  the font and ground set there, so most letters fell back to Times, and one with light
  words on a dark body would have been unreadable. The body's `style`, `bgcolor` and
  `text` are now carried onto a wrapper (`bodyWrap`): the style cleaned like every other,
  the two attributes only when a plain colour, nothing else carried. A letter that names
  no font gets a sans default. A hidden picture's placeholder is at most 72px tall.
- **Seen and left alone, because each is a decision in INBOX_SPEC §4.2:** an HTML letter
  sits in a frame of fixed height that scrolls inside the page (measuring it needs
  `allow-same-origin` on the sandbox); a remote image that redirects is refused.
- **First words in capitals** (fixed later the same day): an HTML-only letter's words came
  from the parser's converter, which writes headings in capitals, so a list row read
  "THANKS FOR YOUR ORDER". They are now read by `textOfHtml` (`threads.js`) in the case
  they were written in. Index version 3: every row's words are written again from its raw
  file at the next start (a row with no raw file keeps what it had), and conversations
  wait, as they do for any reindex, until that is done.
- **The mobile harness** now walks the app (`tools/mobile-harness/apps/mailgeek`, 20
  scenes, from a recording of the demo). What it found and what was changed: the Subject
  field was 43px tall and a recipient chip's remove button 32px (both 44 for a finger
  now); the letter pane and the PDF's pages could be scrolled but not reached by keyboard
  (both take focus now, as regions named "Letter" and "Pages").

- **The letter's frame fits the letter (2026-12-28, Chef: "i do not love the iframe email
  view").** The sandbox gained `allow-same-origin` (INBOX_SPEC §4.2 item 4 has the
  reasoning and what it costs); scripts stay off. `MessageBody.jsx` reads the letter's
  height when it loads and again as pictures arrive, and the frame takes it. The pane's
  height is only the first guess, and stays if the letter cannot be read. The letter's
  wrapper lost its `min-height:100vh`, which would have kept a frame from ever shrinking.
- **Later the same day:** two more scenes (the app switcher; a move with its Undo toast),
  write answers and the order of calls kept in the recording, and a test in the inbox's
  suite that replays them against a fresh demo so a stale recording fails CI. The app
  passes the PWA audit and CI gates on it.

### As built: PDF (2026-12-28)
- `pdfjs-dist` 6.5.438 (exact), in `web/` only. Its chunk and its worker are built apart
  from the app (`assets/pdf/`) and left out of the service worker's precache: they are
  fetched the first time a PDF is opened and kept by the service worker from then on, so
  the first PDF needs the server to be reachable and later ones do not need it for the
  engine.
- `pdfOptions.js` `PDF_OPTIONS` is the whole configuration: no XFA, no fetching by the
  library (`useWorkerFetch: false`, `useWasm: false`, no CMap, font or wasm address), the
  file handed over whole. This version has no eval option to turn off; it has none.
- **Scripting:** only the drawing core and its worker are imported (`pdfEngine.js`). The
  script sandbox (`pdf.sandbox`, quickjs) is never loaded, so a PDF's JavaScript has
  nothing to run in. A test reads the engine's imports and fails if that changes.
- Each page is a canvas: no links to follow, no forms to fill, no text to select or search.
- Pages are drawn as they come into view; at most 6 keep their drawing. Fit to width, with
  Smaller / Larger (1×, 1.5×, 2×, 3×).
- In the file list a PDF's name opens it and the arrow at its end downloads it.
- **Known gaps:** a scan stored as JBIG2 or JPEG 2000 may show blank, and some East Asian
  text may not draw (both need files the library would have to fetch). Download is there
  for those. A password-protected PDF says "could not be shown".
- **Checked in a real browser** (the harness's Chromium, Pixel 7 emulation and 1440px
  desktop, against the production build): three hand-made pages drew with their text; a
  PDF with `/OpenAction`, `/AA` and named JavaScript raised no dialog, opened no window
  and set nothing; the only requests were the page, the PDF, the engine chunk and the
  worker; a broken file showed the "could not be shown" line. **Not checked:** a real
  Android phone, iOS, or a real-world PDF.

### Done when
- A JPEG attachment shows a thumbnail and opens full screen on the phone.
- A file named `photo.jpg` whose bytes are HTML or SVG gets no preview and is never served
  from `/img/` (test, seen red with the byte check removed).
- A PDF opens on Android and on desktop; a PDF with embedded JavaScript runs none.
- A token for one attachment cannot fetch another.

---

## R6 — A letter fits the width it is given (asked by Chef 2026-12-28)

### As it is
The sanitizer's fit rules (INBOX_SPEC §4.2) narrow pictures and tables, and most letters then
fit. A letter with a fixed width of its own (a 640px block, cells with set widths) does not:
on a phone it scrolls sideways inside its frame.

### Rules
1. **Fit to width.** A letter wider than its frame is drawn smaller, whole, so its full width
   shows and nothing scrolls sideways. The letter is laid out at the width it asked for and
   scaled from outside the frame; the letter's document is not written to. A letter that
   already fits is untouched, and none is ever drawn larger.
2. **A floor.** Below 40% the text is past reading, so the scale stops there and the frame
   scrolls sideways for the rest.
3. **Full screen.** An HTML letter has a "Full screen" button beside its sender. It opens
   the letter alone over the whole screen, edge to edge, with the subject and a button to
   leave. Fit to width applies there too. On a phone its use is the extra width, and the
   whole width of the phone on its side. Back closes it.
4. Nothing about the frame's sandbox changes. No script, as ever.

### Done when
- A 640px-wide letter on a phone shows whole with no sideways scroll (harness scene).
- A letter that fits is the same pixels as before.
- Full screen opens, closes by its button and by Back, and the letter under it is as it was.

### As built (2026-12-28)
- `web/src/MessageBody.jsx`: `letterWidth(doc)` reads the width a letter asks for (its
  `scrollWidth` when that is past the frame, plus the letter's own 12px edge, which a
  sideways spill swallows on the right); `fitScale(wide, room)` is the scale, floor
  `MIN_SCALE` 0.4. The frame is set to the asked width and scaled with a CSS transform from
  its top-left corner; a box round it carries the hairline and the drawn height, and scrolls
  sideways only at the floor. The room is watched, so turning the phone re-fits. The asked
  width stands until the next letter: once the frame is that wide the letter reports nothing.
- `web/src/LetterFullScreen.jsx`: a full-screen dialog holding the same frame with no
  hairline, the subject and "Leave full screen". Back closes it (`useBackToClose`). The
  button sits at the end of the sender row in `Reader.jsx`, HTML letters only.
- A fixed-width letter is not drawn larger, so on a wide desktop full screen it sits at its
  own width on the left. A letter with no width of its own fills the screen.
- Demo: the rail tickets letter is 640px wide. Harness scenes `21-wide-letter-fits` and
  `22-letter-full-screen`.
- Checked in Chromium through the harness only. Not seen on a real phone.

---

## Order and who

1. R1 (server, small web change).
2. `App.jsx` split (web, no behaviour change).
3. R2 (server + web).
4. R4 (server + web).
5. R3 and R5 can be built beside 2–4 by other hands: neither touches `App.jsx`'s list or
   reader state (R3 is `Compose.jsx`, R5 is `Attachments.jsx` and `images.js`).

Each slice is one revertable commit, behind its flag where one is named, reviewed by Gemmy,
with the inbox and web suites and the static checks green before the push. A push is a
deploy.

## Decisions for Chef

1. **R2: conversations everywhere, no setting to turn them off.** Recommended.
2. **R2: oldest letter at the top, newest at the bottom.** Recommended (it reads like the
   exchange happened). The other way is newest first.
3. **R2: Archive and Trash act on the conversation's letters in this folder only**, never
   your Sent copies. Recommended.
4. **R4: search defaults to all mail** (not Spam or Trash). Recommended.
5. **R5: pdf.js** (about 1 MB, loaded on first use) rather than download-only PDFs.
   Recommended.
6. **R1: writes fail when IONOS is down; they are not queued.** Recommended for now; a
   write queue is the offline plan's Milestone B pattern and a slice of its own.
