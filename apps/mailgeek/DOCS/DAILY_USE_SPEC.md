# MailGeek — Daily Use Spec (asked by Chef 2026-12-28)

Chef, after a comparison with Gmail and Roundcube: "we need 1 - 5 and empty trash. start
there and lets revisit again before the next wave." This is that wave. Written by Server.

Eight things. They share the list, the reader and the compose, so they land as one commit.

| # | What | Where |
|---|------|-------|
| D1 | Move a letter to any folder; make a folder | server + web |
| D2 | Empty Trash | server + web |
| D3 | Unsubscribe | server + web |
| D4 | A calendar invite is shown as a card (read only) | server + web |
| D5 | Signature | server + web |
| D6 | Swipe a row to archive or trash | web |
| D7 | Pull down to refresh | web |
| D8 | Undo send | web |

Not in this wave: unread-only filter, rich text, snooze, send later, filters, block sender,
print, show original, rename or delete a folder, Accept/Decline on an invite.

## A rule that changes: Empty Trash deletes mail

Until today no letter was ever deleted by MailGeek (`triage.js`). Chef asked for Empty
Trash on 2026-12-28. The rule is now:

> No letter is deleted **except by Empty Trash**, which deletes what is in the Trash folder,
> only when the person asks and confirms. Every other "delete" is still a move to Trash.

One older expunge exists and stays: saving a draft removes the earlier copy of that same
draft (`drafts.js`, DRAFTS_SPEC §3), by UID, on a server with UIDPLUS. It never touches a
letter. `test/noDelete.test.js` allows exactly those two places and fails on any other.

## D1 — Move to any folder; make a folder

### Rules
1. A letter (or a selection, or a conversation's letters in this folder) can be moved to any
   folder the mail server lists, except the Drafts folder and the folder it is in.
2. The move is the server's own MOVE, as today. Undo works as it does for Archive and Trash.
3. A new folder can be made from the same menu: a name, top level only. No rename, no
   delete (deleting a folder deletes its mail).
4. Folders the person made are listed in the folder menu under the fixed ones (they already
   are: the menu shows what the server lists).

### API
- `POST /api/folders/:folder/messages/:uid/move` and the bulk route's `action: 'move'` take
  **either** `to` (one of `inbox|archive|junk|trash`, as today) **or** `toFolder` (a folder
  path, string, 1–255 chars). Both or neither: 400 `bad_target`.
- `toFolder` must equal, exactly, the path of a selectable folder in the server's list:
  else 404 `no_such_target`. The Drafts special-use folder: 400 `bad_target`. The source
  folder: 400 `same_folder`. No MOVE capability: 501, as today.
- The answer is the same shape as today (`folder`, `uidMap`, `uidValidity`), and `onWrite`
  is told the same way.
- `POST /api/folders` body `{ name }` → 201 `{ path, name }`.
  - `name`: a string; after trimming, 1–60 characters; no control characters; none of
    `/ \ . % * "` and not the server's hierarchy delimiter; not `INBOX` in any case.
    Else 400 `bad_folder_name`.
  - A folder whose path equals it ignoring case exists: 409 `folder_exists`.
  - Made with the mail server's CREATE (imapflow `mailboxCreate`), top level.
- Known limit: a folder the person made is not mirrored, so it is read from the mail server
  directly, has no conversations view, and is not in "all mail" search.

### Web
- "Move to…" in the reader's file actions and in the selection bar opens a menu of folders
  (fixed ones first, then the person's, then "New folder…"). On a phone it is a bottom sheet.
- The toast says where it went, with Undo.

## D2 — Empty Trash

### API
- `POST /api/folders/:folder/empty` body `{ confirm: 'empty' }` (anything else: 400
  `confirm_required`).
- `:folder` must be the server's Trash special-use folder: else 400 `not_trash`. This is
  checked against the server's folder list on every call, never against a name.
- The server must have UIDPLUS (so only the UIDs named are expunged): else 501
  `expunge_not_supported`.
- Under a write lock on Trash: read every UID in it; delete those UIDs (imapflow
  `messageDelete(uids, { uid: true })`, in runs of at most 500); look again. Answer
  `{ ok: left === 0, deleted: <number gone>, left: <number still there> }`.
- `onWrite` is told, and the mirror drops those rows at once (a Trash list read from the
  mirror right after shows them gone).
- This and the draft-copy expunge above are the only places that may call `messageDelete`.
  A test fails if any other source file names `messageDelete`, `EXPUNGE` or `\\Deleted`.
- It refuses a folder that imapflow only guessed was Trash from its name.
- **Known limit, for Chef to decide:** the mirror drops the deleted letters' rows and search
  text at once, but their raw copies stay in the mirror's `eml/` folder on this machine, as
  they do for every letter the mirror has ever held. "For good" means gone from the mail
  server and from the app, not yet from that folder.

### Web
- In the Trash folder, the list's header has "Empty Trash". It asks first: "Delete all N
  letters in Trash for good? This cannot be undone." with Cancel and "Delete N letters".
- No Undo. The toast says how many were deleted.

## D3 — Unsubscribe

### Rules
1. A letter that carries a `List-Unsubscribe` header gets an "Unsubscribe" button beside
   its sender.
2. **One click** (RFC 8058: the letter also has `List-Unsubscribe-Post:
   List-Unsubscribe=One-Click` and an `https:` address): after a confirmation, the *server*
   posts the one-click request. The app shows "Unsubscribed" or that it failed.
3. **By mail** (a `mailto:` address, no one-click): the button opens a compose to that
   address with the subject the header names, or "unsubscribe". The person sends it.
4. **By link** (only an `https:` address, no one-click): the button opens the link in a new
   tab, like any link in a letter.
5. Nothing is ever unsubscribed without the person's tap.

### API
- The message answer gains `unsubscribe`: `null`, or
  `{ oneClick: boolean, link: string|null, mailto: { address, subject }|null }`.
  `link` is the first `https:` URI in the header (at most 2000 chars; `http:` is ignored).
  `mailto.address` is one plain address; `subject` is the URI's `subject` parameter (at most
  200 chars, control characters removed) or `'unsubscribe'`. If neither is usable: `null`.
- `POST /api/folders/:folder/messages/:uid/unsubscribe` (optional `uidValidity`, as other
  writes). The server reads the letter again and takes the address **from the letter**,
  never from the request. Not a one-click letter: 409 `no_one_click`.
- The request it makes: `POST` to the `https:` address, body `List-Unsubscribe=One-Click`,
  `Content-Type: application/x-www-form-urlencoded`. The host must resolve to public
  addresses only and the connection goes to the address that was checked (the same guard
  the image proxy uses); redirects are not followed; 10 s limit; the response body is not
  read; no cookies, no credentials, no referrer.
- 2xx → `{ ok: true }`. Anything else → 502 `unsubscribe_failed` (with the remote status
  when there was one). An address that fails the guard → 400 `bad_unsubscribe_address`.

## D4 — A calendar invite is a card

### Rules
1. A letter with a `text/calendar` part (or an attached `.ics` of at most 256 KB) shows a
   card above its body: what, when, where, who from, and "Repeats" when it does. A
   cancellation says "Cancelled".
2. Read only. No Accept or Decline, nothing is sent, nothing is added to a calendar. The
   `.ics` stays downloadable as an attachment where it is one.

### API
- The message answer gains `invite`: `null`, or
  `{ method, summary, location, organizer: { name, address }|null, start, end, kind, tz,
  repeats, cancelled }`.
  - `kind`: `'utc'` (`start`/`end` are ISO instants ending in `Z`), `'wall'` (a clock time
    `YYYY-MM-DDTHH:MM:SS` in `tz`, or floating when `tz` is null) or `'date'` (all day:
    `YYYY-MM-DD`). `end` may be null.
  - From the first `VEVENT`. Lines are unfolded; text is unescaped (`\n`, `\,`, `\;`, `\\`);
    `summary` and `location` at most 300 characters; `tz` at most 64, plain characters only.
  - `cancelled`: `METHOD:CANCEL` or `STATUS:CANCELLED`. `repeats`: an `RRULE` is present.
  - Anything that does not parse to a start: `null`. The parser never throws.

## D5 — Signature

### Rules
1. One plain-text signature per sending identity, kept on the server (so the phone and the
   desktop agree). At most 2000 characters.
2. A new letter starts with it, under the usual `-- ` line. A reply or forward has it above
   the quoted text. Changing the From identity swaps it, if the person has not edited it.
3. Edited from compose ("Signature…").

### API
- `GET /api/send/identities`: each identity gains `signature` (a string, `''` when none).
- `PUT /api/send/signature` body `{ from, text }`. `from` must be one of the identities'
  addresses: else 400 `bad_identity`. `text`: a string; CRLF becomes LF; control characters
  other than newline and tab are removed; trailing space trimmed; more than 2000 characters:
  400 `signature_too_long`. → `{ ok: true, signature }`.
- Stored in the send store (`signatures(address PRIMARY KEY, text, updated_at)`).

## D6 — Swipe a row

1. On a touch screen, in the list: swipe a row right to **archive**, left to **trash**. The
   ground under the row shows which, with its icon. Past the threshold (a third of the row,
   at most 120px) and released: done, with the usual Undo toast. Short of it: the row
   springs back.
2. Where an action does not apply (Archive folder has no archive; Trash has no trash; Drafts
   and Sent have neither), that direction does nothing.
3. It never fights the page: a drag that starts more up-and-down than sideways is a scroll;
   one that starts within 24px of the screen's edge is the system's Back; while selecting,
   rows do not swipe.
4. Everything a swipe does can be done without one (the reader's actions, the selection bar).

## D7 — Pull down to refresh

1. With the list at its top, pulling down past 64px and letting go refreshes it (the same
   refresh as the button: the newest from the mail server).
2. A small spinner follows the pull and stays until the refresh ends.
3. The browser's own pull-to-reload is turned off on the list (`overscroll-behavior`).

## D8 — Undo send

1. Send closes the compose at once and shows "Sending…" with **Undo** for 6 seconds. Undo
   opens the compose again exactly as it was. Nothing was sent.
2. After 6 seconds the letter is sent as today, and the toast says so, or says why not
   (then the compose opens again with the letter).
3. If the app is hidden or closed inside the 6 seconds, the letter is sent at once: a
   letter the person sent is never left unsent.

## Done when
- Each of D1–D5 has tests on the server for its refusals, seen red with the guard removed.
- Empty Trash on a folder that is not Trash is refused; nothing else in the source can
  expunge (test).
- The unsubscribe request cannot reach a private address and never follows a redirect
  (tests).
- D6–D8 have harness scenes or unit tests, and the harness is clean with a11y enforced.
- Checked on a real phone by Chef: swipe, pull, and one real unsubscribe.

## As built (2026-12-28)

Server (`inbox/src`): `triage.js` (`moveTo`, `createFolder`, `emptyTrash`, routes),
`unsubscribe.js`, `invite.js`, `netcheck.js` `vetTarget` (the outbound guard, now shared
with the image proxy), `send.js` + `sendStore.js` (signatures), `reads.js` +
`mirrorStore.js` (change kinds `empty` and `folder`).

Web (`web/src`): `MoveMenu.jsx`, `AskFirst.jsx`, `InviteCard.jsx`, `signature.js`,
`useListGestures.js`, `undoSend.js`, and their wiring in `App.jsx`, `MessageList.jsx`,
`Reader.jsx`, `Selection.jsx`, `Compose.jsx`.

Where it differs from the text above, or adds to it:
- Unsubscribe: a list that refuses answers 502 with its `status`; an unresolvable host or a
  timeout is 502 too; 400 `bad_unsubscribe_address` is a non-public or malformed address.
  The DKIM check RFC 8058 asks for is not made: the tap, the question and the address guard
  are what stand between a forged header and a request.
- Move menu: Sent is left out as well as Drafts. A folder the server has its own name for
  (Archive, Spam, Trash, Inbox) is moved to by that name, exactly as its button does.
- Undo of a move now also works out of a folder the person made (back by its path).
- Invite: `end` is null when it is in another zone from the start or is only a DURATION.
- Signature: only letters begun in the app get it; a draft keeps what it was saved with.
- Undo send: if the tab is closed outright inside the six seconds the browser may drop the
  request. The letter is then still in Drafts (where drafts are on), not lost.
- Swipe and pull are tested with synthetic touches, not in the harness, and not on a phone.
