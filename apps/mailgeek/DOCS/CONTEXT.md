# MailGeek — Context

The suite's one outgoing mail relay. Built 2026-12-06 (Chef, Zulip `#mailgeek > kickoff`).
Every message from the suite, and from anything else on the box or LAN that is given a
key, leaves through one upstream mailbox that is configured in one place.

MailGeek is a container of its own, not part of basegeek, on purpose: when basegeek or a
database is down, mail (including the mail that says so) still goes out. basegeek only
hosts the admin page.

## Shape

One delivery path, two doors (`backend/src/core.js`):

```
 suite backend ── @geeksuite/mail ── HTTP :1850 ─┐
                                                 ├─ limits → From rewrite → upstream SMTP → send log
 Zulip, scripts, LAN devices ──── SMTP :2525 ────┘
```

| | Door A: HTTP | Door B: SMTP |
|---|---|---|
| For | suite backends, via `packages/mail` (`sendMail({...})`) | anything that only speaks SMTP |
| Address | `http://mailgeek:1850` on `datageek_network`; `127.0.0.1:1850` on the box | `192.168.1.17:2525` (LAN address only) |
| Sign-in | `Authorization: Bearer <client key>` | username = client name, password = client key |
| TLS | none (inside the Docker network) | **none**: the key crosses the LAN in the clear |

- **Clients.** Anything that may send is a named client with one key, good at both doors.
  A key is shown once, at creation or rotation; only its SHA-256 is stored.
- **From.** The upstream accepts one sender address (`MAIL_FROM_ADDRESS`). Every message
  leaves as that address. The caller's display name is kept; over SMTP the caller's
  original address becomes `Reply-To` unless one was set. A `Bcc` header is never relayed.
- **Synchronous.** The caller waits for the upstream's answer. `sent: true` (HTTP) or
  `250` (SMTP) means the upstream accepted the message. Nothing is queued or retried.
- **Limits.** Per client: 60 an hour, 300 a day by default (per-client override), 20
  recipients, 40 MB. Counted in memory, so a restart resets the counters.
- **State** is two files in `apps/mailgeek/data/` (gitignored, mounted at `/data`):
  `clients.json` and `sendlog.jsonl` (last 2000 attempts: who, to whom, subject, outcome;
  never a body). No database, deliberately.

## Who can reach it

Decided in `docker-compose.yml`, and stated there in capitals: SMTP is published on
`192.168.1.17` only, HTTP on loopback only. Never `0.0.0.0`, never through nginx, never a
router forward. As a second lock, the SMTP door refuses any peer whose address is not
private (`smtpDoor.js`, `isPrivateAddress`).

## Env (`apps/mailgeek/.env.production`; template `.env.example`)

`UPSTREAM_SMTP_HOST`, `UPSTREAM_SMTP_PORT`, `UPSTREAM_SMTP_SECURE`, `UPSTREAM_SMTP_USER`,
`UPSTREAM_SMTP_PASS`, `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME`, `MAILGEEK_ADMIN_KEY`, optional
limits. The mailbox password lives here and nowhere else; it is not editable from the
admin page, by choice. Without the upstream vars the container still starts and every
send answers `UPSTREAM_NOT_CONFIGURED`.

A caller needs `MAILGEEK_URL=http://mailgeek:1850` and `MAILGEEK_KEY=<its client key>`.
basegeek needs `MAILGEEK_URL` and `MAILGEEK_ADMIN_KEY` for the admin page. New env vars
need `docker compose up -d` in that app's directory; Watchtower does not apply them.

## Admin

basegeek → Mail (`/mailgeek`, admin role): upstream status, clients (add, rotate, disable,
delete), test send, send log. basegeek's `routes/mailgeek.js` forwards eight fixed routes
to `/api/admin/*` with the admin key. Without basegeek:

```
curl -s -H "Authorization: Bearer $MAILGEEK_ADMIN_KEY" http://127.0.0.1:1850/api/admin/status
curl -s -X POST -H "Authorization: Bearer $MAILGEEK_ADMIN_KEY" -H 'Content-Type: application/json' \
  -d '{"name":"zulip","note":"chat server"}' http://127.0.0.1:1850/api/admin/clients
```

## Using it

Suite backend:

```js
import { sendMail } from '@geeksuite/mail';
await sendMail({ to, subject, text, html, attachments: [{ path, contentType }], fromName: 'BookGeek', tag: 'kindle' });
```

Not configured returns `{ sent: false, reason: 'mailgeek_not_configured' }`; any other
failure throws `MailGeekError` (`code`, `status`). A mail that did not leave is never a
success.

SMTP client: host `192.168.1.17`, port `2525`, no TLS/STARTTLS, username = client name,
password = its key. From a script:
`curl --url smtp://192.168.1.17:2525 --user "box-alerts:$KEY" --mail-rcpt you@example.com --upload-file msg.eml`

## Looking at the inbox app without a mail server

`pnpm --filter mailgeek-web build`, then `cd apps/mailgeek/inbox && node dev/demo.js`
(port 1869, `PORT=` to change). Made-up mail, the real routes and mirror, reading and
conversations on; nothing is kept and no mail leaves. The page still asks basegeek who
you are, so sign in to the suite first, or answer those calls in a Playwright route.

The mobile harness draws MailGeek from a recording of this demo
(`tools/mobile-harness/apps/mailgeek/recorded.json`). After a change to what the inbox
answers, to the demo mail or to a scene, make it again:
`node tools/mobile-harness/apps/mailgeek/record.mjs` (Node 22.5+, after the web build).
The inbox's own suite says when that is due: `test/harnessRecording.test.js` replays the
recorded calls, in order, against a fresh demo and fails when an answer has changed.

## Tests

`cd apps/mailgeek/backend && npm test` (22: both doors against a fake upstream, including
real SMTP sessions). `cd packages/mail && npm test` (3).

## Known limits

- No TLS on the SMTP door. A certificate could be mounted later; clients would have to trust it.
- No queue: if the upstream is down, the caller is told and must try again itself.
- Rate counters and "last used" are in memory between changes.
- Inbox app: Empty Trash is the one action that deletes letters (DAILY_USE_SPEC D2). The
  mirror still keeps their raw copies in its `eml/` folder; nothing prunes that folder.
- Inbox app: a folder the person made is not mirrored: read straight from the mail server,
  no conversations view, not in "all mail" search.
- BookGeek sends through the relay since 2026-12-28 (client `bookgeek`; `MAILGEEK_URL` and
  `MAILGEEK_KEY` in its env file; the key was checked against the relay, no real Kindle
  mail has gone through yet). Its direct `SMTP_*` path is still in the code and the env
  file as the way back (`apps/bookgeek/api/src/services/emailService.js`): remove it and
  the nodemailer dependency once MailGeek has carried Kindle mail.
