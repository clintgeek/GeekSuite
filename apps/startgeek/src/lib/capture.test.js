import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  captureAttemptFor,
  createBusyGuard,
  describeCapture,
  draftFields,
  NOTHING_TO_ADD,
  newClientId,
  partialCaptureMessage,
  readTaskLine,
  repeatWords,
  runTaskCapture,
  settleFields,
  taskVariables,
} from './capture.js'
import { parseTaskInput } from '@geeksuite/task-grammar'
import { draftChips, draftToSyntax } from './captureDraft.js'
import { formatTime } from './time.js'

/**
 * A fake gateway with TodoGeek's contract C1: one task per clientId. `fail`
 * makes the named step throw once.
 */
function fakeGateway({ fail = {} } = {}) {
  const tasks = new Map()
  const calls = { createTask: 0, createNote: 0 }
  const failures = { ...fail }
  const maybeFail = (name) => {
    if (failures[name]) {
      failures[name] = false
      throw new Error(`${name} failed`)
    }
  }
  return {
    tasks,
    calls,
    steps: {
      async createTask(vars) {
        calls.createTask += 1
        if (vars.clientId && tasks.has(vars.clientId)) return tasks.get(vars.clientId)
        const task = { id: `t${tasks.size + 1}`, ...vars }
        // The server can write the row and still fail the response (timeout).
        tasks.set(vars.clientId || `anon-${tasks.size}`, task)
        maybeFail('createTask')
        return task
      },
      async createNote() {
        calls.createNote += 1
        maybeFail('createNote')
        return { id: 'n1' }
      },
    },
  }
}

test('every capture sends a clientId with createTask', async () => {
  const gw = fakeGateway()
  const attempt = captureAttemptFor(null, 'task:buy milk')
  await runTaskCapture(parseTaskInput('buy milk'), attempt, gw.steps)
  const [task] = gw.tasks.values()
  assert.equal(typeof task.clientId, 'string')
  assert.ok(task.clientId.length > 8)
  assert.equal(task.clientId, attempt.clientId)
})

test('a retry of the same line reuses the clientId; a different line gets a new one', () => {
  let n = 0
  const make = () => `id-${++n}`
  const first = captureAttemptFor(null, 'task:a', make)
  assert.equal(captureAttemptFor(first, 'task:a', make), first)
  const other = captureAttemptFor(first, 'task:b', make)
  assert.notEqual(other.clientId, first.clientId)
})

test('a createTask that wrote the row but failed the response does not duplicate on retry', async () => {
  const gw = fakeGateway({ fail: { createTask: true } })
  const fields = parseTaskInput('call the vet')
  let attempt = captureAttemptFor(null, 'task:call the vet')
  await assert.rejects(runTaskCapture(fields, attempt, gw.steps), (err) => err.captureStep === 'task')
  attempt = captureAttemptFor(attempt, 'task:call the vet')
  await runTaskCapture(fields, attempt, gw.steps)
  assert.equal(gw.tasks.size, 1)
})

test('a failed follow-up step: the retry resumes there and never re-creates the task', async () => {
  const gw = fakeGateway({ fail: { createNote: true } })
  const line = 'pay invoice $^remember the PO number'
  const fields = parseTaskInput(line)
  assert.ok(fields.noteGeekNote, 'fixture: the line carries a NoteGeek note')

  let attempt = captureAttemptFor(null, `task:${line}`)
  let failure
  await runTaskCapture(fields, attempt, gw.steps).catch((err) => {
    failure = err
  })
  assert.equal(failure.captureStep, 'note')
  assert.ok(attempt.taskId)
  assert.match(partialCaptureMessage(failure, attempt), /^Task added/)

  attempt = captureAttemptFor(attempt, `task:${line}`)
  await runTaskCapture(fields, attempt, gw.steps)
  assert.equal(gw.calls.createTask, 1, 'createTask is not called again')
  assert.equal(gw.calls.createNote, 2)
  assert.equal(gw.tasks.size, 1)
})

test('~blocked files a #blocked tag with the reason in the note, as TodoGeek does', async () => {
  // Until 2026-11-18 StartGeek parked the task with a second blockTask call;
  // TodoGeek's add box files it as a tag (the parked state has no screen).
  const gw = fakeGateway()
  const line = 'renew passport ~blocked waiting on photos'
  const fields = parseTaskInput(line)
  assert.equal(fields.blocked, true)
  const attempt = captureAttemptFor(null, `task:${line}`)
  await runTaskCapture(fields, attempt, gw.steps)
  const [task] = gw.tasks.values()
  assert.equal(gw.calls.createTask, 1)
  assert.deepEqual(task.tags, ['blocked'])
  assert.equal(task.note, 'Blocked: waiting on photos')
})

test('partialCaptureMessage is null when the task itself failed', () => {
  const err = Object.assign(new Error('x'), { captureStep: 'task' })
  assert.equal(partialCaptureMessage(err, { taskId: null }), null)
})

test('the busy guard drops a second run while the first is in flight', { timeout: 2000 }, async () => {
  const guard = createBusyGuard()
  let release
  let runs = 0
  const slow = () =>
    new Promise((resolve) => {
      runs += 1
      release = resolve
    })
  const first = guard.run(slow)
  const second = await guard.run(slow) // double Enter
  assert.equal(second, undefined)
  assert.equal(runs, 1)
  assert.equal(guard.busy, true)
  release('done')
  assert.equal(await first, 'done')
  assert.equal(guard.busy, false)
  await guard.run(async () => {
    runs += 1
  })
  assert.equal(runs, 2, 'the guard reopens after the first settles')
})

test('the busy guard reopens after a failure', async () => {
  const guard = createBusyGuard()
  await assert.rejects(guard.run(async () => {
    throw new Error('boom')
  }))
  assert.equal(guard.busy, false)
})

test('taskVariables: a task typed without a date has NO date, as TodoGeek sends it (2026-11-29)', () => {
  // Was today, date-only, until 2026-11-29: every task left over was
  // "1 day late" the next morning. TodoGeek's add box stopped stamping it.
  const now = new Date(2026, 10, 16, 15, 30)
  const vars = taskVariables({ content: 'x' }, 'cid', now)
  assert.equal(vars.dueDate, null)
  assert.equal('hasDueTime' in vars, false)
  assert.equal(vars.clientId, 'cid')
})

test('taskVariables: a note, an event and a repeat typed without a date still get today', () => {
  const now = new Date(2026, 10, 16, 15, 30)
  const vars = (line) => taskVariables(readTaskLine(line, { now }), 'cid', now)
  assert.equal(vars('- the boiler made a noise').dueDate, '2026-11-16')
  assert.equal(vars('@ standup').dueDate, '2026-11-16')
  assert.equal(vars('vitamins (daily)').dueDate, '2026-11-16')
  assert.equal(vars('vitamins every day').dueDate, '2026-11-16')
})

test('one flag: !high and a leading ! are important; !medium and !low set nothing', () => {
  const now = new Date(2026, 10, 16, 15, 30)
  const vars = (line) => taskVariables(readTaskLine(line, { now }), 'cid', now)
  assert.equal(vars('call the bank !high').priority, 1)
  const lead = vars('! call the bank')
  assert.equal(lead.priority, 1)
  assert.equal(lead.signifier, '*')
  assert.equal(lead.dueDate, null, 'a leading ! is the flag, not a kind that gets a date')
  for (const line of ['call the bank !medium', 'call the bank !low']) {
    const v = vars(line)
    assert.equal('priority' in v, false, line)
    assert.equal(v.content, 'call the bank', `${line}: the token is read, not left in the words`)
  }
  // Fields that bypass readTaskLine are settled too.
  assert.equal('priority' in taskVariables({ content: 'x', priority: 3 }, 'cid', now), false)
  assert.equal(settleFields({ priority: 2 }).priority, undefined)
})

test('"every 2 weeks" typed here saves every 2 weeks, and "every weekday" keeps its days', () => {
  const now = new Date(2026, 10, 18, 9, 38)
  const vars = (line) => taskVariables(readTaskLine(line, { now }), 'cid', now)
  assert.match(vars('water the ferns every 2 weeks').recurrenceRule, /RRULE:FREQ=WEEKLY;INTERVAL=2$/)
  assert.match(vars('standup notes every weekday').recurrenceRule, /BYDAY=MO,TU,WE,TH,FR/)
})

test('(private) is read and carried through to createTask', async () => {
  const gw = fakeGateway()
  const line = 'book the clinic (private)'
  const fields = parseTaskInput(line)
  await runTaskCapture(fields, captureAttemptFor(null, `task:${line}`), gw.steps)
  const [task] = gw.tasks.values()
  assert.equal(task.private, true)
  assert.equal(task.content, 'book the clinic')
  assert.doesNotMatch(task.content, /private/i)
})

test('an ordinary line never sends private', () => {
  const vars = taskVariables(parseTaskInput('buy milk'), 'cid')
  assert.equal('private' in vars, false)
})

test('"call Dana tomorrow 2pm" reads the same as in TodoGeek: tomorrow at 2 pm, words without the date', () => {
  const now = new Date(2026, 10, 18, 9, 38)
  const line = 'call Dana tomorrow 2pm #work'
  const fields = parseTaskInput(line, { now })
  const vars = taskVariables(fields, 'cid', now)
  assert.equal(vars.content, 'call Dana')
  assert.deepEqual(vars.tags, ['work'])
  assert.equal(vars.hasDueTime, true)
  const due = new Date(vars.dueDate)
  assert.equal(due.getFullYear(), 2026)
  assert.equal(due.getMonth(), 10)
  assert.equal(due.getDate(), 19)
  assert.equal(due.getHours(), 14)
  assert.equal(due.getMinutes(), 0)
  // The whole input, spelled out: what TodoGeek's add box ends up sending for
  // the same line (toCreateInput, then TaskContext's withDueFlag deriving
  // hasDueTime from a timed value). Comparing against toCreateInput itself
  // proved nothing — taskVariables IS that call.
  assert.deepEqual(vars, {
    content: 'call Dana',
    signifier: '*',
    dueDate: new Date(2026, 10, 19, 14, 0, 0, 0),
    hasDueTime: true,
    tags: ['work'],
    clientId: 'cid',
  })
})

test('the createTask input for a plain line, a dated line and a repeat, spelled out', () => {
  const now = new Date(2026, 10, 18, 9, 38)
  const vars = (line) => taskVariables(parseTaskInput(line, { now }), 'cid', now)
  // No date: no date (2026-11-29), and so no hasDueTime either.
  assert.deepEqual(vars('buy milk !high'), {
    content: 'buy milk', signifier: '*', dueDate: null, priority: 1, clientId: 'cid',
  })
  // A date without a time: date-only.
  assert.deepEqual(vars('@ dentist /2026-11-20 (private)'), {
    content: 'dentist', signifier: '@', dueDate: '2026-11-20', hasDueTime: false, private: true, clientId: 'cid',
  })
  // A repeat typed without a time: date-only like any other untimed line,
  // its RRULE anchored on the day's UTC midnight (task-grammar 2026-11-28;
  // it used to carry a phantom 09:00). The browser's zone still rides along.
  const repeat = vars('vitamins /2026-11-19 (daily)')
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  assert.deepEqual(repeat, {
    content: 'vitamins',
    signifier: '*',
    dueDate: '2026-11-19',
    hasDueTime: false,
    recurrenceRule: 'DTSTART:20261119T000000Z\nRRULE:FREQ=DAILY',
    ...(zone ? { timeZone: zone } : {}),
    clientId: 'cid',
  })
})

test('a model draft keeps its time; its priority 2 is no flag, its 1 is the flag', () => {
  const fields = draftFields({ content: 'dentist', dueDate: '2026-11-20T15:30:00', tags: ['health'], priority: 2 })
  const vars = taskVariables(fields, 'cid', new Date(2026, 10, 18))
  assert.equal(vars.hasDueTime, true)
  assert.equal(new Date(vars.dueDate).getHours(), 15)
  assert.equal('priority' in vars, false)
  assert.deepEqual(vars.tags, ['health'])
  assert.equal(taskVariables(draftFields({ content: 'dentist', priority: 1 }), 'cid').priority, 1)
})

test('a draft with no date is a task with no date', () => {
  const vars = taskVariables(draftFields({ content: 'Ring the vet', dueDate: null, tags: [] }, 'ring the vet sometime'), 'cid')
  assert.equal(vars.dueDate, null)
})

test('a drafted "every 2 weeks" keeps its interval, re-anchored on the drafted date', () => {
  // The model reads "this evening"; the repeat comes from the typed line.
  const line = 'water the ferns this evening every 2 weeks'
  const fields = draftFields({ content: 'Water the ferns', dueDate: '2026-11-21T19:00:00', tags: [] }, line)
  const vars = taskVariables(fields, 'cid', new Date(2026, 10, 20, 9))
  assert.match(vars.recurrenceRule, /RRULE:FREQ=WEEKLY;INTERVAL=2$/)
  const start = new Date(2026, 10, 21, 19).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  assert.match(vars.recurrenceRule, new RegExp(`DTSTART:${start}`))
  const weekdays = draftFields({ content: 'Stretch', dueDate: '2026-11-23T07:00:00', tags: [] }, 'stretch first thing every weekday')
  assert.match(weekdays.recurrenceRule, /BYDAY=MO,TU,WE,TH,FR/)
})

test('Edit on a drafted repeat puts the typed phrase back, and it reads back with its interval', () => {
  const draft = { kind: 'task', draft: { content: 'Water the ferns', dueDate: '2026-11-21T19:00:00', tags: [], signifier: '*' } }
  const edited = draftToSyntax(draft, 'water the ferns this evening every 2 weeks')
  assert.match(edited, /every 2 weeks/)
  const back = parseTaskInput(edited)
  assert.equal(back.content, 'Water the ferns')
  assert.match(back.recurrenceRule, /FREQ=WEEKLY;INTERVAL=2/)
  assert.equal(back.dueDate.getHours(), 19)
  const weekday = parseTaskInput(draftToSyntax(draft, 'water the ferns this evening every weekday'))
  assert.match(weekday.recurrenceRule, /BYDAY=MO,TU,WE,TH,FR/)
})

test('Edit on a draft writes one flag: !high for 1 or a leading !, nothing for 2 or 3', () => {
  const syntax = (d) => draftToSyntax({ kind: 'task', draft: { content: 'Pay rent', tags: [], signifier: '*', ...d } })
  assert.equal(syntax({ priority: 1 }), 'Pay rent !high')
  assert.equal(syntax({ priority: 2 }), 'Pay rent')
  assert.equal(syntax({ priority: 3 }), 'Pay rent')
  assert.equal(syntax({ signifier: '!' }), 'Pay rent !high')
})

test('a drafted task keeps (private), ~blocked and the notes from the typed line', async () => {
  // The model sees "this afternoon" the grammar cannot read, and drafts the
  // line; its fields never carry the tokens the grammar reads with certainty.
  const line = 'call the clinic about results this afternoon (private) ~blocked waiting on the lab'
  const draft = { content: 'Call the clinic about results', dueDate: '2026-11-20T14:00:00', tags: [], signifier: '*' }
  const gw = fakeGateway()
  const fields = draftFields(draft, line)
  const vars = taskVariables(fields, 'cid', new Date(2026, 10, 20, 9))
  assert.equal(vars.private, true)
  assert.deepEqual(vars.tags, ['blocked'])
  assert.equal(vars.note, 'Blocked: waiting on the lab')
  assert.equal(new Date(vars.dueDate).getHours(), 14)
  // The same tag and note the direct path files for the same tokens.
  const direct = taskVariables(parseTaskInput('call the clinic (private) ~blocked waiting on the lab'), 'cid')
  assert.deepEqual(direct.tags, vars.tags)
  assert.equal(direct.note, vars.note)
  // Nothing the gateway's strict createTask schema does not declare.
  const allowed = new Set(['content', 'signifier', 'priority', 'tags', 'dueDate', 'note', 'recurrenceRule', 'clientId', 'private', 'hasDueTime', 'timeZone'])
  for (const key of Object.keys(vars)) assert.ok(allowed.has(key), `unexpected createTask variable ${key}`)
  await runTaskCapture(fields, captureAttemptFor(null, `draft:${line}`), gw.steps)
  assert.equal([...gw.tasks.values()][0].private, true)
})

test('Edit on a draft puts the typed tokens back too, and the line reads back to them', () => {
  const line = 'call the clinic about results this afternoon (private) (weekly) ~blocked waiting on the lab'
  const draft = { kind: 'task', draft: { content: 'Call the clinic', dueDate: '2026-11-20T14:00:00', tags: ['health'], priority: 1, signifier: '*' } }
  const edited = draftToSyntax(draft, line)
  const back = parseTaskInput(edited)
  assert.equal(back.content, 'Call the clinic')
  assert.deepEqual(back.tags, ['health'])
  assert.equal(back.priority, 1)
  assert.equal(back.private, true)
  assert.match(back.recurrenceRule, /FREQ=WEEKLY/)
  assert.equal(back.blocked, true)
  assert.equal(back.blockedReason, 'waiting on the lab')
  assert.equal(back.hasTime, true)
  assert.equal(back.dueDate.getHours(), 14)
  const withNote = parseTaskInput(draftToSyntax(draft, 'ring the vet tomorrow afternoon $^ask about the drops'))
  assert.equal(withNote.noteGeekNote, 'ask about the drops')
  // A note draft carries nothing of the kind.
  assert.equal(draftToSyntax({ kind: 'note', draft: { content: 'x', tags: [] } }, line), 'x')
})

test('a drafted repeat keeps its frequency, anchored on the drafted date; a $^note still goes to NoteGeek', async () => {
  const line = 'water the plants every morning (daily) $^ferns like it damp'
  const fields = draftFields({ content: 'Water the plants', dueDate: '2026-11-21T08:00:00', tags: [] }, line)
  const vars = taskVariables(fields, 'cid', new Date(2026, 10, 20, 9))
  assert.match(vars.recurrenceRule, /RRULE:FREQ=DAILY/)
  const start = new Date(2026, 10, 21, 8).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  assert.match(vars.recurrenceRule, new RegExp(`DTSTART:${start}`))
  const gw = fakeGateway()
  await runTaskCapture(fields, captureAttemptFor(null, `draft:${line}`), gw.steps)
  assert.equal(gw.calls.createNote, 1)
})

test('a line with no words left is refused with TodoGeek\'s words, and nothing is sent', async () => {
  for (const line of ['#work /tomorrow', '(private) !high', '$^just an idea']) {
    const gw = fakeGateway()
    const attempt = captureAttemptFor(null, `task:${line}`)
    await assert.rejects(runTaskCapture(parseTaskInput(line), attempt, gw.steps), (err) => {
      assert.equal(err.message, NOTHING_TO_ADD)
      assert.equal(err.nothingToAdd, true)
      assert.equal(partialCaptureMessage(err, attempt), null)
      return true
    })
    assert.equal(gw.calls.createTask, 0, line)
    assert.equal(gw.calls.createNote, 0, line)
  }
  assert.equal(NOTHING_TO_ADD, 'Nothing to add: type some words for the task.')
  assert.equal(taskVariables(parseTaskInput('#work'), 'cid'), null)
})

test('describeCapture says what was understood, on the chosen clock', () => {
  const now = new Date(2026, 10, 18, 9, 38)
  const fields = parseTaskInput('call Dana tomorrow 2pm #work (private)', { now })
  assert.equal(describeCapture(fields, { now }), 'Added for tomorrow · 2pm · #work · private')
  assert.equal(describeCapture(fields, { now, hour12: false }), 'Added for tomorrow · 14:00 · #work · private')
  assert.equal(describeCapture(parseTaskInput('buy milk', { now }), { now }), 'Added, no date')
  const friday = parseTaskInput('pay rent /2026-11-20', { now })
  assert.equal(describeCapture(friday, { now }), 'Added for Fri 20')
})

test('describeCapture: a far or past date says its month, yesterday is yesterday, #blocked is said once', () => {
  const now = new Date(2026, 10, 18, 9, 38) // Wed 18 Nov 2026
  const say = (line) => describeCapture(parseTaskInput(line, { now }), { now })
  assert.equal(say('pay rent /2026-11-24'), 'Added for Tue 24') // within the week
  assert.equal(say('renew passport /2026-12-03'), 'Added for Thu 3 Dec')
  assert.equal(say('file it /2026-11-17'), 'Added for yesterday')
  assert.equal(say('file it /2026-11-02'), 'Added for Mon 2 Nov')
  assert.equal(say('plan it /2027-01-04'), 'Added for Mon 4 Jan 2027')
  assert.equal(say('renew passport #blocked ~blocked waiting on photos'), 'Added, no date · #blocked')
  assert.equal(say('renew passport ~blocked'), 'Added, no date · #blocked')
})

test('describeCapture: no date is said as no date; a note, an event, a repeat are today; the flag and the repeat are said', () => {
  const now = new Date(2026, 10, 18, 9, 38) // Wed 18 Nov 2026
  const say = (line) => describeCapture(readTaskLine(line, { now }), { now })
  assert.equal(say('buy milk #home'), 'Added, no date · #home')
  assert.equal(say('! call the bank'), 'Added, no date · important')
  assert.equal(say('call the bank !medium'), 'Added, no date')
  assert.equal(say('- boiler noise'), 'Added for today')
  assert.equal(say('@ standup'), 'Added for today')
  assert.equal(say('water the ferns every 2 weeks'), 'Added for today · every 2 weeks')
  assert.equal(say('call mum every monday'), 'Added for Mon 23 · every week')
  assert.equal(say('journal every day 9pm'), 'Added for today · 9pm · every day')
})

test('repeatWords', () => {
  assert.equal(repeatWords('DTSTART:20261118T000000Z\nRRULE:FREQ=DAILY'), 'every day')
  assert.equal(repeatWords('RRULE:FREQ=MONTHLY;INTERVAL=3'), 'every 3 months')
  assert.equal(repeatWords('RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'), 'every weekday')
  assert.equal(repeatWords('RRULE:FREQ=WEEKLY;BYDAY=MO'), 'every Monday')
  assert.equal(repeatWords('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU'), 'every 2 weeks on Tuesday')
  assert.equal(repeatWords(null), null)
})

test('formatTime', () => {
  assert.equal(formatTime(new Date(2026, 0, 1, 0, 5)), '12:05am')
  assert.equal(formatTime(new Date(2026, 0, 1, 12, 0)), '12pm')
  assert.equal(formatTime(new Date(2026, 0, 1, 7, 0), false), '07:00')
})

test('newClientId is unique', () => {
  assert.notEqual(newClientId(), newClientId())
})

test('the CREATE_TASK document declares and passes clientId', async () => {
  const { CREATE_TASK } = await import('./queries.js')
  assert.match(CREATE_TASK, /\$clientId:\s*String\b/)
  assert.match(CREATE_TASK, /clientId:\s*\$clientId/)
})

test('the draft chips show one flag, "important", and nothing for a 2 or 3', () => {
  const texts = (d) => draftChips({ kind: 'task', draft: { content: 'x', tags: [], ...d } }).map((c) => c.text)
  assert.ok(texts({ priority: 1 }).includes('important'))
  for (const priority of [2, 3]) {
    const t = texts({ priority })
    assert.equal(t.some((x) => /important|medium|low|high/.test(x)), false, String(priority))
  }
})
