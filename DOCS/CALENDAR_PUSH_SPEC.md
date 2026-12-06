# Specification: the calendar push

Status: **built 2026-12-06, not deployed.** Server side only. Showing the calendar on the
tablet and starting a note from a meeting are the next piece and are not in this spec.

Provenance: there is no ticket. Chef, 2026-12-06: *"I'm a Director of Software Engineering. I
attend meetings all day where I discuss things that need follow ups, actions, notes, memories,
etc. My goal is to make the whole meeting -> organized data path as friction free as
possible."* And: *"I have hammerspoon on my mac that displays all kinds of accurate calendar
info on a desk display. If we had an API that hammerspoon could write to, we could probably
do all kinds of cool shit."* He approved building the endpoint ("Let's go!") after the shape
below was worked out between this session and the Claude session on his Mac, which read the
Hammerspoon code and measured his real calendar. Lines marked *(Sage)* are my decisions.

## 1. Intent

The tablet should know what meeting is happening, so a note for it can be opened already
titled, with its attendees, and grouped with earlier notes from the same recurring meeting.
The Mac already has the calendar. It pushes it to the suite.

## 2. Requirements

1. `POST /api/calendar/push` on basegeek accepts a window of the owner's calendar as JSON
   (§5) and stores it.
2. **Each push replaces its window.** After a push, the stored meetings that overlap the
   window are exactly the pushed ones. A meeting that is missing from a push is gone; an
   empty push clears the window. Meetings outside the window are untouched.
3. **A repeated push changes nothing.** A missed push costs nothing: the next one carries
   the whole window.
4. **A bad push changes nothing.** A push that fails validation is refused whole (`400`
   naming the first problem); nothing is partly applied. *(Sage: because of 2, applying
   nineteen good meetings and skipping a bad one would delete a meeting.)*
5. A push older than the one already stored (by `sentAt`) is answered `200` and ignored.
   This holds when two pushes arrive at the same moment: pushes for one source are applied
   one at a time, and only a push at least as new as the last may start.
   *(Added on review, 2026-12-06.)*
6. The server records when each source last pushed, its window and its time zone, so a
   reader can tell a current calendar from a laptop that has been away.
7. Only a basegeek API key carrying `calendar:push` may push. That permission is not in the
   default set, so no existing key has it and a newly minted key gets it only when named.
   A session cookie is not accepted.
8. A calendar belongs to the person who minted the key. One person's push never reads or
   changes another's.
9. `GET /api/calendar/feed` (same key) returns when each source last pushed and how many
   meetings it sent. It returns no meeting content.
10. Meeting titles, people and links are never written to a log. The route logs counts.
11. *(Added on review, 2026-12-06.)* **A push that fails part-way removes nothing.** The
    pushed meetings are written first; stale ones are removed only after that succeeds. A
    failed push is answered `500`, is not recorded as the source having spoken, and the
    same push sent again repairs it.
12. *(Added on review, 2026-12-06.)* A push refused for any of these changes nothing:
    - a `sentAt` more than 5 minutes ahead of the server's clock (it would outrank every
      later honest push while still reading as fresh);
    - a time that is not ISO 8601 with a zone (`2026-12-07T17:00:00Z` or `…-06:00`);
    - a meeting outside the push's window (a later push could never remove it). One rule
      everywhere, the Mac's filter included: a meeting is in the window when
      `start < to` and `end > from`. One that only touches an edge is outside.

## 3. Out of scope

- Reading the calendar from the apps (a gateway query, the tablet's "now" line, starting a
  note from a meeting, prep for the desk display). Next piece.
- Any change to StartGeek's calendar card, which reads ICS feeds and is unrelated.
- Writing to the calendar. This is one-way.

## 4. How a recurring meeting is recognised

*(Rewritten 2026-12-06 after the review; the first version was built on a wrong
measurement.)* Measured on Chef's work calendar by the Mac side (296 meetings): about one
occurrence in five has been moved or edited ("detached"). A detached occurrence's
identifier is the series' id plus `/RID=<its original slot>`; the Mac removes that suffix.
So:

- `seriesId`: the calendar's id for the recurring meeting, on every occurrence, detached
  ones included. `null` only for a one-off.
- `id`: `seriesId:occurrence` for a recurring meeting, where `occurrence` is the slot it
  originally had. It does not change when the occurrence is moved or edited.
- `seriesKey`: a hash of the title and the organiser. **The server computes it** and
  ignores any the source sends. Version 1: the title in Unicode NFC, lowercased, runs of
  whitespace collapsed to one space, trimmed; `|`; the organiser's address lowercased, or
  nothing; SHA-256 of that as UTF-8; the first 16 hex characters. Test vector: title
  `"  Platform   Sync "`, organiser `dana.reyes@example.com` → `771ad779269dbbdf`. Its use is
  joining a series that was deleted and made again to the one before it.
- `ownerEmails` (top level): the owner's own addresses. When present, the server decides
  `me` by address on attendees and on the organiser, and ignores the sender's `me` flag:
  the calendar's own flag marked other people. The owner is not always in the attendee
  list; where he is not, he is the organiser.

Rules for whoever reads this data:

- Group a recurring meeting by `seriesId`; tie one occurrence to `id`.
- Nothing groups by `seriesKey` yet. If something does, two meetings that share a key are
  kept apart only when they have nobody in common besides the owner's addresses, and never
  when either list was cut short (`attendeesTruncated`).

## 5. The payload

Values are made up; the shape is what the Mac sends.

    POST https://basegeek.clintgeek.com/api/calendar/push
    Authorization: Bearer <a key with calendar:push>

    {
      "source": "hammerspoon",
      "sentAt": "2026-12-07T14:02:11Z",
      "timeZone": "America/Chicago",
      "window": { "from": "2026-12-07T06:00:00Z", "to": "2026-12-10T06:00:00Z" },
      "events": [
        {
          "id": "8E2B6C1A-…:2026-12-07T17:00:00Z",
          "seriesId": "8E2B6C1A-…",
          "seriesKey": "3fa1c09b77d2e4a6",
          "detached": false,
          "occurrence": "2026-12-07T17:00:00Z",
          "title": "Platform sync",
          "start": "2026-12-07T17:00:00Z",
          "end": "2026-12-07T17:30:00Z",
          "allDay": false,
          "response": "accepted",
          "calendar": "Calendar",
          "location": "Microsoft Teams Meeting",
          "organizer": { "name": "Dana Reyes", "email": "dana.reyes@example.com" },
          "attendees": [
            { "name": "Dana Reyes", "email": "dana.reyes@example.com", "status": "accepted" },
            { "name": "The Owner", "email": "owner@example.com", "status": "accepted", "me": true }
          ],
          "attendeesTruncated": false,
          "people": { "count": 2 }
        }
      ]
    }

| Field | Rule |
|---|---|
| `sentAt`, `window.from`, `window.to`, `events` | Required. The window is at most 62 days. |
| `source` | Letters, numbers, `-`, `_`. Defaults to `hammerspoon`. One calendar per source. |
| `ownerEmails` | Optional list, at most 10. Decides `me` by address (§4). Stored with the feed; never returned. |
| `seriesKey` | Ignored if sent. The server computes it (§4). |
| `events[].id`, `start`, `end` | Required. An id may appear once in a push. |
| `response` | `accepted`, `tentative` or `unknown`. Anything else is stored as `unknown`. |
| `attendees` | At most 50 are kept; `attendeesTruncated` and `people.count` say when there were more. Emails are lowercased. |
| `location` | Any link in it is removed before it is stored; nothing left means none. A location is often a pasted join link. |
| `joinURL` | Never stored, never returned, ignored if sent. It can carry the meeting's id and passcode, and nothing on the server needs it. *(Decided 2026-12-06.)* |
| anything else | Ignored, so the source may send more than is kept. |

At most 500 meetings and 512 KB a push.

**Answers:** `200 { "ok": true, "received": n, "removed": n }` (plus
`"ignored": "older_than_stored"` for requirement 5). `400` invalid push, `401` no or bad key,
`403` the key lacks `calendar:push`, `413` too large, `429` the key's rate limit.

## 6. Where it lives *(Sage)*

- `apps/basegeek/packages/api/src/routes/calendar.js`: the two routes and their gate.
- `src/services/calendarPush.js`: `readPush` (pure validation) and `applyPush`.
- `src/models/Calendar.js`: `CalendarEvent` and `CalendarFeed`, in basegeek's own database.
- The permission is listed in `models/APIKey.js`, `scripts/mint-api-key.js` and the key
  dialog's `apiKeyDraft.js`.
- Past meetings are kept 35 days. This is a work calendar's titles and people on a home
  server and in its backups; nothing reads history yet. Raise it when something does.
  *(Was 400; decided 2026-12-06.)*
- Tests: `src/__tests__/calendarPush.test.js`.

## 7. Minting the key

On the server, for the Mac. The key is written straight into a file and never printed:

    node scripts/mint-api-key.js --app hammerspoon --name "Mac calendar push" \
      --permissions calendar:push --write-env <a file outside any repo> --var GEEKSUITE_CALENDAR_TOKEN

The Mac's helper reads `GEEKSUITE_CALENDAR_URL` and `GEEKSUITE_CALENDAR_TOKEN` from its own
git-ignored `.env` and sends nothing while either is absent. Its repository is public: the
key must never be committed there, or here.

## 8. Reading it back: `meetingsNow` *(Sage)*

The gateway query the apps ask: "what meeting is on, what is next".

    meetingsNow(at: Date, limit: Int = 3): MeetingsNow!

- Signed-in user only; it reads that user's own events, from ONE source: the one that
  pushed most recently. Two sources would list a meeting twice, and `stale` must describe
  the meetings shown. *(Changed on review, 2026-12-06; there is one source today.)*
- `now`: started and not yet ended at `at` (default: the server's clock). A meeting is on
  from the moment it starts and over the moment it ends.
- `next`: the next `limit` to start (at most 10). `recent`: ended within the last hour, newest
  first, so a note can still be started late.
- All-day entries are left out: they are not meetings to take notes in.
- `asOf` is the newest push's `sentAt`; `stale` is true when there is no push or the newest
  is older than 15 minutes by the real clock. A stale answer still lists what was stored: the
  caller decides whether to show it.
- Each meeting carries what a note needs: title, start, end, people (`me` marks the owner),
  `seriesId`, `seriesKey` and `occurrence` (§4), `recurring`, `detached`. No join link.
- `meetingsNow` does not group or split series (§4).
- Code: `src/graphql/calendar/`. Tests: `src/__tests__/meetingsNow.test.js`.

## 9. The meeting line on NoteGeek's Home *(Sage)*

What Chef asked for: from a meeting to its note with as little friction as possible.

1. Home shows, above the start tiles at every size, the meeting that is on, then what is next
   today. When nothing is on, the meeting that ended within the last hour is offered first, so
   its note can be started late. At most three lines. Declined meetings are left out.
2. One tap opens a handwritten note for the meeting: titled `YYYY-MM-DD <meeting title>`,
   tagged `meeting/<title as a tag>`, on the Meeting sheet. Nothing is saved until there is ink.
3. A meeting with exactly one other person opens as that person's 1:1 (their tag, the 1:1
   sheet) when they already have 1:1 notes, or when the title says 1:1. People are counted once
   across the attendee list and the organiser, by address; the owner is whoever the gateway
   marks `me`.
4. If a note for that meeting was already started today, the tap opens it instead of starting
   another. It is found by its tag and the day; nothing is stored for the link (see
   `SUITE_TODO.md` for keeping the meeting's id on the note).
5. When the calendar has gone quiet (`stale`), the lines still show, with a sentence saying how
   long ago the calendar was sent.
6. No calendar, no meeting, or no answer from the gateway: Home draws nothing extra and never
   waits on this.

Code: `apps/notegeek/frontend/src/utils/meetingNow.js`, `components/meetingNow/`. The line is
asked for every minute while Home is open.

Not done: the line when the server cannot be reached (it shows whatever Apollo last held, or
nothing); GeekDay; pulling the ACTIONS column into tasks.
