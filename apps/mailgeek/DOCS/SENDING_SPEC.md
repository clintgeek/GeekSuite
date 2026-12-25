# MailGeek Inbox — Sending Spec (T6, rev 2, DRAFT for Gemmy + Codex review)

Server, 2026-12-25. Implements INBOX_SPEC phase 2 (§3.1, §3.3, §6, §7). **No sending code is
written until Gemmy (and Codex as second reviewer) have cleared this document.**
Rev 2 folds in Gemmy #3711 (6 points) and Codex #3709. Each change is tagged [G1]…[G6] or [C].

## 1. Scope

In: compose, reply, reply-all, forward (inline, with the original's attachments), file
attachments, send through IONOS SMTP per identity, the sent copy appended to Sent, and the
Gmail footer.
Out (later slice): drafts synced to IMAP Drafts, scheduled send, undo-send delay, signatures
with images, HTML compose. Compose is **plain text** in this slice; a reply quotes the
original as text.

The relay (`apps/mailgeek/backend`, `mailgeek` container) is **not** used. It sends as one
system mailbox for the suite's apps; Chef's mail goes out under his own logins (INBOX_SPEC §4).

## 2. Identities

An identity is `{ id, address, name, smtp: { host, port, user, passFile } }`. Its domain is the
part of `address` after the `@`.

- Defined in `/run/secrets/identities.json`, mounted read-only (host
  `~/.config/mailgeek/identities.json`). **The file itself must be mode 600** [G4], and so must
  every password file it names. It holds paths, never passwords.
- Validated at startup, each rule its own reason:
  - The `address` domain equals the `smtp.user` domain (IONOS sender rule).
  - Transport is TLS only [G4]: port 465 means `secure: true`; port 587 means
    `requireTLS: true`. Any other port, or TLS turned off, is refused. Certificates are verified
    (no `rejectUnauthorized: false`).
  - `id` is unique, and `name` has no CR, LF or NUL.
- **Fail closed, without taking the reader down** [C]: a missing file means sending is off; an
  invalid file means sending is off plus one error log line giving the reason. Either way
  `POST /api/send` answers `503 sending_off` or `503 sending_misconfigured`, the UI hides
  Compose, and reading mail is unaffected.
- **Starting set: clintgeek.com only.** Its SMTP login is the existing IMAP login. fussymonkey.dev
  and rallycenter.org are added once Chef has placed their password files (§10). Those values
  are Chef's; nobody on the team handles them.
- **Envelope sender** (`MAIL FROM`) = the identity's address [C]. `Sender:` is not set.

## 3. Choosing the identity for a reply

Header facts seen on real mail in the mirror on 2026-12-25 (only header names and domains
were read):

| Arrival path | Headers present (observed) |
|---|---|
| Direct to clintgeek.com | `Envelope-To` and `To` (clintgeek.com). No `Delivered-To`, no `X-Original-To`. |
| Forwarded by Gmail | `Delivered-To` (gmail.com), `X-Forwarded-To` (clintgeek.com), `X-Forwarded-For` (gmail.com + clintgeek.com addresses), `ARC-*`, a google.com `Received` hop. `Envelope-To` clintgeek.com. |
| fussymonkey.dev / rallycenter.org | **Not observed yet** (they don't forward in until phase 3). |

Every received header is **untrusted input** [C]. A header can only *choose among the
configured identities*; it can never add an identity, change the From, or add a recipient
without Chef seeing it.

`pickIdentity(headers, identities)` → `{ identityId, viaGmail }`, in order:
1. **viaGmail** only if **both** hold [G6]: `X-Forwarded-To` is exactly the clintgeek.com
   identity's address, **and** `Delivered-To` or `X-Forwarded-For` contains a gmail.com or
   googlemail.com address. → clintgeek.com, `viaGmail: true`.
2. The first address in `To`, then `Cc`, whose domain is that of a **verified** identity →
   that identity. Verified starts as clintgeek.com only [C]. fussymonkey.dev and rallycenter.org
   become verified when their first forwarded message has been checked against this table,
   which is a spec change. Until then a message to them defaults to clintgeek.com, and Chef
   switches by hand.
3. Otherwise clintgeek.com.

The compose screen always shows the From and lets Chef switch it.

**Reply recipients.** Reply goes to `Reply-To` if present, else `From`. Reply-all adds the
original `To` and `Cc`. Before the form is shown, the server removes **every configured identity
address** (Chef's own) and duplicates [G3]. All recipients are shown and editable; nothing is
sent without Chef pressing Send. A hostile `Reply-To` can at most pre-fill an address Chef can
see.

## 4. The send route

`POST /api/send`, JSON: `{ clientId, identityId, to[], cc[], bcc[], subject, text, noFooter?, inReplyTo?: {folder, uid}, forward?: {folder, uid}, attachments[]: {filename, contentType, base64} }`.

- Behind `authGated` + `ownerOnly` + the global CSRF Origin guard, like every write route.
- **Body limit is per route** [G4]: the global `express.json({ limit: '16kb' })` stays as it is.
  This route alone mounts `express.json({ limit: '28mb' })` (20 MB of attachments as base64).

**Validation, before anything is stored or sent** (400, each with its own code; a 400 uses no
quota):
- `identityId` must exist. The From is built from the identity; any `from` field is ignored.
- Recipients: 1–50 in total across to + cc + bcc. Each must parse as one plain address
  (`addr-spec`), with a display name of up to 200 characters.
- CR, LF and NUL are refused in subject, display names, addresses **and attachment
  filenames** [G4]. Filenames are also capped at 200 characters, and path separators are refused.
- `subject` ≤ 998 characters, `text` ≤ 1 MB, attachments ≤ 20 MB in total and ≤ 10 files,
  `contentType` must look like `type/subtype`.
- **Threading headers copied from received mail are sanitised** [G4]. `In-Reply-To` is one
  token matching `<[^<>\s]{1,250}>`. `References` keeps only such tokens, at most the last 20,
  ≤ 2,000 characters in total. Anything else is dropped, never passed through.

**Send state machine** [G2][C], in `$DATA_DIR/send/send.db` (§7):

```
(validated) ──claim──▶ claimed ──▶ sending ──SMTP 2xx──▶ accepted ──APPEND ok──▶ done
                         │            │                     └─APPEND fails─▶ copy_pending ─(bg ok)─▶ done
                         │            └─SMTP 4xx/5xx/error──▶ failed
                         └─ (process dies in `sending`) ──on boot──▶ uncertain
```

1. **Claim, atomically, before SMTP.** One `BEGIN IMMEDIATE` transaction:
   - insert `clientId` (UNIQUE) with state `claimed`;
   - check the rate window and reserve one slot.

   If the `clientId` already exists, the answer depends on its state:
   - `claimed`, `sending` or `accepted` → `409 in_progress`, and the PWA polls `GET /api/send/:clientId`;
   - `done`, `copy_pending`, `failed` or `uncertain` → the stored result, with no new send.

   A double tap therefore costs one SMTP call.
2. `sending` is committed **before** the SMTP connection opens.
3. SMTP accepts → `accepted` (Message-ID and response code stored).
   SMTP refuses → `failed` (code stored).
4. **Crash recovery:** on boot, every row still in `sending` becomes `uncertain`.
   - An uncertain send is **never retried automatically**, because the mail may already be out.
   - The UI lists it ("may have been sent: check Sent or ask the recipient").
   - Re-sending is Chef's choice, with a new `clientId`.
   - A row left in `claimed` is marked `failed`; it never reached SMTP.

**Rate limit** [C]: **20 per hour, 100 per day, counted across all identities together**. It
exists to cap a stolen session, not one address.
- Every claim that reaches `sending` uses its slot, even if it ends `failed` or `uncertain`. An
  uncertain send may have gone out, and a failure loop shouldn't escape the cap.
- A 400 never uses a slot.
- Over the limit → `429` with `Retry-After`.
- The counts live in `send.db`, so they survive a restart and a wipe of the mirror.

**Building the message.**
- nodemailer builds the raw bytes once. The headers are From (from the identity), To, Cc,
  Subject, Date, Message-ID (`@<identity domain>`), In-Reply-To and References.
- **No `Bcc:` header is ever in the bytes** [G3]. SMTP is given those bytes plus an explicit
  `envelope: { from: identity.address, to: [...to, ...cc, ...bcc] }`.
- The same bytes, with no Bcc, are what gets appended to Sent. Chef's record of who was
  Bcc'd is the send log's recipient count (and the UI's own copy of the sent form, while the
  page is open).

## 5. After SMTP accepts

1. **APPEND to Sent, once inline** [G5].
   - The folder is found by **special-use `\Sent`**, never by name. It's tested with a folder
     called `Sent Items`.
   - The copy is appended with `\Seen` and holds the exact bytes sent.
   - Success → `done`, and the route answers 200.
2. If that APPEND fails:
   - write the bytes to `$DATA_DIR/send/outbox/<clientId>.eml` (dir 700, file 600);
   - set `copy_pending` and answer **200 with `copyPending: true`** (the UI shows a banner).
   - A background job then retries 3 times over about a minute, then every 15 minutes for 24
     hours. On success the outbox file is deleted and the row becomes `done`.
   - After 24 hours the bytes stay in the outbox and one error line is logged.
   - **Never re-sent by SMTP.** The route never waits on these retries.
3. **`\Answered` is set on the original after SMTP acceptance** [C], whether or not the Sent
   copy has succeeded yet. The reply went out either way. It gets one attempt, and a failure
   is only logged. This is the only IMAP write besides APPEND.
4. The mirror picks up the Sent copy on its next pass. Sending never depends on
   `MIRROR=on` [G1]: the original's headers for a reply come from the mirror when it's on,
   and from IMAP otherwise.

## 6. Gmail footer

When `pickIdentity` returned `viaGmail: true` for the message being replied to, the **server**
appends one line after a blank line:
`— Sent from clint@clintgeek.com. My Gmail address is being retired; please use this one.`
(wording is Chef's, §10).
- Decided from **headers only** (rule 3.1), never from the body. A new message (not a reply)
  never gets the footer.
- Compose shows it as a **read-only preview line** under the text box, with a "don't add"
  switch that sends `noFooter: true` [G6]. The client never puts the footer in `text` itself,
  so it can't be added twice. As a backstop, the server appends nothing if `text` already ends
  with the exact footer line. A test covers this.

## 7. Where send state lives [G1]

`$DATA_DIR/send/` (700) holds the following. Everything here is independent of `mirror/`, so
wiping the mirror changes nothing for sending.
- `send.db` (600, WAL; -wal and -shm are also forced to 600): the send rows (state machine,
  `clientId` UNIQUE, kept 30 days), the rate-limit window, and the send log.
- `outbox/` (700): sent copies still waiting for APPEND (600 each).

**Send log fields:** time, identity id, state, recipient count, recipient **domains**, SMTP
code, Message-ID, APPEND result.
- **No bodies, no subjects, no full addresses, no attachment names.** Pino logs carry the same
  fields and never the request body.
- A test asserts that a planted subject, body, Bcc address and filename appear in neither the
  log output nor `send.db`'s log table.

## 8. Tests the slice must have (each one red without its safeguard)

**Access**
- 401, passkey 403 and non-owner 403 on every new route.
- A foreign Origin → 403 (CSRF).

**Identities file**
- Missing → 503 `sending_off`. Invalid (domain mismatch, wrong mode, port 25, TLS off) → 503
  `sending_misconfigured`, and the reader routes still answer.
- `identities.json` at mode 644 → misconfigured. A password file at 644 → misconfigured.

**Validation (zero SMTP calls)**
- A client-supplied `from` is ignored; the From comes from the identity.
- CR, LF or NUL in the subject, a display name, an address or an attachment filename → 400.
- A filename with `/` or `..` → 400.
- Over-cap recipients, text, attachment size and attachment count → 400.
- A 17 kB JSON body to any *other* route → 413 (the global limit is untouched).

**Threading:** a hostile `References` (CR/LF, a 5,000-character token, 100 tokens) is reduced
to valid tokens: at most 20 kept, 2,000 characters in total.

**Bcc**
- Bcc addresses are in the SMTP envelope and absent from the raw bytes sent.
- They are also absent from the bytes appended to Sent.

**Reply-all:** every configured identity address and every duplicate is removed.

**Idempotency and rate limit**
- **Double tap:** two concurrent sends with one `clientId` → exactly one SMTP call; the other
  gets 409 or the same result.
- Rate limit:
  - the 21st claim in an hour → 429;
  - a failed send still uses its slot;
  - a 400 doesn't;
  - the count survives reopening the store and deleting `mirror/`.
- **Crash recovery:** a row left in `sending` comes back as `uncertain` on boot and is never sent.

**APPEND and flags**
- The copy goes to the folder with special-use `\Sent` (it's named `Sent Items` in the test).
- APPEND failure:
  - 200 with `copyPending`;
  - the outbox file is written at mode 600;
  - the background retry succeeds and deletes it;
  - there is never a second SMTP call.
- `\Answered` is set after SMTP acceptance, and is set even when the APPEND failed.

**`pickIdentity`** (fixtures are synthetic, made-up addresses in the observed shapes):
- one test per §3 row;
- forged Gmail headers without the matching `X-Forwarded-To` → `viaGmail` false;
- mail to a not-yet-verified domain → clintgeek.com;
- no match → clintgeek.com.

**Footer**
- Only when `viaGmail` is true, never on new mail.
- `noFooter: true` gets no footer.
- No double footer.

**Logs:** no subject, body, Bcc address or filename in the logs or in `send.db`'s log table.

**Sending off:** 503, and the UI shows no Compose.

## 9. Rollout and enablement [C]

1. The code lands with sending **off** (no identities file mounted). Push → Watchtower as usual,
   after review and CI.
2. **Enabling is its own two-key proposal** (Server proposes, Gemmy approves on the bridge's
   checked line). It is recorded in the work log with the proposal number, the approving
   message and the commit. Steps:
   - create `~/.config/mailgeek/identities.json` (600) for clintgeek.com, pointing at the
     existing IMAP password file;
   - add `docker-compose.send.yml`, which mounts the file and creates `$DATA_DIR/send`;
   - recreate the container.
3. Done test (INBOX_SPEC §6): Chef sends one message to a Gmail account. "Show original" shows
   SPF, DKIM and DMARC PASS, and the copy appears in Sent in the IONOS webmail.
4. fussymonkey.dev and rallycenter.org follow once Chef has placed their password files. Each
   is a spec change (§3 verified list) plus its own two-key enablement.

**Disable or roll back:** recreate without `-f docker-compose.send.yml`. Sending is off at once
(503), reading is unaffected, and `send/` is kept for the record. Code rollback: revert the
slice and push.

## 10. Questions for Chef (all have safe defaults; none blocks the build)

1. Rate limit: 20 an hour and 100 a day across all identities? (Default: yes.)
2. Footer wording (§6). (Default: as written.)
3. Display name for each identity, e.g. the same name on all three. (Default: the name on the IMAP account.)
4. When you want them, the fussymonkey.dev and rallycenter.org password files (mode 600, in
   `~/.config/mailgeek/`, named by you). Until then only clintgeek.com sends.

The unexplained gap between the panel's ~11.5k messages and the 24 seen over IMAP is recorded
in INBOX_SPEC §2. It doesn't affect sending.
