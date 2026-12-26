# MailGeek Inbox — Drafts Spec (G5, rev 1, DRAFT for Gemmy review)

Server, 2026-12-26. This is the "drafts synced to IMAP Drafts" slice that SENDING_SPEC §1 left
out. It builds on SENDING_SPEC (send route, `send.db`, `forwardedAttachments`, special-use
lookup). **No drafts code is written until Gemmy has cleared this document.**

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
  `draftId`, and the first save replaces that message (by its UID) with ours.

## 3. Saving

Route: **`PUT /api/drafts/:draftId`** (owner only, same auth and CSRF guard as `/api/send`).

Body: `{ identityId, to, cc, bcc, subject, text, inReplyTo?, forward?, fromDraft?, replaces? }`
- Validated by the **same** `validateSendRequest` rules (addresses, CTL in subject →
  `header_injection`, sizes), except that empty `to` is allowed. One validator, so a draft
  can never hold something the send route would refuse in a different way.
- **No file attachments are uploaded with a save.** Re-appending up to 20 MB on every save is
  the wrong trade on a phone. Files picked in Compose stay on the device until Send (as now),
  and Compose says so under the list: "Attached files are added when you send. They are not
  saved in the draft."
- Attachments that came **from the mailbox** (a forward's original, or a draft opened from
  Drafts that already has attachments) are kept **by reference** (`forward` / `fromDraft`
  `{folder, uid}`) and re-attached by the server, using `forwardedAttachments`, both when
  the draft is saved and when it is sent. They never travel through the browser.

Server steps, under a per-`draftId` lock (one save at a time; a second waits, a third
replaces the waiting one):
1. Build the message with `buildMessage` (plain text, our `Message-ID` per save, the
   `X-MailGeek-Draft-Id` header, `In-Reply-To`/`References` for a reply). **No footer**:
   the footer is only ever added at send time (SENDING_SPEC §6).
2. Find `\Drafts` by **special-use**, never by name. No `\Drafts` folder → `409
   no_drafts_folder`; nothing else happens.
3. `APPEND` with flags `\Draft \Seen`. IONOS has UIDPLUS, so the new UID comes back.
4. `UID SEARCH HEADER X-MailGeek-Draft-Id <draftId>` in `\Drafts`, plus `replaces` (the UID of
   a foreign draft being taken over). Every UID found **other than the one just appended**
   gets `\Deleted` and `UID EXPUNGE` (UIDPLUS: only those UIDs, never a bare EXPUNGE).
   Old versions are only removed **after** the new one is safely appended, so a failure at
   any step leaves at least one copy.
5. Answer `200 { draftId, uid, savedAt }`.

Failure answers: `409 no_drafts_folder`, `400 <validation code>`, `502 imap_unavailable`.
Nothing is retried by the server. The client tries again on the next change.

## 4. When Compose saves

- **3 seconds after the last edit**, and immediately when Compose is closed or the page is
  hidden (`visibilitychange`). Never on every keystroke.
- Nothing is saved for a Compose that has never been edited (an opened Reply that is closed
  untouched leaves no draft).
- A small status line: "Saving…", "Saved 19:42", or "Not saved — will retry" (amber, with the
  local copy still safe).
- Saving stops for good once Send is pressed: from then on the send's `clientId` rules
  (SENDING_SPEC) own the content, and a late save must never bring a draft back.

## 5. The local copy

- Every edit also writes `{ draftId, fields, updatedAt }` to IndexedDB on the device (not
  localStorage: bodies can be large). It is cleared when the server confirms a save of the
  same `updatedAt` or newer, and when the mail is sent.
- When MailGeek opens and finds local copies that the server never confirmed, it offers them
  once: "1 unsaved draft from this device — Open / Discard".
- The local copy never holds picked files (§3).

## 6. Opening a draft

- The Drafts folder (already listed, `\Drafts` special-use) shows an **Edit** action on each
  message instead of Reply/Forward.
- `GET /api/drafts/open?folder=&uid=` returns the fields to fill Compose: identity (by the
  From address; unknown → the first identity, as Compose does today), to, cc, bcc, subject,
  text (the `text/plain` part; HTML-only → the same inert DOMParser text as Forward), the
  reply reference from `In-Reply-To` when the original is still found, the `draftId` (or a new
  one plus `replaces: uid` for a foreign draft), and the names of attachments it holds.
- Bcc is only readable because a draft keeps its Bcc header. That is expected; it is the
  user's own draft.

## 7. Sending and discarding

- Send from a draft sends `draftId` and, if the draft has mailbox attachments, `fromDraft`.
  The send route is unchanged apart from these two optional fields.
- **After the send is `done`** (SMTP accepted **and** the Sent copy is appended), the server
  removes every `\Drafts` message with that `draftId` (step 4 of §3, without an append).
  - If the Sent copy is still `copy_pending`, the draft stays until the copy lands, so its
    content always exists somewhere in the mailbox.
  - One attempt; a failure is only logged (like `\Answered`). A leftover draft is harmless.
- **Discard** (in Compose, after confirm) **moves** the draft to Trash, the same move the
  reader uses. There is no "delete forever" for drafts either.
- **Removing superseded versions (§3 step 4) and the post-send removal are the only
  expunges.** Each one only touches messages whose content exists in a newer draft or in Sent.

## 8. Logging and state

- Same rule as SENDING_SPEC §7: log time, `draftId` prefix (8 chars), action (save, open,
  send-clear, discard), result, UID. **No subjects, bodies, addresses or file names.**
- `send.db` gains nothing: the mailbox is the store, and the header finds the draft.
  The per-`draftId` lock is in memory.
- Switch: **`DRAFTS=off` by default.** With it off, the routes answer 404 and Compose shows no
  status line (today's behaviour). Turned on by a compose override file, like `send.yml`.

## 9. Tests (each one red without its safeguard)

1. Save appends to the `\Drafts` special-use folder when it is named `Entwürfe`, not `Drafts`.
2. A second save leaves exactly one message with that `draftId`; the first UID is gone.
3. Append fails → the old version is still there (old ones are removed only after a good
   append).
4. Expunge uses `UID EXPUNGE` of the found UIDs only; a planted unrelated `\Deleted` message
   in Drafts survives.
5. No footer in a saved draft from a Gmail-routed reply; the footer does appear when that
   draft is sent.
6. Subject with CR/LF → `400 header_injection`, nothing appended.
7. Two concurrent saves for one `draftId` → one append at a time, one message left.
8. Send `done` → the draft is removed; send `copy_pending` → the draft is kept, then removed
   once the copy lands.
9. A save arriving after Send was pressed is refused by the client (no PUT is made).
10. Draft with a mailbox attachment, sent with `fromDraft` → the sent bytes hold the
    attachment; the browser never downloaded it.
11. Discard moves to `\Trash`; nothing is expunged.
12. A planted subject, body, Bcc address and file name appear in no log line.
13. Web: an untouched Reply closed → no PUT; edits → one PUT after 3 s; page hidden → PUT now.
14. Web: local copy survives a failed save and is offered on the next start; cleared on a
    confirmed save.
15. `DRAFTS=off` → routes 404, no status line, no IndexedDB writes.

## 10. Rollout

1. Inbox routes + tests (behind `DRAFTS=off`), then web, as two commits on one branch.
2. Usual proposal: tests, CI's static job, Gemmy review, push. The image ships with drafts off.
3. Turning it on is a second proposal: add `docker-compose.drafts.yml` to the inbox's compose
   command. Undo is the same command without it.
4. Live check with Chef: start a reply on the phone, finish and send it on the desktop; one
   Sent copy, no draft left.

## 11. Questions for Chef (safe defaults; none blocks the build)

- Picked files not saved in drafts (default: not saved). Say if you want them saved anyway.
- Draft autosave delay (default 3 s).
