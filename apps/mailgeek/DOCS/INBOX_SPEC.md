# MailGeek Inbox — Spec (DRAFT, awaiting Chef's approval)

Written 2026-12-24 by Server Claude from Chef's brief in Zulip `#general > gmail`
(#3223, #3226, #3233, #3237). Revision 2: per-domain identities, rallycenter.org, two storage designs. Revision 3: quota known (#3253), Design A chosen. Revision 4: answers Gemmy's HOLD (#3279, #3284) on rendering, image proxy, push and sync. Nothing here is built. Gemmy reviews this before any build starts.

## 1. What it is

Chef's one mail app: a GeekSuite PWA that is the only place he reads and sends mail, on
phone, tablet and computers, with a push on new mail. Full control of the UI/UX is the
point ("I NEED custom software").

- **Main address:** `clint@clintgeek.com`. Gmail is phased out.
- **Mailbox:** IONOS stays the MX and the delivery inbox. The app reads over IMAP and sends
  over IONOS SMTP. IONOS is also the long-term store (Design A, §5).
- **Everything forwards in:** Gmail, fussymonkey.dev and rallycenter.org forward to
  `clint@clintgeek.com`. One IMAP account to sync.
- **Send-as:** replies go out from the right identity (clintgeek.com, fussymonkey.dev,
  rallycenter.org), each through its own IONOS SMTP login (Chef #3237).
  Replies to mail that reached the Gmail address go out as clintgeek.com with a short
  "my address has changed" footer.

Not in scope: running our own MX/spam filter, calendar/contacts, other users (Heather),
importing the Gmail archive (old Gmail mail stays in Gmail, Chef #3257).

## 2. Facts checked (2026-12-24)

| Item | Finding | Source |
|---|---|---|
| IMAP | `imap.ionos.com:993` advertises IDLE, MOVE, UIDPLUS, QUOTA, SPECIAL-USE, SORT, THREAD. **No CONDSTORE/QRESYNC**, so sync is UID-based, not mod-seq | live CAPABILITY, unauthenticated |
| IMAP connection limit | Not published. As built (2026-12-25) the inbox holds up to 4: reader, INBOX watcher, mirror sync, and triage (opened on a write, including mark-read; closed after 60 s idle). No IONOS complaint seen | — |
| Mailbox size | IONOS lists Mail Basic at 2 GB or 100,000 messages and Mail Business at 50 GB; 70 MB attachments. **clint@clintgeek.com: 12 GB quota, 756 MB used by ~11.5k messages** (~65 KB each; room for ~180k) per the panel (Chef #3253). On 2026-12-25 IMAP reported 1 MB used and 24 messages in 5 folders (QUOTA + LIST). **Explained:** the panel figure was taken before Chef deleted the junk from the mailbox, which he did before the mirror started (Chef #3814). Nothing is missing; the mirror holding 24 is correct | Chef #3253, IONOS panel; IMAP QUOTA |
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
        │ HTTPS, basegeek SSO cookie + passkey gate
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
1. **Sanitize on the server** with DOMPurify (jsdom):
   - `USE_PROFILES: { html: true }`, so SVG and MathML are removed entirely.
   - `<style>` blocks and `style` attributes are kept only after a CSS pass that removes
     every `url(...)`, `@import`, `expression(`, `behavior` and `-moz-binding`. If that pass
     can't parse the CSS, the CSS is dropped.
   - Links: only `http:`, `https:`, `mailto:`, `tel:` survive; every `<a>` gets
     `target="_blank" rel="noopener noreferrer"` on the server, whatever the mail said.
   - Forms, `<base>`, meta refresh, event handlers, `<iframe>`, `<object>`, `<embed>` removed.
2. **Then** the server inserts the CSP `<meta>` as the first element of `<head>`, after
   sanitizing so mail content can't come before it:
   `default-src 'none'; img-src data: https://mail.clintgeek.com/img/; style-src 'unsafe-inline'`.
3. **Remote images** are rewritten to a placeholder. "Load images" (or per-sender "always
   load") rewrites them to `/img/<token>`: a short-lived (10 min) HMAC token bound to that
   one URL and message, minted by the authenticated API. The token is what authorizes the
   fetch, never the login cookie (which the frame's requests do carry since 2026-12-28,
   see item 4), and it can't be reused for another URL. The sender never sees Chef's IP
   or device.
4. **The iframe:**
   `<iframe sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcdoc>`.
   The two popup tokens make links open in a new tab (without them the browser silently
   blocks every click). The real URL is shown on long-press/hover.
   **Never `allow-scripts`**, and never forms, top navigation, modals or downloads.
   `allow-same-origin` was added on 2026-12-28 (Chef's decision; it was "never" before):
   it lets the page read the letter's height, so the frame is as tall as the letter and
   the reader scrolls it, not a fixed box scrolling inside the page. What still stops a
   letter running code: the sanitizer, the letter's own CSP (`default-src 'none'`) and
   the sandbox's script block. What was given up: the fallback that a script which ran
   anyway would be in an origin with no reach into the app. The two tokens together
   (`allow-scripts` with `allow-same-origin`) would undo the sandbox entirely; a test
   pins that scripts stay off (`web/src/__tests__/inbox.test.jsx`).
5. **Image proxy (`/img/`)**:
   - Only http(s) URLs. Redirects are not followed.
   - The hostname is resolved once and the connection made to that IP, which must not be
     private, loopback, link-local, CGNAT (100.64/10) or their IPv6 equivalents (incl.
     IPv4-mapped). That stops DNS rebinding and redirects into the house (the relay on
     :1850, basegeek on :8987).
   - Size and time caps (5 MB, 10 s).
   - Response only if the bytes are a raster image (png, jpeg, gif, webp, avif, checked by
     magic bytes, not the sender's header). Served with that type,
     `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`.
     Never SVG or HTML on mail.clintgeek.com.
6. **Inline `cid:` images**: rewritten to `/img/<token>` the same way and held to the same
   raster-only + nosniff + CSP rules.
7. **Attachments** download with `Content-Disposition: attachment` and a sanitized filename
   (RFC 5987 encoded, path characters and control characters removed),
   `X-Content-Type-Options: nosniff`, and `Content-Security-Policy: default-src 'none'; sandbox`.
   HTML/SVG attachments are never displayed inline.

**As built (2026-12-26, item 7):** `GET /api/folders/:folder/messages/:uid/attachments/:index`
(`inbox/src/attachments.js`), behind the same session + passkey + owner gate as the message.
`index` is the file's place in the message's `attachments` list (inline `cid:` pictures are
not in it). Every answer is `application/octet-stream` whatever the sender claimed, with
`Content-Disposition: attachment; filename="<ASCII>"; filename*=UTF-8''<RFC 5987>`, nosniff,
the CSP above and `Cache-Control: no-store`. The name loses control and direction characters,
path separators, quotes and leading dots; an empty one becomes `attachment`. A file over
70 MB is refused whole (413). Downloads run one at a time on the server, since each holds
the message and the file in memory; two more may wait, a further one gets 429 `busy`
(Server #5278). The web client fetches the bytes through its API client (so
the token refresh and the passkey gate apply) and hands the browser a Blob to save: a file
is never opened in the app.

**As built (2026-12-25, items 3, 5, 6):**
- **cid: images load automatically**: they are inside the message, so nothing tracks.
  A cid that names no part of the message stays a placeholder.
- **Remote images are hidden by default.** The message response carries `remoteImages`
  (count), `remoteImagesLoaded`, `alwaysLoadImages` and `canAlwaysLoadImages`. The PWA
  shows "N images hidden · Show images · Always for <sender>" above the letter,
  unless the letter's own cid: pictures are showing (`inlineImages` > 0): then the
  bar is left off (Chef #4800, 2026-12-26; the USPS digest case, where scans are
  cid: and the hidden ones are logos and tracking pixels).
  "Show images" refetches with `?images=1`; "Always" stores the lowercased From address
  (`POST /api/image-senders`; `GET` lists, `DELETE /api/image-senders/<address>` removes),
  after which that sender's remote images load without asking. The list is the
  `image_senders` table in `mirror.db`, so it exists only with MIRROR=on (otherwise the
  routes answer 503 `image_senders_off` and "Always" is not offered). It is Chef's choice,
  not rebuildable from IONOS: a mirror wipe loses it. A forged From of a listed sender
  also gets its images loaded; they still come through the proxy, so the sender learns
  only that the mail was opened, never Chef's IP.
- **Tokens** (`inbox/src/imageToken.js`): `base64url(JSON{kind, ref, folder, uid, exp})`
  `.` `base64url(HMAC-SHA256)`; the MAC also covers the IMAP account (not in the URL).
  10 minutes. Key = 32 random bytes per process: a restart invalidates open messages'
  images (reopen the message). Bad, tampered or expired → 403, nothing fetched.
- **`/img/<token>`** is mounted outside `/api` (the opaque-origin iframe sends no cookie;
  the token is the whole authorization) and before the PWA fallback. Proxy rules as in
  item 5 (`inbox/src/imageProxy.js`, address check shared with push in `netcheck.js`);
  any port is allowed, the address check is the guard. Answers: 200 with the sniffed
  type, `nosniff`, `default-src 'none'; sandbox`, `Cache-Control: private, max-age=600`;
  403 bad token, 404 no such cid part, 415 not raster, 502 proxy refused (reason logged,
  never the URL). Drafts still render with every image blocked.
- nginx (`clintgeek.com_mailGeek.conf`) sends `location /` to the inbox, so `/img/`
  needed no change.

Tests: a corpus of known-bad messages (script, onerror, SVG, data: URLs, CSS expressions,
namespaced attributes, nested forms, tracking pixels) must render with nothing executing
and nothing remote fetched.

### 4.3 Sync
- Folders by SPECIAL-USE (Inbox, Sent, Drafts, Junk, Trash, Archive).
- No CONDSTORE, so: store UIDVALIDITY + highest UID per folder. New mail = fetch UIDs above
  it. Flags for the newest ~500 messages refreshed every few minutes and on app open; older
  flags on demand. UIDVALIDITY change = drop that folder's cache and refetch.
- IDLE on INBOX; re-issue IDLE every 25 minutes; back off on errors; one health line.
- **Full RFC 822 bytes are fetched on arrival** and stored in the mirror (§5); that is what
  makes FTS5 search work. The first sync runs as a background backfill (24 messages on 2026-12-25 after Chef's junk cleanup, see §2),
  newest first, so the app is usable while it fills. (Rev 3 also said "bodies fetched on
  first open". That contradicted §5 and is gone.)

### 4.4 Push
- The PWA's own service worker subscribes, so the push belongs to the mail app itself.
  (The catch from the Nextcloud plan goes away.)
- New INBOX message (not Junk) → push with sender name + subject only. Tapping opens it.
- **No push storms.** No push during the initial backfill, during a UIDVALIDITY rebuild, or
  for a message already `\Seen`. Only messages that arrived in the last 15 minutes (by
  IMAP INTERNALDATE) push. More than 3 in one sync → one summary push ("5 new messages").
- **Bound to a device.** Each subscription is stored with the basegeek `family` that
  created it and a device label. Before sending, the worker drops subscriptions whose
  family is revoked (checked through basegeek validate). MailGeek settings lists them with
  a revoke button. Endpoints answering 404/410 are deleted, as TodoGeek's
  `reminderService.js` does.
- Subscription endpoints must be `https:` and resolve to a public address; anything else is
  refused at subscribe time.
- iOS: Web Push works only once the PWA is on the Home Screen, and permission must be asked
  from a tap inside it. The settings screen has that button.
- Payloads are encrypted to the device; Apple/Google/Mozilla relays can't read them.
- VAPID: its own key pair for mail.clintgeek.com (not the TodoGeek pair).
- Quiet hours and per-sender mute come later (phase 4).

**As built (2026-12-25, branch `mailgeek-push`):**
- *Revoked-device check.* The worker holds no user token, so it can't call basegeek's
  `/api/auth/validate`. basegeek has a service route instead:
  `POST /api/internal/families/live` `{ userId, families }` → `{ live }`. A family counts as live
  only if it's in the user's device list and not revoked. The caller sends a Bearer inbox service key,
  and basegeek keeps only its SHA-256 (`INBOX_SERVICE_KEY_SHA256`). An unset hash, a wrong key or a
  store failure means no answer, and the worker then sends nothing (fails closed).
- *Storage.* Subscriptions and the INBOX UID mark live in `/data/push.json` (mode 600, atomic
  replace) until the SQLite mirror slice; they move there then.
- *Switching it on* is the override `inbox/docker-compose.push.yml` (VAPID key file, service key
  file, data dir). Without it, push is off and the inbox runs as before.

### 4.5 Login
basegeek SSO, the same cookie the rest of the suite uses, behind the passkey gate
(PASSKEY_GATE_SPEC §5: every API request validated through basegeek, 15 s cache).
Restricted to one user by `MAILGEEK_OWNER_USER_ID` in the inbox's env. Not settable from
the UI or the database. If it's unset or empty the container refuses to start; any other
user id gets 403.

## 5. Storage: two designs, one code path

**Decision (rev 3): Design A.** The quota is 12 GB with 756 MB used (Chef #3253), well over
the 10 GB bar. Design B and its expiry job are **not built**; they stay written down below
only as the plan if the quota or usage changes.

**Always built (phase 1): a local mirror.** On arrival, the sync worker saves every
message's raw RFC 822 bytes as a file named by its SHA-256 (`/data/mail/ab/cd/<hash>.eml`)
and indexes it in SQLite (folder, UID, flags, headers, FTS text). Sent mail is mirrored the
same way after the APPEND. This gives fast search and offline-ish reads, and a second copy
of IONOS. The mirror directory sits on a disk Duplicati already backs up.

Blobs are shared: the same bytes in two folders (or a message copied) are one file. The
SQLite index keeps a reference count per hash; a file is deleted only when its count
reaches 0, inside the same transaction that removes the last row.

**Design A — IONOS is the store** ✅ chosen
- IONOS keeps everything; the mirror is a copy. Losing the mirror loses nothing: rebuild
  from IONOS.
- No deletes on IONOS except Chef's own (delete/Trash).
- Cheapest to run. This is the default until the quota says otherwise.

**Design B — our own archive** ⏸ not needed; only if the quota shrinks or usage nears it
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

**Alarm, not a switch:** the admin view reads `GETQUOTAROOT INBOX` on each sync and warns at
70% (about 8.4 GB today). A warning reopens the storage question with Chef; it does not turn
anything on by itself.

## 6. Phases

**Phase 0 — gates (no code shipped to the internet until these are done)**
- The passkey gate in userGeek (`apps/basegeek/DOCS/PASSKEY_GATE_SPEC.md`), switched on for
  this app only (Chef #3269, option A). Until it ships, the inbox is LAN/Tailscale only.
- Enroll first (Chef #3311): Chef registers his passkey while the inbox is still
  LAN/Tailscale only. Only then does `mail.clintgeek.com` get its public nginx vhost.

**Phase 1 — read and triage, no sending**
Sync, local mirror (§5), list, thread, read (safe rendering), search, push. Mark read/unread, flag, archive,
move, delete, Not junk.
Done: a new mail to clint@clintgeek.com raises a push on Chef's phone within 30 s; the
initial backfill sends no pushes; the bad-mail corpus passes (including: SVG and HTML served
as "images", a redirect to 127.0.0.1, a hostname resolving to 192.168.1.17, CSS `url()` and
`@import`, `javascript:` links, a link click opening a new tab); the app survives an IONOS
disconnect and a container restart without losing state; it installs as a PWA on Android
and iOS (iOS: Home Screen, then permission from a tap).

**Phase 2 — sending**
Compose, reply, reply-all, forward, attachments, drafts (IMAP Drafts), Sent via APPEND,
identity picked from the address the mail was sent to, Gmail footer.
**Before coding identity detection:** forward one real test message each from Gmail,
fussymonkey.dev and rallycenter.org through IONOS and record which headers survive
(`Delivered-To`, `X-Original-To`, `X-Forwarded-To`, the original `To`). §3.1's rule is
then written against what was seen, not what was expected.
Done: each identity's test to Gmail shows SPF, DKIM and DMARC PASS; the sent copy appears in
Sent in the IONOS webmail too.

**Phase 3 — cutover**
Gmail auto-forward on; fussymonkey.dev and rallycenter.org forward in. Watch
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
- **Least data:** the mirror holds mail Chef already has on IONOS (Design A). It sits on the server's disk, never on a share (Samba over
  /mnt/Media is not a place for mail), files mode 600, owned by the container user. The send log records who/to/subject, never bodies, as the relay does.
- **Image proxy:** see §4.2 item 5 (resolved-IP check, no redirects, raster only, signed
  tokens). Not an open proxy: no valid token, no fetch.
- **Owner pin:** `MAILGEEK_OWNER_USER_ID` (§4.5), fails closed.
- **Lost device:** signing it out in basegeek stops mail within 15 s and drops its push
  subscriptions (§4.4).
- **CSRF:** every write route goes through the suite's app-wide `csrfGuard` (packages/user): when a request carries the session cookie, its `Origin` (or, failing that, the origin of its `Referer`) must be on the allow-list, or it is refused with 403 `csrf_origin_rejected`. A request with neither header passes the guard: browsers always send one of them on a cross-site write, so only non-browser clients omit both. No CSRF token, same as SENDING_SPEC. (Corrected 2026-12-25, Box Copilot #3853.)
- **Rate limits** on send (per hour) so a stolen session can't spam from Chef's domain.

## 8. Open questions for Chef

1. ~~Old Gmail mail?~~ Decided: stays in Gmail (#3257).
2. ~~Hostname?~~ Decided: `mail.clintgeek.com` (#3257).
3. ~~2FA first?~~ Decided: passkey gate, mail only (#3269).

None open.

## 9. Sources
- IONOS sender rule: https://www.ionos.com/help/email/general-topics/important-change-for-sending-emails-with-different-sender-addresses/
- IONOS sending limits: https://www.ionos.com/help/email/general-topics/what-are-the-mass-mailing-limits/
- IONOS size limits: https://ionos.com/help/email/general-topics/size-limitations-for-ionos-email-accounts
- Roundcube security releases: https://roundcube.net/news/
