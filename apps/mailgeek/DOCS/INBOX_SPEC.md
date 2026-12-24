# MailGeek Inbox — Spec (DRAFT, awaiting Chef's approval)

Written 2026-12-24 by Server Claude from Chef's brief in Zulip `#general > gmail`
(#3223, #3226, #3233). Nothing here is built. Gemmy reviews this before any build starts.

## 1. What it is

Chef's one mail app: a GeekSuite PWA that is the only place he reads and sends mail, on
phone, tablet and computers, with a push on new mail. Full control of the UI/UX is the
point ("I NEED custom software").

- **Main address:** `clint@clintgeek.com`. Gmail is phased out.
- **Mailbox:** IONOS stays the store and the MX. The app reads over IMAP and sends over
  IONOS SMTP. We never run an MX server or hold the only copy of any mail.
- **Everything forwards in:** Gmail, fussymonkey.dev (and rallycenter.net, see §3.3)
  forward to `clint@clintgeek.com`. One IMAP account to sync.
- **Send-as:** replies go out from the right identity (clintgeek.com, fussymonkey.dev).
  Replies to mail that reached the Gmail address go out as clintgeek.com with a short
  "my address has changed" footer.

Not in scope: running our own MX/spam filter, calendar/contacts, other users (Heather),
importing the Gmail archive (§7 open question).

## 2. Facts checked (2026-12-24)

| Item | Finding | Source |
|---|---|---|
| IMAP | `imap.ionos.com:993` advertises IDLE, MOVE, UIDPLUS, QUOTA, SPECIAL-USE, SORT, THREAD. **No CONDSTORE/QRESYNC**, so sync is UID-based, not mod-seq | live CAPABILITY, unauthenticated |
| IMAP connection limit | Not published. Design uses at most 2 connections | — |
| Mailbox size (Mail Basic) | 2 GB or 100,000 messages; 70 MB attachments. Mail Business 50 GB. **Chef's plan and current usage unknown** — check with IMAP QUOTA in phase 0 | IONOS help |
| SMTP rate | Mail Basic: 500/hour after the contract's first 30 days. Not a concern for one person | IONOS help |
| **Sender rule** | Since 2024-01-29 IONOS only accepts a From whose domain matches the authenticated mailbox's domain. The local part is free. Aliases on other domains do not count | IONOS help |
| clintgeek.com DNS | MX IONOS; SPF `include:_spf-us.ionos.com ~all`; DKIM s1/s2 CNAME to IONOS; DMARC `p=none` (CNAME to dmarc.ionos.com) | dig @1.1.1.1 |
| fussymonkey.dev DNS | Same as clintgeek.com | dig |
| **rallycenter.net** | **Not registered** — the .net registry answers no such domain. Either the name is different or the domain lapsed | dig @a.gtld-servers.net |

## 3. Deliverability and send-as

### 3.1 The sender rule decides the design
Because of the IONOS rule, **every send-as domain needs its own IONOS mailbox to log in
to SMTP with.** An alias or a forward is not enough.

- `clint@clintgeek.com` — the main mailbox. Sends as clintgeek.com.
- `clint@fussymonkey.dev` — a small IONOS mailbox (Chef creates it), used only as the
  SMTP login for that identity. Its inbox forwards to clint@clintgeek.com.
- Each identity's SMTP password is a separate secret (§6).

### 3.2 DNS
clintgeek.com and fussymonkey.dev already have SPF, DKIM and DMARC aimed at IONOS.
Nothing to add to send. Recommended, not required:
- Add a DMARC report address (`rua=`) and watch the reports for ~4 weeks after cutover,
  then move `p=none` → `p=quarantine`.
- Send one test from each identity to a Gmail account and read "Show original":
  SPF, DKIM and DMARC must all say PASS. That is the phase-2 done test.

### 3.3 rallycenter.net
Must be settled before it is part of the plan: correct name, or re-register. If it comes
back on IONOS it follows the fussymonkey.dev pattern.

### 3.4 Gmail during the transition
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
             ├─ cache + search: SQLite (FTS5) in /data, disposable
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
Mongo is down. The cache is disposable: delete it and it rebuilds from IONOS. It needs no
backup.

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

## 5. Phases

**Phase 0 — gates (no code shipped to the internet until these are done)**
- 2FA on the basegeek login (TOTP), since this app exposes a full mailbox. basegeek has
  none today. This is a suite-wide win, specced separately. Until it lands, the inbox is
  LAN/Tailscale only.
- Chef confirms the IONOS plan; quota checked over IMAP. If it's Mail Basic (2 GB), decide
  on upgrade or an archive rule before Gmail forwards in.
- rallycenter.net settled (§3.3).

**Phase 1 — read and triage, no sending**
Sync, list, thread, read (safe rendering), search, push. Mark read/unread, flag, archive,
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
fussymonkey.dev mailbox created; Gmail auto-forward on; other domains forward in. Watch
Junk and DMARC reports for 4 weeks, then tighten DMARC.
Done: two weeks with no mail found only in Gmail.

**Phase 4 — make it beautiful** (Chef leads)
App identity, keyboard shortcuts on desktop, snooze, rules, quiet hours, per-sender mute.

## 6. Security and exposure

- **Public site only after 2FA.** nginx vhost for mail.clintgeek.com; the container port is
  bound to loopback or the Docker network, never `0.0.0.0` (unlike Nextcloud's :8080 today).
- **Secrets:** IONOS passwords (one per identity) and the VAPID private key live in
  `apps/mailgeek/inbox/.env.production`, mode **600**, created by Chef, never in git,
  Zulip or the pod. Not editable from the UI. (Note: basegeek's own env file is 664 today;
  don't copy that.) The relay's mailbox password is separate and stays where it is.
- **Least data:** the cache holds mail Chef already has on IONOS. It sits on the server's
  disk, not on a share. The send log records who/to/subject, never bodies, as the relay does.
- **Image proxy** fetches only http(s), blocks private and LAN addresses (no SSRF into the
  house), caps size and time.
- **CSRF:** every write route is CSRF-protected (cookie session + same-site + token).
- **Rate limits** on send (per hour) so a stolen session can't spam from Chef's domain.

## 7. Open questions for Chef

1. IONOS plan: Mail Basic (2 GB) or Business (50 GB)? Current usage?
2. rallycenter.net: right name, or let it go?
3. Old Gmail mail: leave it in Gmail (my recommendation), or import some years into IONOS
   (quota permitting)?
4. Hostname: `mail.clintgeek.com`?
5. 2FA in basegeek as phase 0 — OK to spec that first?

## 8. Sources
- IONOS sender rule: https://www.ionos.com/help/email/general-topics/important-change-for-sending-emails-with-different-sender-addresses/
- IONOS sending limits: https://www.ionos.com/help/email/general-topics/what-are-the-mass-mailing-limits/
- IONOS size limits: https://ionos.com/help/email/general-topics/size-limitations-for-ionos-email-accounts
- Roundcube security releases: https://roundcube.net/news/
