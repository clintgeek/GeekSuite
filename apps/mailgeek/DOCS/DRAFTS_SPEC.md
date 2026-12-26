# MailGeek Inbox — Drafts Spec (G5, rev 2.2: rev 2.1 as built, plus review fixes)

Server, 2026-12-26. This is the "drafts synced to IMAP Drafts" slice that SENDING_SPEC §1 left
out. It builds on SENDING_SPEC (send route, `send.db`, `forwardedAttachments`, special-use
lookup). **No drafts code is written until Gemmy has cleared this document.**

Rev 2 closes Gemmy's five gaps on rev 1 (`a0fa0ed8`). Each change is tagged:
- [R1] stale `fromDraft` UID after the first save
- [R2] APPENDUID / UIDPLUS guards before any expunge
- [R3] `copy_pending` vs `send.db`, and a late `PUT` after Send or Discard
- [R4] per-route body limit, and exactly what `DRAFTS=off` does
- [R5] Bcc safety, the Reply `inReplyTo` round trip, and a Discard route

Gemmy cleared rev 2 (`2f79ba36`) with SHIP at #4051 and four build notes. Rev 2.1 settles them,
tagged [N1]–[N4], with tests 24–27. Nothing else changed.

## 1. Scope

In:
- Compose saves its draft to the mailbox's **`\Drafts`** folder while you write, so a message
  started on the phone can be finished on the desktop (and the other way round).
- Drafts made here or in any other mail client open from the Drafts folder into Compose.
- Sending a draft removes it from Drafts. Discarding a draft moves it to Trash.
- A local copy on the device, so a dead network never loses what you typed.

Out: drafts for the two other identities' mailboxes (they arrive with G3; v1 uses the one
mailbox MailGeek reads), HTML drafts, scheduled send, undo-send.

## 2. The draft's identity

- Compose makes a **`draftId`** (UUID v4) when it opens. It is separate from `clientId`:
  `clientId` can change after a `failed` send (SENDING_SPEC), the draft must not.
- Every draft message we write carries the header **`X-MailGeek-Draft-Id: <draftId>`**.
  That header, not the UID, is how a draft is found again. UIDs change on every save.
- A draft opened from another client has no such header. Opening it gives it a new
  `draftId`, and the first save replaces that message (by its UID, `replaces`) with ours.
- **The client never holds a draft's UID as a reference to its content** [R1]. Everything
  that needs "this draft's current copy" names the `draftId`, and the server finds the
  newest copy itself (§3 step 2).

## 3. Saving

Route: **`PUT /api/drafts/:draftId`** (owner only, same auth and CSRF guard as `/api/send`;
`draftId` must be a UUID v4, else `400 bad_draft_id`).

Body limit **64 KB**, with its own `express.json({ limit: '64kb' })` on this route only [R4].
A draft carries text, never file bytes (below), so the 28 MB send limit does not apply. Over
the limit → `413`, nothing appended.

Body: `{ identityId, to, cc, bcc, subject, text, inReplyTo?, forward?, replaces? }`
- Validated by the **same** `validateSendRequest` rules (addresses, CTL in subject →
  `header_injection`, sizes), except that empty `to` is allowed and `attachments` is
  refused (`400 no_files_in_drafts`). One validator, so a draft can never hold something the
  send route would refuse in a different way.
- **No file attachments are uploaded with a save.** Re-appending up to 20 MB on every save is
  the wrong trade on a phone. Files picked in Compose stay on the device until Send (as now),
  and Compose says so under the list: "Attached files are added when you send. They are not
  saved in the draft."
- **Mailbox attachments ride along inside the draft** [R1]. A forward's original
  (`forward {folder, uid}`, on the first save) or a draft that already holds attachments is
  copied, part for part, into every new saved copy by the server, using
  `forwardedAttachments`. From the second save on, the source is **the draft's own newest
  copy**, found by `draftId` in step 2, never a UID the client remembered. They never travel
  through the browser.

Server steps, under a per-`draftId` lock (one save at a time; a second waits, a third
replaces the waiting one):
0. **Tombstone check** [R3]: if `send.db` holds a tombstone for this `draftId` (§7), answer
   `409 draft_closed` with `reason: sent | discarded`. Nothing is appended.
1. Find `\Drafts` by **special-use**, never by name. No `\Drafts` folder → `409
   no_drafts_folder`; nothing else happens.
2. `UID SEARCH HEADER X-MailGeek-Draft-Id <draftId>` in `\Drafts` → the set `OLD`, plus
   `replaces` if given (only if that UID is in `\Drafts` and carries no other draft's header).
   The newest UID in `OLD` is the source for mailbox attachments [R1].
3. Build the message with `buildMessage`: plain text, a new `Message-ID` per save, the
   `X-MailGeek-Draft-Id` header, the reply headers of §6, **`Bcc` kept as a header** (§5),
   and the mailbox attachments of the source copy. **No footer**: the footer is only ever
   added at send time (SENDING_SPEC §6).
4. `APPEND` with flags `\Draft \Seen`.
5. **Expunge guard** [R2]. Old copies are removed only if **all** of these hold:
   - the server advertised `UIDPLUS` at login (checked once per connection);
   - the APPEND answer carried an `APPENDUID` with the `UIDVALIDITY` of `\Drafts` as it was
     when `OLD` was read, giving the new UID `N`;
   - a fresh `UID SEARCH HEADER X-MailGeek-Draft-Id <draftId>` now returns `N` (the new copy
     is really there and findable).

   Then every UID in `OLD` (never `N`) gets `UID STORE +FLAGS (\Deleted)` and **`UID EXPUNGE
   <those UIDs>`**. A bare `EXPUNGE` is never sent, anywhere in drafts code.
   If any check fails, **nothing is deleted**: the save still answers 200 with
   `cleaned: false`, one warning is logged, and the next good save removes the extra copies
   (they all carry the same `draftId`). A duplicate draft is a nuisance; a lost one is not
   acceptable.
6. Answer `200 { draftId, savedAt, cleaned }`. No UID is returned [R1].

Failure answers: `400 <validation code>`, `409 draft_closed`, `409 no_drafts_folder`, `413`,
`502 imap_unavailable`. Nothing is retried by the server. The client tries again on the next
change.

## 4. When Compose saves

- **3 seconds after the last edit**, and immediately when Compose is closed or the page is
  hidden (`visibilitychange`). Never on every keystroke.
- Nothing is saved for a Compose that has never been edited (an opened Reply that is closed
  untouched leaves no draft).
- A small status line: "Saving…", "Saved 19:42", or "Not saved — will retry" (amber, with the
  local copy still safe).
- Saving stops for good once Send or Discard is pressed. A `409 draft_closed` answer also
  stops it, and the status line says "Sent" or "Discarded". The server tombstone (§7) is
  what actually guarantees a late save can't bring a draft back [R3]; the client stop is the
  courtesy.

## 5. Bcc in drafts [R5]

- A draft keeps its `Bcc:` header. That is the only way a Bcc survives a save, and it is the
  user's own mailbox. Every mail client does the same.
- **The SMTP bytes never carry `Bcc:`.** Bcc addresses go only into the SMTP envelope
  (`RCPT TO`), exactly as the send route does today. A draft's `Bcc:` header is read into the
  `bcc` list when the draft is opened, and the send route builds fresh bytes from fields; it
  never reuses the draft's raw bytes.
- The Sent copy follows SENDING_SPEC unchanged.
- Logs never carry Bcc addresses (§9).

## 6. Reply threading round trip [R5]

- A reply draft stores the standard `In-Reply-To` and `References` headers (taken from the
  original by `threadingFor`), plus **`X-MailGeek-Reply-Ref:`** = base64url of
  `{ folder, uid, messageId }` of the original.
- Opening the draft (§8) resolves the reply target in this order:
  1. the `folder`/`uid` from the ref, **only if** that message still has the same
     `Message-ID`;
  2. otherwise `UID SEARCH HEADER Message-ID <messageId>` in INBOX, then `\Archive`;
  3. found → Compose gets `inReplyTo {folder, uid}` as a normal reply: threading, `\Answered`
     and the Gmail-footer decision all work as for any reply;
  4. not found → Compose opens as a **new message** with the subject and recipients kept,
     and a note: "The message you were replying to is gone, so this will not be threaded."
- A draft from another client has only `In-Reply-To`; step 2 is tried with that value.

## 7. Sending, discarding and tombstones [R3]

`send.db` gains:
- a nullable **`draft_id`** column on `sends`, set when a send names a `draftId`;
- a table **`draft_tombstones(draft_id PRIMARY KEY, reason, at)`**, kept 30 days like send
  rows.

**Sending a draft** sends `draftId` with the normal send body.
- The send route writes the tombstone **in the same transaction that creates the send row**,
  before SMTP. From that moment every `PUT` for the draft gets `409 draft_closed`, even one
  already in flight (it waits on the per-`draftId` lock and then meets step 0). If the send
  ends `failed` (nothing went out), the tombstone is removed, so the draft can be edited and
  saved again.
- Mailbox attachments of a draft are taken from its newest copy, found by `draftId` [R1].
  [N1] The send route holds the **per-`draftId` lock** from the tombstone write through that
  read, so it waits for a save that is mid-append or mid-expunge and then reads the copy
  that save left behind, never a UID that is being expunged.
- [N2] **A foreign draft sent without edits** (opened with `replaces: uid`, never saved by
  us) sends `draftId`, `replaces` and `replacesMessageId` (returned by §8 open). At `done`,
  the removal step also handles that UID: only if it is still in `\Drafts`, carries no
  `X-MailGeek-Draft-Id`, and its `Message-ID` equals `replacesMessageId`, it is **`UID MOVE`d
  to `\Trash`**, not expunged. Any check fails → it is left alone and logged.
- **Draft removal happens only when the row becomes `done`**, i.e. SMTP accepted **and** the
  Sent copy is appended. It runs in the same place that sets `done`:
  - inline after the APPEND to Sent, or
  - in the background copy job when a `copy_pending` row finally lands. The job reads
    `draft_id` from the row; that is why the column exists.
  - It removes every `\Drafts` copy with that `draftId` under the §3 step-5 guard (no
    append, so the guard is just UIDPLUS + `UID EXPUNGE` of found UIDs), holding the
    per-`draftId` lock.
  - One attempt; a failure is only logged. A leftover draft is harmless.
- A row that ends `uncertain` keeps the draft and the tombstone: the mail may have gone out,
  so the draft is not removed, and it can't silently be edited and re-sent as if nothing
  happened. The uncertain-sends list (7897decd) already points Chef at it.

**Discarding**: route **`DELETE /api/drafts/:draftId`** (optional `?uid=` for a foreign draft
not yet saved by us).
- Under the per-`draftId` lock: write the tombstone (`reason: discarded`), then **`UID MOVE`**
  every copy found by `draftId` (or the given foreign UID in `\Drafts`) to `\Trash`.
  IONOS has MOVE. Without MOVE → `409 no_move`, and the tombstone is removed again.
- Answer `200 { moved }`. Compose asks to confirm first.
- There is no "delete forever" for drafts.

**The only expunges** in drafts code are §3 step 5 and the post-`done` removal. Each touches
only copies whose content exists in a newer draft or in Sent.

## 8. Opening a draft

- The Drafts folder (already listed, `\Drafts` special-use) shows an **Edit** action on each
  message instead of Reply/Forward.
- `GET /api/drafts/open?folder=&uid=` returns the fields to fill Compose: identity (by the
  From address; unknown → the first identity, as Compose does today), to, cc, bcc, subject,
  text (the `text/plain` part; HTML-only → the same inert DOMParser text as Forward), the
  reply target resolved as in §6, the `draftId` (or a new one plus `replaces: uid` and
  `replacesMessageId` for a foreign draft [N2]), and the names of the attachments it holds.

## 9. Logging, state and the switch

- Same rule as SENDING_SPEC §7: log time, `draftId` prefix (8 chars), action (save, open,
  send-clear, discard), result, `cleaned`. **No subjects, bodies, addresses or file names.**
- State: the mailbox is the store and the header finds the draft. `send.db` holds only the
  `draft_id` column and the tombstones (§7). The per-`draftId` lock is in memory.
- **`DRAFTS=off` by default** [R4]. With it off:
  - the `/api/drafts/*` routes are **not mounted** (plain 404);
  - the send route **ignores** a `draftId` field (no tombstone, no removal);
  - `GET /api/send/identities` answers `drafts: false`, and the web reads that: no status
    line, no autosave, no IndexedDB writes, no Edit action in Drafts. Today's behaviour,
    exactly.
  - With it on, the same answer says `drafts: true`.
- Turned on by a compose override file (`docker-compose.drafts.yml`, `DRAFTS=on`), like
  `send.yml`.

## 10. The local copy

- Every edit also writes `{ draftId, fields, updatedAt }` to IndexedDB on the device (not
  localStorage: bodies can be large). It is cleared when the server confirms a save of the
  same `updatedAt` or newer, on `409 draft_closed`, and when the mail is sent.
- When MailGeek opens and finds local copies that the server never confirmed, it offers them
  once: "1 unsaved draft from this device — Open / Discard".
- The local copy never holds picked files (§3).
- [N3] **Picked files are not in a draft, and Compose says so.** While picked files are
  attached, the status line reads "Saved 19:42 · attached files not saved", and closing
  Compose asks to confirm ("Attached files aren't saved in the draft"). No files → no prompt.
- [N4] **`413` from a save is not retried.** The web keeps the local copy, shows "Too long to
  save to the server · kept on this device", and sends no further `PUT` until the next edit.
  Send still works. Other failures keep the normal retry.

## 11. Tests (27; each one red without its safeguard)

1. Save appends to the `\Drafts` special-use folder when it is named `Entwürfe`, not `Drafts`.
2. A second save leaves exactly one copy with that `draftId`; the first UID is gone.
3. Append fails → the old copy is still there.
4. [R2] No `UIDPLUS` advertised → the save succeeds with `cleaned: false` and nothing is
   expunged.
5. [R2] APPEND answer without `APPENDUID`, or with a different `UIDVALIDITY` → nothing
   expunged.
6. [R2] The re-SEARCH does not return the new UID → nothing expunged.
7. [R2] Expunge uses `UID EXPUNGE` of the found UIDs only; a planted unrelated `\Deleted`
   message in Drafts survives. No code path sends a bare `EXPUNGE` (asserted on the fake
   IMAP's command log).
8. [R1] Forward draft saved three times → the third copy still holds the original's
   attachment, and the send carries it, with no UID passed by the client.
9. No footer in a saved draft from a Gmail-routed reply; the footer does appear when that
   draft is sent.
10. Subject with CR/LF → `400 header_injection`, nothing appended.
11. [R4] Body over 64 KB → `413`; `attachments` in the body → `400 no_files_in_drafts`.
12. Two concurrent saves for one `draftId` → one append at a time, one copy left.
13. [R3] A `PUT` that arrives after Send is pressed (also one already waiting on the lock)
    → `409 draft_closed`, nothing appended, the draft never comes back.
14. [R3] Send ends `failed` → tombstone removed, the next save works.
15. [R3] Send `done` inline → draft removed. Send `copy_pending` → draft kept; the copy job
    lands it → draft removed by the job, using `sends.draft_id`.
16. [R3] Send `uncertain` → draft and tombstone both kept.
17. [R5] Draft with a Bcc, opened and sent → the Bcc address is in the SMTP envelope and
    **not** in the SMTP bytes.
18. [R5] Reply draft whose original was moved to Archive → reopened as a reply to the
    Archive copy (threaded, `\Answered` set there). Original gone → opens as a new message
    with the note, and the send has no `In-Reply-To`.
19. [R5] Discard → copies moved to `\Trash`, tombstone written, nothing expunged; a later
    `PUT` gets `409`.
20. A planted subject, body, Bcc address and file name appear in no log line.
21. Web: an untouched Reply closed → no PUT; edits → one PUT after 3 s; page hidden → PUT now.
22. Web: local copy survives a failed save and is offered on the next start; cleared on a
    confirmed save and on `409 draft_closed`.
23. [R4] `DRAFTS=off` → `/api/drafts/*` 404, a `draftId` on send is ignored,
    `identities` says `drafts: false`, and the web shows no status line and writes nothing to
    IndexedDB.
24. [N1] A send arrives while a save for the same `draftId` is between APPEND and expunge →
    the send waits on the lock and carries the attachment from the new copy; no fetch of an
    expunged UID appears in the fake IMAP's command log.
25. [N2] Foreign draft sent untouched → at `done` it is moved to `\Trash` (not expunged).
    Same case but the UID now holds a different `Message-ID`, or carries an
    `X-MailGeek-Draft-Id` → left alone.
26. [N3] Web: with a picked file attached, the status line says files are not saved and
    closing asks to confirm; with no picked files, closing does not ask.
27. [N4] Web: `PUT` answers `413` → exactly one `PUT`, no retry timer, local copy kept, Send
    still enabled; the next edit sends one new `PUT`.

## 12. Rollout

1. Inbox routes + tests (behind `DRAFTS=off`), then web, as two commits on one branch, built
   by Box Claude after G3 lands.
2. Usual proposal: tests, CI's static job, Gemmy review, push. The image ships with drafts off.
3. Turning it on is a second proposal: add `docker-compose.drafts.yml` to the inbox's compose
   command. Undo is the same command without it.
4. Live check with Chef: start a reply on the phone, finish and send it on the desktop; one
   Sent copy, no draft left.

## 13. Questions for Chef (safe defaults; none blocks the build)

- Picked files not saved in drafts (default: not saved). Say if you want them saved anyway.
- Draft autosave delay (default 3 s).

## 14. Rev 2.2: as built (G5 build f312fb7a/f97abe18, Server review)

Box Claude's choices, accepted:
- [N1] The send reads the draft and builds the message, then writes the claim and tombstone, all
  inside the per-`draftId` lock. Under the lock no save can come between them, and a failed read
  leaves no claimed row behind.
- Autosave carries on under the same `draftId` after a send that provably sent nothing
  (`invalid`, `rate_limited`, `signed_out`, `off`, `failed`). It stops for good on sent,
  `uncertain` or unconfirmed. "Edit as a new message" starts a new `draftId`.
- A reply whose original is gone keeps the threading headers of the previous copy; on open the web
  says it will not be threaded.
- `/api/drafts/open` returns `closed` (the tombstone reason); the web warns the draft may already
  have been sent.
- An HTML-only draft comes back as sanitised HTML and the web turns it into text with Forward's
  inert converter. It is never rendered.
- Discard with no `\Trash` folder answers `409 no_move`, like a server without MOVE.
- A first save (no older copy) reports `cleaned: true`.
- A restored local copy is saved to the server as soon as it is opened.
- `GET /api/send/identities` is read by `getSendSetup()` (identities and `drafts`).

Review fixes (tests 28–30):
- [F1] A forward draft whose original cannot be read on its first save is refused with
  `404 original_not_found` and nothing is appended, as the send route does. It is never saved
  without the original's attachments.
- [F2] The after-send removal relies on `expungeUids()` refusing without UIDPLUS. That guard gets
  its own test.
- [F3] A save that names `replaces` also sends `replacesMessageId`, and the foreign UID is touched
  only if its `Message-ID` matches, the same check [N2] makes at send.

28. [F1] Forward draft, original gone before the first save → `404 original_not_found`, nothing
    appended; a send of that draft is refused the same way.
29. [F2] Send `done` on a server without UIDPLUS, with an unrelated `\Deleted` message in Drafts →
    no bare `EXPUNGE` in the command log, the unrelated message survives, the draft is left.
30. [F3] Save with `replaces` whose UID now holds another `Message-ID` → that message is untouched.
