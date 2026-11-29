# Reminders (web push)

A dated task with a **time** pushes a notification at that time. That is the
whole feature.

## The no-time-no-reminder rule

Only a task with a **time** reminds. Whether `dueDate` carries one is the
task's `hasDueTime` flag (contract C2, 2026-11-15); a row written before the
flag falls back to the legacy convention, where a `dueDate` at **exactly UTC
midnight** means "this day", with no time of day attached:

| `dueDate`                  | `hasDueTime`      | Meaning      | Reminder |
| -------------------------- | ----------------- | ------------ | -------- |
| `null`                     | —                 | undated      | no       |
| `2026-03-15T00:00:00.000Z` | `false` or absent | date only    | no       |
| `2026-03-15T14:30:00.000Z` | `true` or absent  | due at 14:30 | yes      |

The test is `effectiveHasDueTime(task)` in `reminderService.js`. There is
deliberately no way to ask for a reminder on a date-only task: there would be
no defensible instant to fire at.

**Repeats follow the same rule (2026-11-28).** A repeat typed without a time
("water plants (daily)") is date-only: `@geeksuite/task-grammar`'s
`toCreateInput` sends the day (`yyyy-MM-dd`) with `hasDueTime: false` and
anchors the RRULE's DTSTART on that day's UTC midnight, so every occurrence is
a date-only instant too. It used to be anchored at 09:00 local and sent as a
timed instant, so it showed "9am", went red after nine and qualified for a 9am
push. A repeat typed with a time ("take meds (daily) 9pm") is timed as before.

Existing repeats are not migrated. A series typed without a time before
2026-11-28 is stored at 09:00 with `hasDueTime: true` (or no flag, which the
legacy rule reads as timed), indistinguishable from one typed "9am". Those
keep showing 9am and, with per-occurrence reminders below, push at 9am on
every occurrence on a subscribed device. The fix a person can apply: open the
task, tap **Remove time** (or clear the Time field), **Save every one**. Checked
end to end on 2026-11-29: `shiftSeries` rounds DTSTART, the master's date, the
exdates, the late floor and the override keys to the day's UTC midnight when
the update says `hasDueTime: false` (a summer-written 09:00 series used to land
a day early), and the series stops pushing
(`__tests__/todogeekRepeatRules.test.js`; UI half in `pen/inlineEditor.test.jsx`).

## Private tasks: no words in the push (2026-10-01)

A task marked **private** (`Task.private`) still reminds, but the payload
`reminderService.buildPayload` builds for it carries none of the task:

```json
{ "title": "Private task due", "body": "Due 14:30 UTC", "tags": [],
  "dueDate": "…", "taskId": "…", "private": true, "url": "/today" }
```

No content, no tags (a `#hr` tag says as much as the words), no note. This is
done on the server so that no push service, OS notification centre, watch or
shared desktop ever receives the text — the service worker cannot leak what it
was never sent. `push-sw.js` needs no change: it re-renders the body as
`Due 2:30 PM` from `dueDate` and the (empty) tags. Covered by
`__tests__/todogeekPrivate.test.js`, which asserts on the whole serialised wire
string, not just the fields.

## Repeating tasks remind on every occurrence (2026-11-28)

Occurrences of a series are **virtual** (`virtual_<masterId>_<epochMs>`,
expanded per view window and never stored), so the sweep used to match only
the series master: it fired on the first occurrence, `remindedAt` was stamped,
and the series was silent for ever after. Now each tick also asks every
pending, timed series master for its **latest occurrence inside the same
missed window a one-off gets** (`reminderService.dueSeriesOccurrences`),
computed the way the lists expand it: the zone's wall-clock correction, the
master's `exdates`, and the D3 late floor (`skipMissedBefore`).

- **At most one per series per tick**, the most recent, once. The master's new
  optional field `remindedOccurrence` records which occurrence was last
  notified; `remindedAt` is still stamped with when.
- **No backlog after downtime.** An occurrence older than the 15-minute window
  is never sent; the next one is. Same rule as a one-off.
- **An occurrence with its own row** (moved, edited, ticked or cancelled: an
  override row with `seriesId` + `originalDueDate`) is skipped by the series
  pass. A pending override reminds as an ordinary task at its own `dueDate`;
  a finished one does not remind.
- **Untimed repeats never push** (`hasDueTime: false`).
- **No migration.** A master reminded before the field existed has only
  `remindedAt` (stamped at send time, so at or after the occurrence it was
  for). An occurrence at or before that stamp counts as already notified, so
  the next occurrence is the first new push.
- The push's `taskId` is the occurrence's virtual id, so the notification tag
  is per occurrence.

One-off tasks are unchanged.

## Where the scheduler lives

In **basegeek**, not in the browser. basegeek owns the task data and runs 24/7;
a client-side timer would only fire while the app happened to be open.

- `apps/basegeek/packages/api/src/graphql/todogeek/services/reminderService.js`
- Started from `src/server.js` next to the OAuth refresh job, stopped in the
  graceful-shutdown path.

Each tick (every 60 seconds):

1. Find tasks that are `status: 'pending'`, `remindedAt: null`, not a series
   master, and whose `dueDate` falls in `(now - 15 minutes, now]`.
2. Drop any without a due time (`effectiveHasDueTime`, see above).
3. Add each pending, timed series master's latest occurrence in the same
   window that has not been notified (see "Repeating tasks" above).
4. Push to every `PushSubscription` belonging to the task's `createdBy`.
5. Stamp `remindedAt` (and, for a series, `remindedOccurrence`) **whether or
   not any push succeeded**. A reminder fires once; a user with no working
   device is a user with no reminders, not a user accumulating a backlog of
   them.

Two safety properties worth knowing:

- **The 15-minute cap.** A reminder older than the window is never sent. A
  server that was down overnight comes back up quiet instead of firing a day of
  missed reminders at once.
- **`remindedAt` is cleared when `dueDate` moves.** `taskService.updateTask`
  clears it whenever the incoming `dueDate` differs from the stored one, so
  rescheduling a task genuinely re-arms its reminder. Editing anything else
  leaves it alone.

A push service answering **404** or **410 Gone** means the endpoint is dead for
good; that subscription row is deleted rather than retried. This is the only
garbage collection the collection gets.

## Generating VAPID keys

Once per deployment:

```sh
npx web-push generate-vapid-keys
```

Put the pair in basegeek's environment (see `apps/basegeek/.env.example`):

```
VAPID_PUBLIC_KEY=BE...
VAPID_PRIVATE_KEY=...
VAPID_SUBJECT=mailto:you@example.com
```

Restart basegeek. On boot you get exactly one of two log lines:

```
[TodoReminders] scheduler started (every 60000ms)
[TodoReminders] VAPID keys not configured — reminder scheduler disabled
```

With no keys the feature is simply absent: `pushVapidKey` resolves to `null` and
the client hides the toggle. Nothing errors.

**Rotating the keys invalidates every existing subscription.** Browsers are
subscribed against a specific public key; change it and every device has to
re-subscribe. Treat the pair as permanent unless it leaks.

## The browser half

- `public/push-sw.js` holds the `push` and `notificationclick` handlers. It is
  *not* the service worker — VitePWA still generates `sw.js` with workbox
  (`generateSW`), and pulls this file in via workbox's `importScripts` option in
  `vite.config.js`. That keeps precaching generated rather than hand-maintained.
- `src/hooks/usePushReminders.js` asks for permission, subscribes through
  `pushManager`, and saves the subscription via GraphQL. Its `status` is one of
  `loading` / `unsupported` / `denied` / `off` / `on`, read from the live browser
  subscription rather than from anything we store.
- The toggle is the bell row in the sidebar footer, above **Sign out** (and in
  the account menu). It hides itself entirely when the browser has no Push API
  or the server has no key.
- **Seen on the rows (2026-11-29).** The hook publishes this device's status to
  `hooks/reminderStatus.js`; a timed, open, not-late row draws a small bell when
  it is `on`. The first time a task gets a time while it is `off`, one line
  offers "Turn on reminders for this phone" (add box or editor), once per
  device (localStorage `todogeek:reminder-offer-done`).
- **Done / Tomorrow buttons (2026-11-29).** The notification carries both (and
  the task id). The worker does not call the gateway: writes need the CSRF
  double-submit header from `document.cookie` and possibly the bearer token in
  localStorage, which a worker cannot read, and it cannot refresh a session. A
  button opens `/today?task=<id>&act=done|tomorrow`; the app does it with Undo
  (`hooks/useNotificationAction.js`). A tap opens `/today?task=<id>` (the task's
  editor). Repeats push their occurrence's virtual id, which is the row's id.

The server cannot know the viewer's timezone, so the notification body it sends
renders the due time in UTC as a fallback; the service worker re-renders it in
local time from the `dueDate` in the payload.

## GraphQL surface

```graphql
query   { pushVapidKey }                       # null when unconfigured
query   { pushSubscriptions { id endpoint } }  # the caller's devices
mutation { savePushSubscription(input: PushSubscriptionInput!) }
mutation { removePushSubscription(endpoint: String!) }
```

All four are owner-scoped and require auth. Subscriptions are keyed by endpoint,
so re-registering the same browser updates the row instead of duplicating it.

## Tests

`apps/basegeek/packages/api/src/__tests__/todogeekReminders.test.js` — run with:

```sh
cd apps/basegeek/packages/api
node --experimental-vm-modules node_modules/jest/bin/jest.js --forceExit todogeekReminders
```

The push transport is injected (`reminderService.setTransport`), so nothing in
the suite touches the network or needs real VAPID keys.
