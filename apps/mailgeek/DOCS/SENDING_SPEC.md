# MailGeek Inbox — Sending Spec (T6, DRAFT for Gemmy + Codex review)

Server, 2026-12-25. Implements INBOX_SPEC phase 2 (§3.1, §3.3, §6, §7). **No sending code is
written until Gemmy (and Codex as second reviewer) have reviewed this document.**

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

An identity is `{ id, address, name, domain, smtp: { host, port, secure, user, passFile } }`.

- Defined in a config file mounted read-only: `/run/secrets/identities.json`
  (host `~/.config/mailgeek/identities.json`, mode 600). It holds **paths** to password
  files, never passwords. Each password file is mode 600; startup refuses a looser one, as
  the IMAP password file already does.
- `address`'s domain must equal `domain` and the domain of `smtp.user`. Startup refuses an
  identity where they differ (IONOS sender rule: the From domain must match the
  authenticated mailbox's domain).
- **Starting set: clintgeek.com only.** Its SMTP login is the IMAP login already mounted.
  fussymonkey.dev and rallycenter.org are added when Chef puts their password files in
  place. Their values are Chef's to handle; nobody on the team handles them.
- No identities file → sending is off: the send routes answer `503 sending_not_configured`
  and the UI hides Compose. This is the switch, the same pattern as push.

## 3. Choosing the identity for a reply

Written against headers seen on real mail in the mirror on 2026-12-25 (header names and
domains only were read):

| Arrival path | Headers present (observed) |
|---|---|
| Direct to clintgeek.com | `Envelope-To` (clintgeek.com), `To` (clintgeek.com). No `Delivered-To`, no `X-Original-To`: IONOS doesn't add them. |
| Forwarded by Gmail | `Delivered-To` (gmail.com), `X-Forwarded-To` (clintgeek.com), `X-Forwarded-For` (gmail.com + clintgeek.com addresses), `ARC-*`, a google.com `Received` hop. `Envelope-To` is clintgeek.com. |
| fussymonkey.dev / rallycenter.org | **Not observed yet**: those domains don't forward in yet (phase 3). |

Rule, in order:
1. **Came via Gmail** if `Delivered-To` has a gmail.com/googlemail.com address, or
   `X-Forwarded-For` has one. → identity clintgeek.com, and the Gmail footer is added (§6).
2. Otherwise the first address in `To`, then `Cc`, then `Envelope-To`, whose domain matches a
   configured identity → that identity.
3. Otherwise clintgeek.com.

When fussymonkey.dev or rallycenter.org first forwards in, the first such message's headers
are recorded here before rule 2 is trusted for them. The rule is a pure function
`pickIdentity(headers, identities)` with a test per row above. The fixtures are synthetic, with
the header shapes copied from the table and made-up addresses.

The compose screen always shows the chosen From and lets Chef switch it. New mail defaults to
clintgeek.com.

## 4. The send route

`POST /api/send` (JSON; attachments as base64 parts, or multipart, decided during the build):
`{ clientId, identityId, to[], cc[], bcc[], subject, text, inReplyTo?: {folder, uid}, forward?: {folder, uid}, attachments[] }`

Behind `authGated` + `ownerOnly` + the global CSRF Origin guard, like every write route.
Checks run **before any SMTP connection**, each with its own 400 code:
- `identityId` exists. The From is built from the identity, never taken from the client.
- Recipients: 1–50 in total; each must parse as an address. CR, LF and NUL are refused in
  every header field (subject, names, addresses).
- `subject` ≤ 998 characters, `text` ≤ 1 MB, attachments ≤ 20 MB in total and ≤ 10 files.
- `clientId`: a UUID made by the PWA per compose. A second send with the same `clientId`
  returns the first result and does not send again. This guards against a double tap or a
  retry after a dropped response on a phone. Kept 24 h.
- Rate limit: **20 sends per hour, 100 per day**, counted over all identities and stored in
  SQLite so a restart doesn't reset it. Over the limit → 429 with `Retry-After`. The numbers
  are Chef's to change; they sit far below IONOS's own limits and exist to cap a stolen session.

Replies set `In-Reply-To` and `References` from the original (read from the mirror's raw
copy, or IMAP if absent), and prefix `Re:` once. Forward attaches the original's attachments
and quotes its text.

## 5. After SMTP accepts

1. **APPEND to Sent** in the main mailbox (special-use `\Sent`), with the `\Seen` flag, the
   exact bytes that were sent (nodemailer's built message, so `Message-ID` matches). On
   APPEND failure: retry 3 times over about 1 minute. Then log it, show a banner ("sent, but
   the copy in Sent failed"), and keep the bytes in the mirror's raw store, so no copy is
   lost. Never re-send.
2. Answered flag: a reply sets `\Answered` on the original. This is the one IMAP write this
   slice adds, and only a flag.
3. The mirror picks up the Sent copy on its next pass. Nothing special is needed.

## 6. Gmail footer

When rule 3.1 matched (the mail came via Gmail), the text gets one line appended:
`— Sent from clint@clintgeek.com. My Gmail address is being retired; please use this one.`
(wording is Chef's call). It is decided from the **headers** of the message being replied
to, never from its body. A new message (not a reply) never gets it.

## 7. Logs and privacy

Send log (SQLite, mirror dir, 600): time, identity id, recipient count, recipient domains,
SMTP response code, Message-ID, APPEND result. **No bodies, no subjects, no full recipient
addresses.** (INBOX_SPEC §7 said who/to/subject; this narrows it. Domains are enough to debug
deliverability.) Pino logs carry the same fields and never the request body. A test asserts
that a known subject and body string appear in neither the log output nor the send log.

## 8. Tests the slice must have (each red without its safeguard)

- 401 / passkey 403 / non-owner 403 on every new route; a foreign Origin → 403 (CSRF).
- From built from the identity: a client-supplied `from` is ignored.
- A domain mismatch in the identities file → startup refuses. A mismatch at send time (defence in depth) → 400 before any SMTP call (the fake transport records zero calls).
- CR/LF in subject, name and address → 400, zero SMTP calls.
- Recipient and size caps → 400.
- Rate limit: the 21st send in an hour → 429; the count survives a reopen of the store.
- Same `clientId` twice → one SMTP call, same result.
- APPEND to `\Sent` with the sent bytes; APPEND failure → retried, banner flag set, no second SMTP call.
- `pickIdentity`: one test per §3 row, plus no-match → clintgeek.com.
- Gmail footer: added only when the replied-to message's headers show Gmail; never on new mail.
- No subject or body text in logs or the send log.
- Sending off (no identities file) → 503, and the UI has no Compose.

## 9. Rollout

1. Code lands with sending **off** (no identities file mounted). Push → Watchtower, as usual.
2. Proposal (two-key): create `~/.config/mailgeek/identities.json` (600) for clintgeek.com
   pointing at the existing IMAP password file, add a `docker-compose.send.yml` override, and recreate.
3. Done test (INBOX_SPEC §6): Chef sends one message to a Gmail account and "Show original"
   shows SPF, DKIM and DMARC PASS; the copy appears in Sent in IONOS webmail too.
4. fussymonkey.dev and rallycenter.org follow once Chef has placed their password files.

Undo: compose without the send override (sending off; nothing else changes).

## 10. Questions for Chef

1. Rate limit: are 20 per hour and 100 per day right?
2. The footer wording (§6).
3. Display name per identity (the same name on all three?).
4. When you're ready, place the fussymonkey.dev and rallycenter.org password files (mode 600,
   `~/.config/mailgeek/`). Until then, only clintgeek.com can send.
