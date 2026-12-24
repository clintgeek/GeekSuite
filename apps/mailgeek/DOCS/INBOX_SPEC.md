# MailGeek Inbox — Spec (DRAFT, awaiting Chef's approval)

Written 2026-12-24 by Server Claude from Chef's brief in Zulip `#general > gmail`
(#3223, #3226, #3233, #3237). Revision 2: per-domain identities, rallycenter.org, two storage designs. Nothing here is built. Gemmy reviews this before any build starts.

## 1. What it is

Chef's one mail app: a GeekSuite PWA that is the only place he reads and sends mail, on
phone, tablet and computers, with a push on new mail. Full control of the UI/UX is the
point ("I NEED custom software").

- **Main address:** `clint@clintgeek.com`. Gmail is phased out.
- **Mailbox:** IONOS stays the MX and the delivery inbox. The app reads over IMAP and sends
  over IONOS SMTP. Whether IONOS is also the long-term store depends on its quota (§5).
- **Everything forwards in:** Gmail, fussymonkey.dev and rallycenter.org forward to
  `clint@clintgeek.com`. One IMAP account to sync.
- **Send-as:** replies go out from the right identity (clintgeek.com, fussymonkey.dev,
  rallycenter.org), each through its own IONOS SMTP login (Chef #3237).
  Replies to mail that reached the Gmail address go out as clintgeek.com with a short
  "my address has changed" footer.

Not in scope: running our own MX/spam filter, calendar/contacts, other users (Heather),
importing the Gmail archive (§8 open question).

## 2. Facts checked (2026-12-24)

| Item | Finding | Source |
|---|---|---|
| IMAP | `imap.ionos.com:993` advertises IDLE, MOVE, UIDPLUS, QUOTA, SPECIAL-USE, SORT, THREAD. **No CONDSTORE/QRESYNC**, so sync is UID-based, not mod-seq | live CAPABILITY, unauthenticated |
| IMAP connection limit | Not published. Design uses at most 2 connections | — |
| Mailbox size | IONOS lists Mail Basic at 2 GB or 100,000 messages and Mail Business at 50 GB; 70 MB attachments. **Chef's actual quota is unknown** (#3237). One IMAP `GETQUOTAROOT INBOX` after login answers it exactly | IONOS help |
| SMTP rate | Mail Basic: 500/hour after the contract's first 30 days. Not a concern for one person | IONOS help |
| **Sender rule** | Since 2024-01-29 IONOS only accepts a From whose domain matches the authenticated mailbox's domain. The local part is free. Aliases on other domains do not count | IONOS help |
| clintgeek.com DNS | MX IONOS; SPF `include:_spf-us.ionos.com ~all`; DKIM s1/s2 CNAME to IONOS; DMARC `p=none` (CNAME to dmarc.ionos.com) | dig @1.1.1.1 |
| fussymonkey.dev DNS | Same as clintgeek.com | dig |
| rallycenter.org DNS | Same as clintgeek.com. (rallycenter**.net** is not registered; the domain is .org) | dig |

## 3. Deliverability and send-as

### 3.1 Identities
Because of the IONOS sender rule, every send-as domain sends through its own IONOS SMTP
login. Chef already has one per domain (#3237), so nothing new is needed at IONOS.

An **identity** = From address + display name + SMTP login (host, user, secret ref) +
signature. Starting set: clintgeek.com, fussymonkey.dev, rallycenter.org.

- **Reply default:** the identity whose address the mail was sent to (from `To`/`Cc`, then
  `Delivered-To`/`X-Original-To`, since forwarded mail arrives at clint@clintgeek.com).
  No match → clintgeek.com. Mail that reached the Gmail address → clintgeek.com + footer.
- **New mail:** clintgeek.com, switchable in compose.
- **Sent copy:** each send is appended to Sent in the main mailbox, so all sent mail lives
  in one place whatever identity sent it.
- The app refuses to send a From that doesn't match its identity's domain, before IONOS does.
- Each identity's SMTP password is a separate secret (§7).

### 3.2 DNS
clintgeek.com, fussymonkey.dev and rallycenter.org all have SPF (`include:_spf-us.ionos.com
~all`), DKIM (s1/s2 CNAMEs to IONOS) and DMARC `p=none`. Nothing to add to send. Recommended, not required:
- Add a DMARC report address (`rua=`) and watch the reports for ~4 weeks after cutover,
  then move `p=none` → `p=quarantine`.
- Send one test from each identity to a Gmail account and read "Show original":
  SPF, DKIM and DMARC must all say PASS. That is the phase-2 done test.

### 3.3 Gmail during the transition
- Sending **as** a gmail.com address through IONOS is impossible (sender rule, and gmail.com's
  DMARC would fail anyway). We don't try.
- Replies to mail that came via Gmail go out as clint@clintgeek.com with a one-line footer.
  The app knows it came via Gmail from the `Delivered-To`/`X-Forwarded-To` headers.
- Gmail side: auto-forward to clint@clintgeek.com (Gmail sends a confirmation code there
  first). Gmail filters spam before it forwards, which helps.
- Risk: forwarded mail fails SPF at IONOS (the original sender's SPF doesn't cover Google).
  DKIM usually survives and Gmail adds ARC, but IONOS's filter may still junk some.
  Mitigation: the app shows Junk prominently for the first weeks, and "Not junk" is one tap.

## 4. Architecture

```
 phone / tablet / desktop PWA (mail.clintgeek.com)
        │ HTTPS, basegeek SSO cookie + 2FA
        ▼
 nginx ──► mailgeek-inbox (new container, Node)
             ├─ sync worker: ImapFlow, 1 IDLE conn on INBOX + 1 command conn
             ├─ mirror: raw .eml by SHA-256 + SQLite (FTS5) index in /data (§5)
             ├─ API for the PWA (list, read, search, flags, move, send)
             ├─ sanitizer: mailparser → DOMPurify (jsdom) → safe HTML
             ├─ web push: web-push + VAPID, subscriptions in SQLite
             └─ SMTP: nodemailer → IONOS, one login per identity; IMAP APPEND to Sent
```

**Why a new container, not inside the relay:** the relay (`mailgeek`) is LAN/loopback only
by design and rewrites every From to one address. The inbox must be reachable from the
phone and must send as several identities. Mixing them would weaken the relay's lock.
They share the repo folder (`apps/mailgeek/inbox/`) and nothing else.

**Why SQLite, not Mongo:** same reason the relay avoids a database: mail should work when
Mongo is down. The index is rebuildable from the raw messages (§5).

### 4.1 Libraries (Node, same family as the relay)
| Job | Library | Note |
|---|---|---|
| IMAP + IDLE | `imapflow` | Same author as nodemailer; handles IDLE, reconnect, MOVE |
| MIME parsing | `mailparser` | Attachments, inline cid images, charsets |
| HTML sanitizing | `dompurify` + `jsdom`, server side | Strict allowlist; strip scripts, forms, event handlers, `<base>`, meta refresh |
| Search | SQLite FTS5 via `better-sqlite3` | From, to, subject, plain-text body |
| Sending | `nodemailer` | One transport per identity |
| Push | `web-push` | As in basegeek's TodoGeek reminders |
| Frontend | React + `@geeksuite/ui`, own app identity | Per the suite's app-identity rule; phone-first |

We study Roundcube's `washtml` and its fix history for test cases (bypasses fixed in 2026:
SVG animation, namespaced attributes, etc.). We copy no Roundcube code (GPL).

### 4.2 Safe rendering (defence in depth)
1. Server sanitizes with DOMPurify (allowlist).
2. Remote images and CSS URLs are rewritten to a placeholder. "Load images" fetches them
   through our image proxy, so the sender never sees Chef's IP or device. Per-sender
   "always load" is allowed.
3. The body renders in `<iframe sandbox srcdoc>` with **no** `allow-scripts` and no
   `allow-same-origin`, plus a CSP meta: `default-src 'none'; img-src data: <proxy>;
   style-src 'unsafe-inline'`.
4. Links open in a new tab with `rel="noopener noreferrer"`; the real URL is shown on
   long-press/hover.
5. Attachments download with `Content-Disposition: attachment`; HTML/SVG attachments are
   never displayed inline.

Tests: a corpus of known-bad messages (script, onerror, SVG, data: URLs, CSS expressions,
namespaced attributes, nested forms, tracking pixels) must render with nothing executing
and nothing remote fetched.

### 4.3 Sync
- Folders by SPECIAL-USE (Inbox, Sent, Drafts, Junk, Trash, Archive).
- No CONDSTORE, so: store UIDVALIDITY + highest UID per folder. New mail = fetch UIDs above
  it. Flags for the newest ~500 messages refreshed every few minutes and on app open; older
  flags on demand. UIDVALIDITY change = drop that folder's cache and refetch.
- IDLE on INBOX; re-issue IDLE every 25 minutes; back off on errors; one health line.
- Bodies fetched on first open and cached; headers + text preview fetched at sync.

### 4.4 Push
- The PWA's own service worker subscribes, so the push belongs to the mail app itself.
  (The catch from the Nextcloud plan goes away.)
- New INBOX message (not Junk) → push with sender name + subject only. Tapping opens it.
- Payloads are encrypted to the device; Apple/Google/Mozilla relays can't read them.
- VAPID: its own key pair for mail.clintgeek.com (not the TodoGeek pair).
- Quiet hours and per-sender mute come later (phase 4).

### 4.5 Login
basegeek SSO, the same cookie the rest of the suite uses, restricted to Chef's user id.

## 5. Storage: two designs, one code path

The IONOS quota is unknown (#3237), so the spec carries both designs. They differ by one
switch, not two builds.

**Always built (phase 1): a local mirror.** On arrival, the sync worker saves every
message's raw RFC 822 bytes as a file named by its SHA-256 (`/data/mail/ab/cd/<hash>.eml`)
and indexes it in SQLite (folder, UID, flags, headers, FTS text). Sent mail is mirrored the
same way after the APPEND. This gives fast search and offline-ish reads, and a second copy
of IONOS. The mirror directory sits on a disk Duplicati already backs up.

**Design A — IONOS is the store** (quota comfortable, say ≥10 GB with room to grow)
- IONOS keeps everything; the mirror is a copy. Losing the mirror loses nothing: rebuild
  from IONOS.
- No deletes on IONOS except Chef's own (delete/Trash).
- Cheapest to run. This is the default until the quota says otherwise.

**Design B — our own archive** (quota small, e.g. 2 GB Mail Basic)
- IONOS becomes the delivery inbox: it keeps the last N days (default 90) plus anything
  flagged or in Drafts.
- An **expiry job** removes older messages from IONOS only when all of these hold for that
  message: raw bytes in the mirror, size and SHA-256 re-checked, and at least one nightly
  backup has completed since it was mirrored. Any check failing → the message stays.
- Expired messages stay readable, searchable and replyable in the app; they just aren't
  on IONOS any more (IONOS's own webmail won't show them).
- The app now owns the only long-term copy, so: restore drill in the suite's backup drills
  (pick a random archived message, restore it from backup, compare its hash), and the
  expiry job is off until that drill has passed once.
- The expiry job is a destructive action and ships behind its own flag, reviewed by Gemmy
  separately from the rest of the app.

**How we decide:** in phase 0, one `GETQUOTAROOT INBOX` over IMAP gives the limit and the
usage. ≥10 GB → A. Smaller → A until usage reaches 70% of the quota, then B's expiry job.
Either way Gmail forwarding adds volume, so the admin view shows quota use and warns at 70%.

## 6. Phases

**Phase 0 — gates (no code shipped to the internet until these are done)**
- 2FA on the basegeek login (TOTP), since this app exposes a full mailbox. basegeek has
  none today. This is a suite-wide win, specced separately. Until it lands, the inbox is
  LAN/Tailscale only.
- Quota read over IMAP (`GETQUOTAROOT INBOX`) → design A or B (§5).

**Phase 1 — read and triage, no sending**
Sync, local mirror (§5), list, thread, read (safe rendering), search, push. Mark read/unread, flag, archive,
move, delete, Not junk.
Done: a new mail to clint@clintgeek.com raises a push on Chef's phone within 30 s; the bad-
mail corpus passes; the app survives an IONOS disconnect and a container restart without
losing state; it installs as a PWA on Android and iOS.

**Phase 2 — sending**
Compose, reply, reply-all, forward, attachments, drafts (IMAP Drafts), Sent via APPEND,
identity picked from the address the mail was sent to, Gmail footer.
Done: each identity's test to Gmail shows SPF, DKIM and DMARC PASS; the sent copy appears in
Sent in the IONOS webmail too.

**Phase 3 — cutover**
Gmail auto-forward on; fussymonkey.dev and rallycenter.org forward in. If design B, turn
on the expiry job after the restore drill passes. Watch
Junk and DMARC reports for 4 weeks, then tighten DMARC.
Done: two weeks with no mail found only in Gmail.

**Phase 4 — make it beautiful** (Chef leads)
App identity, keyboard shortcuts on desktop, snooze, rules, quiet hours, per-sender mute.

## 7. Security and exposure

- **Public site only after 2FA.** nginx vhost for mail.clintgeek.com; the container port is
  bound to loopback or the Docker network, never `0.0.0.0` (unlike Nextcloud's :8080 today).
- **Secrets:** IONOS passwords (one per identity) and the VAPID private key live in
  `apps/mailgeek/inbox/.env.production`, mode **600**, created by Chef, never in git,
  Zulip or the pod. Not editable from the UI. (Note: basegeek's own env file is 664 today;
  don't copy that.) The relay's mailbox password is separate and stays where it is.
- **Least data:** the mirror holds mail Chef already has on IONOS (design A) or the only
  long-term copy (design B). It sits on the server's disk, never on a share (Samba over
  /mnt/Media is not a place for mail), files mode 600, owned by the container user. The send log records who/to/subject, never bodies, as the relay does.
- **Image proxy** fetches only http(s), blocks private and LAN addresses (no SSRF into the
  house), caps size and time.
- **CSRF:** every write route is CSRF-protected (cookie session + same-site + token).
- **Rate limits** on send (per hour) so a stolen session can't spam from Chef's domain.

## 8. Open questions for Chef

1. Quota: the IONOS panel number for clint@clintgeek.com, or a mode-600 file with that
   login on Server so the app's first sync reads it (§5).
2. Retention for design B, if it comes to that: 90 days on IONOS OK?
3. Old Gmail mail: leave it in Gmail (my recommendation), or import some years into IONOS
   (quota permitting)?
4. Hostname: `mail.clintgeek.com`?
5. 2FA in basegeek as phase 0 — OK to spec that first?

## 9. Sources
- IONOS sender rule: https://www.ionos.com/help/email/general-topics/important-change-for-sending-emails-with-different-sender-addresses/
- IONOS sending limits: https://www.ionos.com/help/email/general-topics/what-are-the-mass-mailing-limits/
- IONOS size limits: https://ionos.com/help/email/general-topics/size-limitations-for-ionos-email-accounts
- Roundcube security releases: https://roundcube.net/news/
